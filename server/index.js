import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import {
  pool,
  query,
  initDatabase,
  hashPassword,
  verifyPassword,
  hashSessionToken,
  isValidUuid,
  makeAvatar,
  newId,
  recalculateMemberStats,
  logActivity,
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3001);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'collabkill_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Hide Express fingerprint and trust first proxy in production for HTTPS detection
app.disable('x-powered-by');
if (IS_PROD) {
  app.set('trust proxy', 1);
}

// Security headers via Helmet
app.use(
  helmet({
    contentSecurityPolicy: IS_PROD
      ? {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'https://api.dicebear.com'],
            mediaSrc: ["'self'", 'data:', 'blob:'],
            connectSrc: ["'self'"],
            frameSrc: ["'self'", 'https://tavus.daily.co', 'https://*.tavus.io'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'none'"],
          },
        }
      : false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    frameguard: { action: 'deny' },
    hsts: IS_PROD ? { maxAge: 31536000, includeSubDomains: true } : false,
  })
);

// Strict CORS allowlist (never use wildcard '*' with credentials!)
const allowedOrigins = new Set(
  (process.env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3001,http://127.0.0.1:3001')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: '6mb' }));

// CSRF defense-in-depth for state-changing API requests:
// Require either the custom header X-Requested-With: CollabKill or a trusted Origin.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const requestedWith = req.headers['x-requested-with'];
  const origin = req.headers.origin;
  if (requestedWith === 'CollabKill' || (origin && allowedOrigins.has(origin))) {
    return next();
  }
  // Allow same-origin requests where host matches Origin/Referer aren't sent (e.g., server health/CLI)
  // only when no browser Origin is attached AND content-type is JSON.
  if (!origin && !req.headers.referer) {
    return next();
  }
  return res.status(403).json({ error: 'Cross-site request blocked.' });
});

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

app.use('/api', apiLimiter);

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// --- Validation & Sanitization Helpers ---
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SAFE_VOICE_ID_REGEX = /^[A-Za-z0-9]{10,40}$/;
const ALLOWED_AUDIO_DATA_PREFIX = /^data:audio\/(webm|ogg|mpeg|mp3|wav|mp4|x-m4a)(;[a-z0-9=+.-]+)?;base64,/i;

function isSafeString(val, maxLen = 500) {
  return typeof val === 'string' && val.length <= maxLen;
}

function clampString(val, maxLen = 500) {
  return String(val ?? '').trim().slice(0, maxLen);
}

function isValidDateInput(val) {
  if (!val) return false;
  const d = new Date(val);
  return !Number.isNaN(d.getTime());
}

function safeTimingEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function ensureArray(val, fallback = []) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function isRequestHttps(req) {
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function getCookieOptions(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD || isRequestHttps(req),
    path: '/api',
    maxAge: SESSION_TTL_MS,
  };
}

function clearSessionCookie(req, res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD || isRequestHttps(req),
    path: '/api',
  });
}

// Validate UUID params early to block malformed inputs before SQL runs
for (const paramName of ['id', 'taskId', 'memberId', 'noteId', 'nudgeId']) {
  app.param(paramName, (_req, res, next, value) => {
    if (!isValidUuid(value)) {
      return res.status(400).json({ error: `Invalid ${paramName} format.` });
    }
    next();
  });
}

// --- Formatters ---
function formatUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatar: row.avatar || makeAvatar(row.email),
  };
}

function formatMember(m) {
  return {
    id: m.id,
    userId: m.user_id,
    name: m.name,
    email: m.email,
    role: m.role,
    avatar: m.avatar || makeAvatar(m.email),
    contributionPercentage: Number(m.contribution_percentage || 0),
    tasksCompleted: Number(m.tasks_completed || 0),
    hoursLogged: Number(m.hours_logged || 0),
  };
}

function formatTask(t) {
  return {
    id: t.id,
    projectId: t.project_id,
    title: t.title,
    description: t.description || '',
    assignedTo: t.assigned_to || '',
    status: t.status,
    tags: ensureArray(t.tags, []),
    deadline: new Date(t.deadline).toISOString(),
    hoursLogged: Number(t.hours_logged || 0),
    priority: t.priority,
    createdAt: new Date(t.created_at).toISOString(),
  };
}

// --- RBAC Engine ---
function computeProjectAccess(user, projectRow, isMember) {
  let projectRole = null;
  if (user.role === 'professor') {
    projectRole = 'professor';
  } else if (projectRow.created_by === user.id) {
    projectRole = 'owner';
  } else if (isMember) {
    projectRole = 'member';
  }

  if (!projectRole) return null;

  const isPrivileged = projectRole === 'professor' || projectRole === 'owner';

  return {
    projectRole,
    permissions: {
      canViewProject: true,
      canUpdateProject: isPrivileged,
      canDeleteProject: isPrivileged,
      canManageMembers: isPrivileged,
      canCreateTask: true,
      canUpdateTask: true,
      canDeleteTask: isPrivileged,
      canSendNudge: isPrivileged,
      canManageCollaboration: true,
      canSubmitFeedback: true,
      canGenerateReport: true,
      canViewAdminOverview: user.role === 'professor',
    },
  };
}

async function resolveProjectAccess(user, projectId) {
  const { rows } = await query('SELECT * FROM projects WHERE id = $1', [projectId]);
  const project = rows[0];
  if (!project) return null;

  let isMember = false;
  if (user.role !== 'professor' && project.created_by !== user.id) {
    const { rows: memRows } = await query(
      'SELECT id FROM project_members WHERE project_id = $1 AND (user_id = $2 OR LOWER(email) = LOWER($3))',
      [projectId, user.id, user.email]
    );
    isMember = memRows.length > 0;
  }

  const access = computeProjectAccess(user, project, isMember);
  if (!access) return null;
  return { projectRow: project, ...access };
}

function authorizeProject(permission) {
  return asyncHandler(async (req, res, next) => {
    const resolved = await resolveProjectAccess(req.user, req.params.id);
    if (!resolved) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    if (permission && !resolved.permissions[permission]) {
      return res.status(403).json({
        error: `Forbidden: requires ${resolved.projectRole === 'member' ? 'project owner or professor' : 'elevated'} permissions.`,
      });
    }
    req.projectRow = resolved.projectRow;
    req.projectRole = resolved.projectRole;
    req.projectPermissions = resolved.permissions;
    next();
  });
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: insufficient role privileges.' });
    }
    next();
  };
}

async function loadFullProject(projectRow, user) {
  const [{ rows: memberRows }, { rows: taskRows }] = await Promise.all([
    query('SELECT * FROM project_members WHERE project_id = $1 ORDER BY joined_at ASC', [projectRow.id]),
    query('SELECT * FROM project_tasks WHERE project_id = $1 ORDER BY created_at ASC', [projectRow.id]),
  ]);

  const isMember = memberRows.some(
    (m) => m.user_id === user.id || String(m.email).toLowerCase() === String(user.email).toLowerCase()
  );
  const access = computeProjectAccess(user, projectRow, isMember) || {
    projectRole: 'member',
    permissions: {},
  };

  return {
    id: projectRow.id,
    title: projectRow.title,
    description: projectRow.description || '',
    createdBy: projectRow.created_by,
    members: memberRows.map(formatMember),
    tasks: taskRows.map(formatTask),
    phases: ensureArray(projectRow.phases, ['Planning', 'Design', 'Development', 'Testing', 'Deployment']),
    currentPhase: projectRow.current_phase || 'Planning',
    deadline: new Date(projectRow.deadline).toISOString(),
    status: projectRow.status,
    createdAt: new Date(projectRow.created_at).toISOString(),
    updatedAt: new Date(projectRow.updated_at).toISOString(),
    projectRole: access.projectRole,
    permissions: access.permissions,
  };
}

// --- Insights & Report Helpers ---
function computeInsights(project) {
  const totalTasks = project.tasks.length;
  const completedTasks = project.tasks.filter((t) => t.status === 'completed').length;
  const progressPercentage = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const now = new Date();
  const memberMap = new Map(project.members.map((m) => [m.id, m]));

  const overdueTasks = project.tasks
    .filter((t) => t.status !== 'completed' && new Date(t.deadline) < now)
    .map((t) => ({
      id: t.id,
      title: t.title,
      deadline: t.deadline,
      assigneeName: memberMap.get(t.assignedTo)?.name || 'Unassigned',
    }));

  const memberCount = project.members.length;
  const idealShare = memberCount > 0 ? 100 / memberCount : 100;
  const pcts = project.members.map((m) => m.contributionPercentage);
  const maxPct = pcts.length ? Math.max(...pcts) : 0;
  const minPct = pcts.length ? Math.min(...pcts) : 0;
  const spread = maxPct - minPct;

  let balanceStatus = 'balanced';
  if (spread >= 20 && memberCount > 1 && totalTasks > 0) balanceStatus = 'imbalanced';
  else if (spread >= 12 && memberCount > 1 && totalTasks > 0) balanceStatus = 'moderate';

  let healthScore = 100;
  healthScore -= Math.min(35, overdueTasks.length * 14);
  if (balanceStatus === 'imbalanced') healthScore -= 18;
  else if (balanceStatus === 'moderate') healthScore -= 8;
  if (totalTasks > 0 && progressPercentage < 30 && project.status === 'active') healthScore -= 10;
  const daysLeft = Math.ceil((new Date(project.deadline).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft < 7 && progressPercentage < 75 && project.status === 'active') healthScore -= 12;
  healthScore = Math.max(25, Math.min(100, Math.round(healthScore)));

  const alerts = [];
  const strengths = [];
  const recommendations = [];

  if (overdueTasks.length > 0) {
    const first = overdueTasks[0];
    const targetTask = project.tasks.find((t) => t.id === first.id);
    const targetMember = targetTask ? memberMap.get(targetTask.assignedTo) : undefined;
    alerts.push({
      type: 'danger',
      title: `${overdueTasks.length} Overdue Task${overdueTasks.length > 1 ? 's' : ''}`,
      message: `"${first.title}" (${first.assigneeName}) is past its deadline.${overdueTasks.length > 1 ? ` ${overdueTasks.length - 1} more task(s) also need attention.` : ''}`,
      targetMemberId: targetMember?.id,
      targetMemberName: targetMember?.name,
      recommendedNudgeType: 'reminder',
    });
    recommendations.push(`Re-scope or reassign overdue task "${first.title}" and check in with ${first.assigneeName}.`);
  }

  if (memberCount > 1 && totalTasks > 0) {
    for (const m of project.members.filter((m) => m.contributionPercentage < idealShare * 0.6)) {
      alerts.push({
        type: 'warning',
        title: 'Low Contribution Alert',
        message: `${m.name} is at ${m.contributionPercentage}% contribution (${m.hoursLogged}h logged, ${m.tasksCompleted} completed), well below the ~${Math.round(idealShare)}% fair share.`,
        targetMemberId: m.id,
        targetMemberName: m.name,
        recommendedNudgeType: 'reminder',
      });
      recommendations.push(`Send a supportive check-in nudge to ${m.name} and pair them on an active task.`);
    }

    for (const m of project.members.filter((m) => m.contributionPercentage > idealShare * 1.4)) {
      alerts.push({
        type: 'info',
        title: 'High Workload Notice',
        message: `${m.name} is carrying ${m.contributionPercentage}% of the project (${m.hoursLogged}h logged). Redistributing one upcoming task can prevent burnout.`,
        targetMemberId: m.id,
        targetMemberName: m.name,
        recommendedNudgeType: 'workload_balance',
      });
      recommendations.push(`Consider reassigning an open task from ${m.name} to balance effort across the team.`);
    }
  }

  for (const m of [...project.members].sort((a, b) => b.contributionPercentage - a.contributionPercentage).slice(0, 2)) {
    if (m.contributionPercentage > 0) {
      strengths.push({
        title: `Strong Delivery — ${m.name}`,
        message: `${m.role} has completed ${m.tasksCompleted} task(s) and logged ${m.hoursLogged}h (${m.contributionPercentage}% share).`,
      });
    }
  }

  if (balanceStatus === 'balanced' && totalTasks > 0) {
    strengths.push({
      title: 'Equitable Team Balance',
      message: `Contributions are well distributed within a ${spread}% spread across all ${memberCount} members.`,
    });
  }

  if (overdueTasks.length === 0 && totalTasks > 0) {
    strengths.push({
      title: 'On-Schedule Execution',
      message: 'No overdue tasks detected — all active deliverables are tracking against their deadlines.',
    });
  }

  if (recommendations.length === 0) {
    recommendations.push('Maintain weekly standups and keep logging hours as tasks move through review.');
    recommendations.push('Collect anonymous peer feedback before switching to the next project phase.');
  }

  return { healthScore, balanceStatus, progressPercentage, overdueTasks, alerts, strengths, recommendations };
}

function generateNudgeText(nudgeType, targetName, projectTitle) {
  switch (nudgeType) {
    case 'reminder':
      return `Hi ${targetName}! Quick friendly check-in for "${projectTitle}": your team is counting on your next update. Could you log your progress or grab an open task today?`;
    case 'motivation':
      return `Awesome work, ${targetName}! Your contributions on "${projectTitle}" are making a huge difference to the team's momentum. Keep it up!`;
    case 'workload_balance':
      return `Heads up for "${projectTitle}": ${targetName} is currently carrying a larger share of the workload. Consider redistributing one upcoming task to keep effort fair across everyone.`;
    default:
      return `Check-in on "${projectTitle}" for ${targetName}: keep communication open and update task hours as you go.`;
  }
}

function buildReportData(project, insights, feedbackList) {
  const totalTasks = project.tasks.length;
  const completedTasks = project.tasks.filter((t) => t.status === 'completed').length;
  const inProgressTasks = project.tasks.filter((t) => t.status === 'in-progress').length;
  const todoTasks = project.tasks.filter((t) => t.status === 'todo').length;
  const totalHours = Math.round(project.members.reduce((acc, m) => acc + m.hoursLogged, 0) * 10) / 10;
  const avgRating = feedbackList.length
    ? (feedbackList.reduce((acc, f) => acc + f.rating, 0) / feedbackList.length).toFixed(1)
    : 'N/A';

  const memberLines = project.members
    .map((m) => `${m.name} (${m.role}) contributed ${m.contributionPercentage}% with ${m.tasksCompleted} completed tasks and ${m.hoursLogged} hours logged.`)
    .join(' ');

  const script = `Hello! Here is the AI-generated project summary for "${project.title}". Currently in the ${project.currentPhase} phase, the team has completed ${completedTasks} out of ${totalTasks} tasks (${insights.progressPercentage}% overall progress), logging ${totalHours} total hours. The project health score is ${insights.healthScore} out of 100 with a ${insights.balanceStatus} workload distribution. Team breakdown: ${memberLines} ${
    insights.overdueTasks.length > 0
      ? `Attention needed: ${insights.overdueTasks.length} task(s) are currently overdue, starting with "${insights.overdueTasks[0].title}".`
      : 'All tasks are currently on schedule with zero overdue items.'
  } Average anonymous peer feedback rating is ${avgRating} out of 5. Key recommendation: ${insights.recommendations[0]}`;

  const slides = [
    {
      title: project.title,
      subtitle: `${project.currentPhase} Phase • ${project.status.toUpperCase()}`,
      bullets: [
        `${insights.progressPercentage}% Complete (${completedTasks}/${totalTasks} tasks)`,
        `${totalHours} Total Hours Logged across ${project.members.length} members`,
        `Health Score: ${insights.healthScore}/100 (${insights.balanceStatus})`,
      ],
      accent: 'from-blue-600 to-emerald-600',
    },
    {
      title: 'Contribution Breakdown',
      subtitle: 'Weighted by hours logged & completed tasks',
      bullets: project.members.map((m) => `${m.name} — ${m.contributionPercentage}% (${m.tasksCompleted} tasks, ${m.hoursLogged}h)`),
      accent: 'from-indigo-600 to-purple-600',
    },
    {
      title: 'Task Pipeline Status',
      subtitle: 'Current execution snapshot',
      bullets: [
        `Completed: ${completedTasks} tasks`,
        `In Progress: ${inProgressTasks} tasks`,
        `To Do: ${todoTasks} tasks`,
        `Overdue Alerts: ${insights.overdueTasks.length}`,
      ],
      accent: 'from-emerald-600 to-teal-600',
    },
    {
      title: 'Peer Feedback & Next Steps',
      subtitle: `Average Rating: ${avgRating} / 5 (${feedbackList.length} reviews)`,
      bullets: insights.recommendations.slice(0, 3),
      accent: 'from-purple-600 to-pink-600',
    },
  ];

  return {
    script,
    summary: {
      projectTitle: project.title,
      progressPercentage: insights.progressPercentage,
      completedTasks,
      totalTasks,
      totalHours,
      healthScore: insights.healthScore,
      slides,
    },
  };
}

// --- Session Auth (Secure HttpOnly Cookies + Hashed Tokens in DB) ---
async function issueSessionCookie(req, res, userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await query('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)', [tokenHash, userId, expiresAt]);
  res.cookie(SESSION_COOKIE_NAME, rawToken, getCookieOptions(req));
}

const requireAuth = asyncHandler(async (req, res, next) => {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 32) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const tokenHash = hashSessionToken(rawToken);
  const { rows } = await query(
    `SELECT s.token, s.expires_at, u.id, u.name, u.email, u.role, u.avatar
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = $1`,
    [tokenHash]
  );

  const session = rows[0];
  if (!session) {
    clearSessionCookie(req, res);
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }

  if (new Date(session.expires_at) < new Date()) {
    await query('DELETE FROM sessions WHERE token = $1', [tokenHash]);
    clearSessionCookie(req, res);
    return res.status(401).json({ error: 'Session expired.' });
  }

  req.user = formatUser(session);
  req.sessionTokenHash = tokenHash;
  next();
});

// --- Health Check (does not leak keys or internal configuration) ---
app.get('/api/health', asyncHandler(async (_req, res) => {
  const [{ rows: uRows }, { rows: pRows }] = await Promise.all([
    query('SELECT COUNT(*)::int AS c FROM users'),
    query('SELECT COUNT(*)::int AS c FROM projects'),
  ]);
  res.json({
    ok: true,
    database: 'PostgreSQL',
    users: uRows[0].c,
    projects: pRows[0].c,
    security: {
      passwordHashing: 'argon2id',
      sessionCookies: 'HttpOnly; SameSite=Lax',
      rbacEnabled: true,
    },
  });
}));

// --- Auth Routes ---
app.post('/api/auth/signup', authLimiter, asyncHandler(async (req, res) => {
  const { email, password, name, role = 'student', professorCode } = req.body || {};
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'Name, email, and password are required.' });
  }
  const normalizedEmail = clampString(email, 254).toLowerCase();
  const cleanName = clampString(name, 100);
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (!cleanName) {
    return res.status(400).json({ error: 'Name cannot be empty.' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
  }

  // Prevent privilege escalation on public signup
  let assignedRole = 'student';
  if (role === 'professor') {
    const requiredCode = process.env.PROFESSOR_SIGNUP_CODE;
    if (!requiredCode || !safeTimingEqualString(String(professorCode || ''), requiredCode)) {
      return res.status(403).json({
        error: 'A valid professor access code is required to register as a professor.',
      });
    }
    assignedRole = 'professor';
  }

  const { rows: existing } = await query('SELECT id FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
  if (existing.length > 0) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const userId = newId();
  const avatar = makeAvatar(normalizedEmail);
  const passwordHash = await hashPassword(password);

  await query(
    `INSERT INTO users (id, name, email, password_hash, role, avatar)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, cleanName, normalizedEmail, passwordHash, assignedRole, avatar]
  );

  await issueSessionCookie(req, res, userId);
  res.status(201).json({
    user: formatUser({ id: userId, name: cleanName, email: normalizedEmail, role: assignedRole, avatar }),
  });
}));

app.post('/api/auth/login', authLimiter, asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const normalizedEmail = clampString(email, 254).toLowerCase();
  const { rows } = await query('SELECT * FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
  const row = rows[0];

  if (!row) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const { valid, needsRehash } = await verifyPassword(password, row.password_hash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  // Seamless automatic upgrade from legacy scrypt hashes to Argon2id
  if (needsRehash) {
    const upgradedHash = await hashPassword(password);
    await query('UPDATE users SET password_hash = $1 WHERE id = $2', [upgradedHash, row.id]);
  }

  await issueSessionCookie(req, res, row.id);
  res.json({ user: formatUser(row) });
}));

app.post('/api/auth/logout', requireAuth, asyncHandler(async (req, res) => {
  await query('DELETE FROM sessions WHERE token = $1', [req.sessionTokenHash]);
  clearSessionCookie(req, res);
  res.json({ ok: true });
}));

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// --- Professor-Only Oversight Route (RBAC) ---
app.get('/api/admin/overview', requireAuth, requireRole('professor'), asyncHandler(async (_req, res) => {
  const [{ rows: stats }, { rows: recentActivity }] = await Promise.all([
    query(`
      SELECT
        (SELECT COUNT(*)::int FROM users WHERE role = 'student') AS student_count,
        (SELECT COUNT(*)::int FROM projects) AS total_projects,
        (SELECT COUNT(*)::int FROM projects WHERE status = 'active') AS active_projects,
        (SELECT COUNT(*)::int FROM project_tasks WHERE status != 'completed' AND deadline < NOW()) AS overdue_tasks
    `),
    query(`
      SELECT a.id, a.project_id, p.title AS project_title, a.user_name, a.action, a.details, a.created_at
      FROM project_activity a
      JOIN projects p ON p.id = a.project_id
      ORDER BY a.created_at DESC
      LIMIT 15
    `),
  ]);

  res.json({
    stats: {
      students: stats[0].student_count,
      totalProjects: stats[0].total_projects,
      activeProjects: stats[0].active_projects,
      overdueTasks: stats[0].overdue_tasks,
    },
    recentActivity: recentActivity.map((a) => ({
      id: a.id,
      projectId: a.project_id,
      projectTitle: a.project_title,
      userName: a.user_name,
      action: a.action,
      details: a.details || '',
      createdAt: new Date(a.created_at).toISOString(),
    })),
  });
}));

// --- Projects CRUD ---
app.get('/api/projects', requireAuth, asyncHandler(async (req, res) => {
  let result;
  if (req.user.role === 'professor') {
    result = await query('SELECT * FROM projects ORDER BY updated_at DESC, created_at DESC');
  } else {
    result = await query(
      `SELECT DISTINCT p.*
       FROM projects p
       LEFT JOIN project_members pm ON pm.project_id = p.id
       WHERE p.created_by = $1 OR pm.user_id = $2 OR LOWER(pm.email) = LOWER($3)
       ORDER BY p.updated_at DESC, p.created_at DESC`,
      [req.user.id, req.user.id, req.user.email]
    );
  }
  const projects = await Promise.all(result.rows.map((row) => loadFullProject(row, req.user)));
  res.json({ projects });
}));

app.get('/api/projects/:id', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  res.json({ project: await loadFullProject(req.projectRow, req.user) });
}));

app.post('/api/projects', requireAuth, asyncHandler(async (req, res) => {
  const { title, description = '', phases, currentPhase, deadline, members = [] } = req.body || {};
  const cleanTitle = clampString(title, 160);
  if (!cleanTitle) return res.status(400).json({ error: 'Project title is required.' });

  const cleanDescription = clampString(description, 2000);
  const projectId = newId();
  const projectPhases =
    Array.isArray(phases) && phases.length > 0
      ? phases.slice(0, 12).map((p) => clampString(p, 50)).filter(Boolean)
      : ['Planning', 'Design', 'Development', 'Testing', 'Deployment'];
  if (projectPhases.length === 0) return res.status(400).json({ error: 'At least one project phase is required.' });

  const activePhase = currentPhase && projectPhases.includes(currentPhase) ? currentPhase : projectPhases[0];
  const dueDate = isValidDateInput(deadline)
    ? new Date(deadline).toISOString()
    : new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();

  await query(
    `INSERT INTO projects (id, title, description, created_by, phases, current_phase, deadline, status)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'active')`,
    [projectId, cleanTitle, cleanDescription, req.user.id, JSON.stringify(projectPhases), activePhase, dueDate]
  );

  const safeMembers = Array.isArray(members) ? members.slice(0, 25) : [];
  const hasCreator = safeMembers.some(
    (m) => clampString(m?.email, 254).toLowerCase() === req.user.email.toLowerCase()
  );
  if (!hasCreator) {
    await query(
      `INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [newId(), projectId, req.user.id, req.user.name, req.user.email, req.user.role === 'professor' ? 'Advisor' : 'Project Lead', req.user.avatar]
    );
  }

  for (const m of safeMembers) {
    const email = clampString(m?.email, 254).toLowerCase();
    const name = clampString(m?.name, 100);
    if (!EMAIL_REGEX.test(email) || !name) continue;
    const { rows: matched } = await query('SELECT id, avatar FROM users WHERE LOWER(email) = $1', [email]);
    await query(
      `INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [newId(), projectId, matched[0]?.id || null, name, email, clampString(m?.role || 'Team Member', 60), matched[0]?.avatar || makeAvatar(email)]
    );
  }

  await query(
    `INSERT INTO project_documents (project_id, title, content, updated_by)
     VALUES ($1, $2, $3, $4)`,
    [
      projectId,
      `${cleanTitle} — Requirements Specification`,
      `# ${cleanTitle}\n\n${cleanDescription || 'Add your project overview, goals, and architecture notes here.'}\n\n## Milestones\n${projectPhases.map((p) => `- ${p}`).join('\n')}`,
      req.user.name,
    ]
  );

  await logActivity(projectId, req.user.name, 'Created project', cleanTitle);
  const { rows: created } = await query('SELECT * FROM projects WHERE id = $1', [projectId]);
  res.status(201).json({ project: await loadFullProject(created[0], req.user) });
}));

app.patch('/api/projects/:id', requireAuth, authorizeProject('canUpdateProject'), asyncHandler(async (req, res) => {
  const projectRow = req.projectRow;
  const { title, description, phases, currentPhase, deadline, status } = req.body || {};
  const existingPhases = ensureArray(projectRow.phases);
  const nextPhasesList =
    Array.isArray(phases) && phases.length > 0
      ? phases.slice(0, 12).map((p) => clampString(p, 50)).filter(Boolean)
      : existingPhases;
  const nextStatus = ['active', 'completed', 'archived'].includes(status) ? status : projectRow.status;
  const nextPhase = currentPhase !== undefined && nextPhasesList.includes(String(currentPhase))
    ? String(currentPhase)
    : projectRow.current_phase;
  const nextDeadline = deadline !== undefined && isValidDateInput(deadline)
    ? new Date(deadline).toISOString()
    : projectRow.deadline;

  await query(
    `UPDATE projects
     SET title = $1, description = $2, phases = $3::jsonb, current_phase = $4, deadline = $5, status = $6, updated_at = NOW()
     WHERE id = $7`,
    [
      title !== undefined ? clampString(title, 160) || projectRow.title : projectRow.title,
      description !== undefined ? clampString(description, 2000) : projectRow.description,
      JSON.stringify(nextPhasesList),
      nextPhase,
      nextDeadline,
      nextStatus,
      projectRow.id,
    ]
  );

  if (nextPhase !== projectRow.current_phase) {
    await logActivity(projectRow.id, req.user.name, 'Changed phase', `Moved to ${nextPhase}`);
  }
  if (nextStatus !== projectRow.status) {
    await logActivity(projectRow.id, req.user.name, 'Updated status', `Marked project as ${nextStatus}`);
  }

  const { rows: updated } = await query('SELECT * FROM projects WHERE id = $1', [projectRow.id]);
  res.json({ project: await loadFullProject(updated[0], req.user) });
}));

app.delete('/api/projects/:id', requireAuth, authorizeProject('canDeleteProject'), asyncHandler(async (req, res) => {
  await query('DELETE FROM projects WHERE id = $1', [req.projectRow.id]);
  res.json({ ok: true });
}));

// --- Members (RBAC: owner or professor only) ---
app.post('/api/projects/:id/members', requireAuth, authorizeProject('canManageMembers'), asyncHandler(async (req, res) => {
  const { name, email, role = 'Team Member' } = req.body || {};
  const cleanName = clampString(name, 100);
  const normalizedEmail = clampString(email, 254).toLowerCase();
  if (!cleanName || !EMAIL_REGEX.test(normalizedEmail)) {
    return res.status(400).json({ error: 'Valid name and email are required.' });
  }

  const { rows: exists } = await query(
    'SELECT id FROM project_members WHERE project_id = $1 AND LOWER(email) = $2',
    [req.projectRow.id, normalizedEmail]
  );
  if (exists.length > 0) return res.status(409).json({ error: 'This member is already part of the project.' });

  const { rows: matched } = await query('SELECT id, avatar FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
  await query(
    `INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [newId(), req.projectRow.id, matched[0]?.id || null, cleanName, normalizedEmail, clampString(role, 60) || 'Team Member', matched[0]?.avatar || makeAvatar(normalizedEmail)]
  );

  await recalculateMemberStats(req.projectRow.id);
  await logActivity(req.projectRow.id, req.user.name, 'Added member', `${cleanName} (${clampString(role, 60)})`);

  const { rows: updated } = await query('SELECT * FROM projects WHERE id = $1', [req.projectRow.id]);
  res.status(201).json({ project: await loadFullProject(updated[0], req.user) });
}));

app.delete('/api/projects/:id/members/:memberId', requireAuth, authorizeProject('canManageMembers'), asyncHandler(async (req, res) => {
  const { rows: memRows } = await query(
    'SELECT * FROM project_members WHERE id = $1 AND project_id = $2',
    [req.params.memberId, req.projectRow.id]
  );
  const target = memRows[0];
  if (!target) return res.status(404).json({ error: 'Member not found.' });
  if (target.user_id && target.user_id === req.projectRow.created_by && req.user.role !== 'professor') {
    return res.status(403).json({ error: 'The project owner cannot remove themselves.' });
  }

  await query('DELETE FROM project_members WHERE id = $1', [target.id]);
  await recalculateMemberStats(req.projectRow.id);
  await logActivity(req.projectRow.id, req.user.name, 'Removed member', target.name);

  const { rows: updated } = await query('SELECT * FROM projects WHERE id = $1', [req.projectRow.id]);
  res.json({ project: await loadFullProject(updated[0], req.user) });
}));

// --- Tasks ---
app.post('/api/projects/:id/tasks', requireAuth, authorizeProject('canCreateTask'), asyncHandler(async (req, res) => {
  const { title, description = '', assignedTo = '', status = 'todo', tags = [], deadline, hoursLogged = 0, priority = 'medium' } = req.body || {};
  const cleanTitle = clampString(title, 180);
  if (!cleanTitle) return res.status(400).json({ error: 'Task title is required.' });

  let safeAssignee = null;
  if (assignedTo) {
    if (!isValidUuid(assignedTo)) return res.status(400).json({ error: 'Invalid assignee ID.' });
    const { rows: mRows } = await query('SELECT id FROM project_members WHERE id = $1 AND project_id = $2', [assignedTo, req.projectRow.id]);
    if (!mRows[0]) return res.status(400).json({ error: 'Assignee must be a member of this project.' });
    safeAssignee = assignedTo;
  }

  const validStatus = ['todo', 'in-progress', 'completed'].includes(status) ? status : 'todo';
  const validPriority = ['low', 'medium', 'high'].includes(priority) ? priority : 'medium';
  const safeTags = Array.isArray(tags) ? tags.slice(0, 10).map((t) => clampString(t, 30)).filter(Boolean) : [];
  const taskDeadline = isValidDateInput(deadline)
    ? new Date(deadline).toISOString()
    : new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
  const safeHours = Math.min(1000, Math.max(0, Number(hoursLogged) || 0));

  await query(
    `INSERT INTO project_tasks (id, project_id, title, description, assigned_to, status, tags, deadline, hours_logged, priority)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
    [newId(), req.projectRow.id, cleanTitle, clampString(description, 1500), safeAssignee, validStatus, JSON.stringify(safeTags), taskDeadline, safeHours, validPriority]
  );

  await recalculateMemberStats(req.projectRow.id);
  await query('UPDATE projects SET updated_at = NOW() WHERE id = $1', [req.projectRow.id]);
  await logActivity(req.projectRow.id, req.user.name, 'Created task', cleanTitle);

  const { rows: updated } = await query('SELECT * FROM projects WHERE id = $1', [req.projectRow.id]);
  res.status(201).json({ project: await loadFullProject(updated[0], req.user) });
}));

app.patch('/api/projects/:id/tasks/:taskId', requireAuth, authorizeProject('canUpdateTask'), asyncHandler(async (req, res) => {
  const { rows: taskRows } = await query(
    'SELECT * FROM project_tasks WHERE id = $1 AND project_id = $2',
    [req.params.taskId, req.projectRow.id]
  );
  const task = taskRows[0];
  if (!task) return res.status(404).json({ error: 'Task not found.' });

  const { title, description, assignedTo, status, tags, deadline, hoursLogged, priority } = req.body || {};

  let nextAssignee = task.assigned_to;
  if (assignedTo !== undefined) {
    if (!assignedTo) {
      nextAssignee = null;
    } else {
      if (!isValidUuid(assignedTo)) return res.status(400).json({ error: 'Invalid assignee ID.' });
      const { rows: mRows } = await query('SELECT id FROM project_members WHERE id = $1 AND project_id = $2', [assignedTo, req.projectRow.id]);
      if (!mRows[0]) return res.status(400).json({ error: 'Assignee must be a member of this project.' });
      nextAssignee = assignedTo;
    }
  }

  const nextStatus = ['todo', 'in-progress', 'completed'].includes(status) ? status : task.status;
  const nextPriority = ['low', 'medium', 'high'].includes(priority) ? priority : task.priority;
  const nextHours = hoursLogged !== undefined ? Math.min(1000, Math.max(0, Number(hoursLogged) || 0)) : Number(task.hours_logged);
  const nextTags = Array.isArray(tags)
    ? tags.slice(0, 10).map((t) => clampString(t, 30)).filter(Boolean)
    : ensureArray(task.tags);
  const nextDeadline = deadline !== undefined && isValidDateInput(deadline)
    ? new Date(deadline).toISOString()
    : task.deadline;

  await query(
    `UPDATE project_tasks
     SET title = $1, description = $2, assigned_to = $3, status = $4, tags = $5::jsonb, deadline = $6, hours_logged = $7, priority = $8, updated_at = NOW()
     WHERE id = $9`,
    [
      title !== undefined ? clampString(title, 180) || task.title : task.title,
      description !== undefined ? clampString(description, 1500) : task.description,
      nextAssignee,
      nextStatus,
      JSON.stringify(nextTags),
      nextDeadline,
      nextHours,
      nextPriority,
      task.id,
    ]
  );

  await recalculateMemberStats(req.projectRow.id);
  await query('UPDATE projects SET updated_at = NOW() WHERE id = $1', [req.projectRow.id]);

  if (nextStatus !== task.status) {
    await logActivity(req.projectRow.id, req.user.name, 'Moved task', `"${task.title}" → ${nextStatus}`);
  } else if (nextHours !== Number(task.hours_logged)) {
    await logActivity(req.projectRow.id, req.user.name, 'Logged hours', `"${task.title}" (${nextHours}h total)`);
  }

  const { rows: updated } = await query('SELECT * FROM projects WHERE id = $1', [req.projectRow.id]);
  res.json({ project: await loadFullProject(updated[0], req.user) });
}));

app.delete('/api/projects/:id/tasks/:taskId', requireAuth, authorizeProject('canDeleteTask'), asyncHandler(async (req, res) => {
  const { rows: taskRows } = await query(
    'SELECT * FROM project_tasks WHERE id = $1 AND project_id = $2',
    [req.params.taskId, req.projectRow.id]
  );
  if (!taskRows[0]) return res.status(404).json({ error: 'Task not found.' });

  await query('DELETE FROM project_tasks WHERE id = $1', [taskRows[0].id]);
  await recalculateMemberStats(req.projectRow.id);
  await logActivity(req.projectRow.id, req.user.name, 'Deleted task', taskRows[0].title);

  const { rows: updated } = await query('SELECT * FROM projects WHERE id = $1', [req.projectRow.id]);
  res.json({ project: await loadFullProject(updated[0], req.user) });
}));

// --- Whiteboard Sticky Notes ---
app.get('/api/projects/:id/notes', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM sticky_notes WHERE project_id = $1 ORDER BY updated_at ASC', [req.projectRow.id]);
  res.json({
    notes: rows.map((n) => ({
      id: n.id,
      projectId: n.project_id,
      x: Number(n.x),
      y: Number(n.y),
      content: n.content,
      color: n.color,
      author: n.author,
      updatedAt: new Date(n.updated_at).toISOString(),
    })),
  });
}));

app.post('/api/projects/:id/notes', requireAuth, authorizeProject('canManageCollaboration'), asyncHandler(async (req, res) => {
  const { x = 120, y = 120, content = 'New idea...', color = 'yellow' } = req.body || {};
  const id = newId();
  const safeColor = ['yellow', 'blue', 'green', 'pink'].includes(color) ? color : 'yellow';
  const safeX = Math.max(0, Math.min(2000, Number(x) || 0));
  const safeY = Math.max(0, Math.min(2000, Number(y) || 0));
  const { rows } = await query(
    `INSERT INTO sticky_notes (id, project_id, x, y, content, color, author)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [id, req.projectRow.id, safeX, safeY, clampString(content, 500), safeColor, req.user.name]
  );
  const n = rows[0];
  res.status(201).json({
    note: { id: n.id, projectId: n.project_id, x: Number(n.x), y: Number(n.y), content: n.content, color: n.color, author: n.author, updatedAt: new Date(n.updated_at).toISOString() },
  });
}));

app.patch('/api/projects/:id/notes/:noteId', requireAuth, authorizeProject('canManageCollaboration'), asyncHandler(async (req, res) => {
  const { rows: existing } = await query('SELECT * FROM sticky_notes WHERE id = $1 AND project_id = $2', [req.params.noteId, req.projectRow.id]);
  const note = existing[0];
  if (!note) return res.status(404).json({ error: 'Note not found.' });

  const { x, y, content, color } = req.body || {};
  const safeColor = ['yellow', 'blue', 'green', 'pink'].includes(color) ? color : note.color;
  const safeX = x !== undefined ? Math.max(0, Math.min(2000, Number(x) || 0)) : note.x;
  const safeY = y !== undefined ? Math.max(0, Math.min(2000, Number(y) || 0)) : note.y;
  const safeContent = content !== undefined ? clampString(content, 500) : note.content;
  const { rows } = await query(
    `UPDATE sticky_notes SET x = $1, y = $2, content = $3, color = $4, updated_at = NOW() WHERE id = $5 RETURNING *`,
    [safeX, safeY, safeContent, safeColor, note.id]
  );
  const n = rows[0];
  res.json({
    note: { id: n.id, projectId: n.project_id, x: Number(n.x), y: Number(n.y), content: n.content, color: n.color, author: n.author, updatedAt: new Date(n.updated_at).toISOString() },
  });
}));

app.delete('/api/projects/:id/notes/:noteId', requireAuth, authorizeProject('canManageCollaboration'), asyncHandler(async (req, res) => {
  await query('DELETE FROM sticky_notes WHERE id = $1 AND project_id = $2', [req.params.noteId, req.projectRow.id]);
  res.json({ ok: true });
}));

// --- Team Chat ---
app.get('/api/projects/:id/chat', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM chat_messages WHERE project_id = $1 ORDER BY created_at ASC LIMIT 200', [req.projectRow.id]);
  res.json({
    messages: rows.map((m) => ({
      id: m.id,
      projectId: m.project_id,
      userId: m.user_id,
      userName: m.user_name,
      userAvatar: m.user_avatar || makeAvatar(m.user_name),
      message: m.message,
      createdAt: new Date(m.created_at).toISOString(),
    })),
  });
}));

app.post('/api/projects/:id/chat', requireAuth, authorizeProject('canManageCollaboration'), asyncHandler(async (req, res) => {
  const cleanMsg = clampString(req.body?.message, 2000);
  if (!cleanMsg) return res.status(400).json({ error: 'Message cannot be empty.' });

  const { rows } = await query(
    `INSERT INTO chat_messages (id, project_id, user_id, user_name, user_avatar, message)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [newId(), req.projectRow.id, req.user.id, req.user.name, req.user.avatar, cleanMsg]
  );
  const m = rows[0];
  res.status(201).json({
    message: { id: m.id, projectId: m.project_id, userId: m.user_id, userName: m.user_name, userAvatar: m.user_avatar, message: m.message, createdAt: new Date(m.created_at).toISOString() },
  });
}));

// --- Shared Project Document ---
app.get('/api/projects/:id/document', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  let { rows } = await query('SELECT * FROM project_documents WHERE project_id = $1', [req.projectRow.id]);
  if (!rows[0]) {
    const inserted = await query(
      `INSERT INTO project_documents (project_id, title, content, updated_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.projectRow.id, `${req.projectRow.title} — Spec`, `# ${req.projectRow.title}\n\nStart collaborating on your requirements document.`, req.user.name]
    );
    rows = inserted.rows;
  }
  const doc = rows[0];
  res.json({
    document: { projectId: doc.project_id, title: doc.title, content: doc.content, updatedBy: doc.updated_by || 'Team', updatedAt: new Date(doc.updated_at).toISOString() },
  });
}));

app.put('/api/projects/:id/document', requireAuth, authorizeProject('canManageCollaboration'), asyncHandler(async (req, res) => {
  const cleanTitle = clampString(req.body?.title || `${req.projectRow.title} — Spec`, 200);
  const cleanContent = isSafeString(req.body?.content, 50000) ? req.body.content : clampString(req.body?.content, 50000);

  const { rows } = await query(
    `INSERT INTO project_documents (project_id, title, content, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (project_id) DO UPDATE SET
       title = EXCLUDED.title,
       content = EXCLUDED.content,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING *`,
    [req.projectRow.id, cleanTitle, cleanContent, req.user.name]
  );
  await logActivity(req.projectRow.id, req.user.name, 'Updated document', cleanTitle);
  const doc = rows[0];
  res.json({
    document: { projectId: doc.project_id, title: doc.title, content: doc.content, updatedBy: doc.updated_by, updatedAt: new Date(doc.updated_at).toISOString() },
  });
}));

// --- Anonymous Feedback ---
app.get('/api/projects/:id/feedback', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM anonymous_feedback WHERE project_id = $1 ORDER BY created_at DESC', [req.projectRow.id]);
  res.json({
    feedback: rows.map((f) => ({
      id: f.id,
      projectId: f.project_id,
      targetMemberName: f.target_member_name,
      category: f.category,
      rating: Number(f.rating),
      comment: f.comment,
      createdAt: new Date(f.created_at).toISOString(),
    })),
  });
}));

app.post('/api/projects/:id/feedback', requireAuth, authorizeProject('canSubmitFeedback'), asyncHandler(async (req, res) => {
  const { targetMemberName = 'Team', category = 'Collaboration', rating, comment } = req.body || {};
  const numericRating = Number(rating);
  const cleanComment = clampString(comment, 2000);
  if (!cleanComment || !Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
    return res.status(400).json({ error: 'Please provide a rating (1–5) and feedback comment.' });
  }
  const { rows } = await query(
    `INSERT INTO anonymous_feedback (id, project_id, target_member_name, category, rating, comment)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [newId(), req.projectRow.id, clampString(targetMemberName, 100), clampString(category, 60), Math.round(numericRating), cleanComment]
  );
  const f = rows[0];
  res.status(201).json({
    feedback: { id: f.id, projectId: f.project_id, targetMemberName: f.target_member_name, category: f.category, rating: Number(f.rating), comment: f.comment, createdAt: new Date(f.created_at).toISOString() },
  });
}));

// --- AI Nudges (RBAC: owner or professor to send; members can view & acknowledge) ---
app.get('/api/projects/:id/nudges', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM ai_nudges WHERE project_id = $1 ORDER BY created_at DESC', [req.projectRow.id]);
  res.json({
    nudges: rows.map((n) => ({
      id: n.id,
      projectId: n.project_id,
      targetMemberId: n.target_member_id,
      targetMemberName: n.target_member_name,
      nudgeType: n.nudge_type,
      message: n.message,
      status: n.status,
      createdAt: new Date(n.created_at).toISOString(),
    })),
  });
}));

app.post('/api/projects/:id/nudges', requireAuth, authorizeProject('canSendNudge'), asyncHandler(async (req, res) => {
  const { targetMemberId = null, targetMemberName = 'Team', nudgeType = 'reminder', message } = req.body || {};
  const validType = ['reminder', 'motivation', 'workload_balance'].includes(nudgeType) ? nudgeType : 'reminder';
  const safeTargetId = targetMemberId && isValidUuid(targetMemberId) ? targetMemberId : null;
  const cleanTargetName = clampString(targetMemberName, 100);
  const customMsg = clampString(message, 1000);
  const finalMessage = customMsg || generateNudgeText(validType, cleanTargetName, req.projectRow.title);

  const { rows } = await query(
    `INSERT INTO ai_nudges (id, project_id, target_member_id, target_member_name, nudge_type, message, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'sent') RETURNING *`,
    [newId(), req.projectRow.id, safeTargetId, cleanTargetName, validType, finalMessage]
  );
  await logActivity(req.projectRow.id, req.user.name, 'Sent AI nudge', `${validType.replace('_', ' ')} → ${cleanTargetName}`);
  const n = rows[0];
  res.status(201).json({
    nudge: { id: n.id, projectId: n.project_id, targetMemberId: n.target_member_id, targetMemberName: n.target_member_name, nudgeType: n.nudge_type, message: n.message, status: n.status, createdAt: new Date(n.created_at).toISOString() },
  });
}));

app.patch('/api/projects/:id/nudges/:nudgeId', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const status = req.body?.status === 'acknowledged' ? 'acknowledged' : 'sent';
  const result = await query(
    'UPDATE ai_nudges SET status = $1 WHERE id = $2 AND project_id = $3 RETURNING id',
    [status, req.params.nudgeId, req.projectRow.id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Nudge not found.' });
  res.json({ ok: true, status });
}));

// --- Voice Notes ---
app.get('/api/projects/:id/voice-notes', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM voice_notes WHERE project_id = $1 ORDER BY created_at DESC', [req.projectRow.id]);
  res.json({
    voiceNotes: rows.map((v) => ({
      id: v.id,
      projectId: v.project_id,
      userId: v.user_id,
      authorName: v.author_name,
      title: v.title,
      transcript: v.transcript || '',
      durationSeconds: Number(v.duration_seconds || 0),
      audioData: v.audio_data,
      createdAt: new Date(v.created_at).toISOString(),
    })),
  });
}));

app.post('/api/projects/:id/voice-notes', requireAuth, authorizeProject('canManageCollaboration'), asyncHandler(async (req, res) => {
  const { title = 'Voice Update', transcript = '', durationSeconds = 0, audioData = null } = req.body || {};
  let safeAudio = null;
  if (audioData !== null && audioData !== undefined && audioData !== '') {
    if (typeof audioData !== 'string' || audioData.length > 5_000_000 || !ALLOWED_AUDIO_DATA_PREFIX.test(audioData)) {
      return res.status(400).json({ error: 'Invalid or oversized audio payload.' });
    }
    safeAudio = audioData;
  }

  const cleanTitle = clampString(title, 140) || 'Voice Update';
  const { rows } = await query(
    `INSERT INTO voice_notes (id, project_id, user_id, author_name, title, transcript, duration_seconds, audio_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [newId(), req.projectRow.id, req.user.id, req.user.name, cleanTitle, clampString(transcript, 2000), Math.min(3600, Math.max(0, Math.round(Number(durationSeconds) || 0))), safeAudio]
  );
  await logActivity(req.projectRow.id, req.user.name, 'Added voice note', cleanTitle);
  const v = rows[0];
  res.status(201).json({
    voiceNote: { id: v.id, projectId: v.project_id, userId: v.user_id, authorName: v.author_name, title: v.title, transcript: v.transcript, durationSeconds: Number(v.duration_seconds), audioData: v.audio_data, createdAt: new Date(v.created_at).toISOString() },
  });
}));

// RBAC: only the author, project owner, or professor can delete a voice note
app.delete('/api/projects/:id/voice-notes/:noteId', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM voice_notes WHERE id = $1 AND project_id = $2', [req.params.noteId, req.projectRow.id]);
  const note = rows[0];
  if (!note) return res.status(404).json({ error: 'Voice note not found.' });

  const isPrivileged = req.projectRole === 'professor' || req.projectRole === 'owner';
  const isAuthor = note.user_id ? note.user_id === req.user.id : note.author_name === req.user.name;
  if (!isPrivileged && !isAuthor) {
    return res.status(403).json({ error: 'Forbidden: you can only delete your own voice notes.' });
  }

  await query('DELETE FROM voice_notes WHERE id = $1', [note.id]);
  res.json({ ok: true });
}));

// --- Activity Log ---
app.get('/api/projects/:id/activity', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM project_activity WHERE project_id = $1 ORDER BY created_at DESC LIMIT 20', [req.projectRow.id]);
  res.json({
    activity: rows.map((a) => ({
      id: a.id,
      projectId: a.project_id,
      userName: a.user_name,
      action: a.action,
      details: a.details || '',
      createdAt: new Date(a.created_at).toISOString(),
    })),
  });
}));

// --- Computed AI Insights ---
app.get('/api/projects/:id/insights', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const project = await loadFullProject(req.projectRow, req.user);
  res.json({ insights: computeInsights(project) });
}));

// --- Report / Video Summary Snapshots ---
app.get('/api/projects/:id/reports/summaries', requireAuth, authorizeProject('canViewProject'), asyncHandler(async (req, res) => {
  const { rows } = await query('SELECT * FROM report_snapshots WHERE project_id = $1 ORDER BY created_at DESC LIMIT 10', [req.projectRow.id]);
  res.json({
    summaries: rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      mode: r.mode,
      videoUrl: r.video_url,
      script: r.script,
      summary: typeof r.summary_json === 'string' ? JSON.parse(r.summary_json) : r.summary_json,
      createdAt: new Date(r.created_at).toISOString(),
    })),
  });
}));

app.post('/api/projects/:id/reports/summary', requireAuth, authorizeProject('canGenerateReport'), asyncHandler(async (req, res) => {
  const project = await loadFullProject(req.projectRow, req.user);
  const insights = computeInsights(project);
  const { rows: feedbackList } = await query('SELECT * FROM anonymous_feedback WHERE project_id = $1', [req.projectRow.id]);
  const { script, summary } = buildReportData(project, insights, feedbackList);

  let mode = 'interactive';
  let videoUrl = null;

  // API key stays strictly server-side
  if (process.env.TAVUS_API_KEY) {
    try {
      const tavusResp = await fetch('https://tavusapi.com/v2/videos', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.TAVUS_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          script,
          replica_id: process.env.TAVUS_REPLICA_ID || 'r783537ef5',
          video_name: `${project.title} - Project Summary`,
        }),
      });
      if (tavusResp.ok) {
        const result = await tavusResp.json();
        if (result.hosted_url || result.download_url) {
          videoUrl = result.download_url || result.hosted_url;
          mode = 'tavus';
        }
      }
    } catch {
      // Never log or expose secret keys
      console.warn('[Tavus] Request failed; falling back to interactive summary.');
    }
  }

  const id = newId();
  await query(
    `INSERT INTO report_snapshots (id, project_id, user_id, mode, video_url, script, summary_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [id, project.id, req.user.id, mode, videoUrl, script, JSON.stringify(summary)]
  );

  await logActivity(project.id, req.user.name, 'Generated summary', `${mode === 'tavus' ? 'AI Video' : 'Interactive Summary'} snapshot created`);
  res.status(201).json({
    snapshot: { id, projectId: project.id, mode, videoUrl, script, summary, createdAt: new Date().toISOString() },
  });
}));

// --- Data-Aware AI Assistant ---
app.post('/api/assistant/chat', requireAuth, asyncHandler(async (req, res) => {
  const { message = '', projectId } = req.body || {};
  const q = clampString(message, 1000).toLowerCase();
  if (!q) return res.status(400).json({ error: 'Message is required.' });

  let project = null;
  let insights = null;
  if (projectId) {
    if (!isValidUuid(projectId)) return res.status(400).json({ error: 'Invalid projectId format.' });
    const resolved = await resolveProjectAccess(req.user, projectId);
    if (resolved) {
      project = await loadFullProject(resolved.projectRow, req.user);
      insights = computeInsights(project);
    }
  } else {
    const result =
      req.user.role === 'professor'
        ? await query("SELECT * FROM projects WHERE status = 'active' ORDER BY updated_at DESC LIMIT 1")
        : await query(
            `SELECT DISTINCT p.* FROM projects p
             LEFT JOIN project_members pm ON pm.project_id = p.id
             WHERE (p.created_by = $1 OR pm.user_id = $2 OR LOWER(pm.email) = LOWER($3))
             AND p.status = 'active'
             ORDER BY p.updated_at DESC LIMIT 1`,
            [req.user.id, req.user.id, req.user.email]
          );
    if (result.rows[0]) {
      project = await loadFullProject(result.rows[0], req.user);
      insights = computeInsights(project);
    }
  }

  let reply = '';
  if (!project) {
    reply =
      'You currently have no active projects yet. Click "Create New Project" on your dashboard to set up your team, phases, and tasks — then I can analyze real contribution metrics for you!';
  } else if (q.includes('overdue') || q.includes('late') || q.includes('deadline') || q.includes('risk')) {
    if (insights.overdueTasks.length > 0) {
      const list = insights.overdueTasks.map((t) => `"${t.title}" (${t.assigneeName})`).join(', ');
      reply = `In "${project.title}", there ${insights.overdueTasks.length === 1 ? 'is' : 'are'} ${insights.overdueTasks.length} overdue task(s): ${list}. I recommend sending a gentle check-in nudge from the AI Insights tab or splitting the task scope.`;
    } else {
      const daysLeft = Math.max(0, Math.ceil((new Date(project.deadline).getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
      reply = `Good news! "${project.title}" has zero overdue tasks right now. Your project deadline is in ${daysLeft} day(s) with a health score of ${insights.healthScore}/100.`;
    }
  } else if (q.includes('team') || q.includes('member') || q.includes('contribut') || q.includes('fair') || q.includes('balance') || q.includes('grade')) {
    const breakdown = project.members.map((m) => `${m.name}: ${m.contributionPercentage}% (${m.tasksCompleted} done, ${m.hoursLogged}h)`).join('; ');
    reply = `Live contribution breakdown for "${project.title}" (${insights.balanceStatus}): ${breakdown}. ${insights.recommendations[0]}`;
  } else if (q.includes('progress') || q.includes('status') || q.includes('summary') || q.includes('health')) {
    const completed = project.tasks.filter((t) => t.status === 'completed').length;
    const total = project.tasks.length;
    const totalHours = project.members.reduce((a, m) => a + m.hoursLogged, 0);
    reply = `"${project.title}" is in the ${project.currentPhase} phase at ${insights.progressPercentage}% complete (${completed}/${total} tasks done, ${totalHours}h logged). Health score: ${insights.healthScore}/100 (${insights.balanceStatus}).`;
  } else if (q.includes('task') || q.includes('next') || q.includes('todo') || q.includes('focus')) {
    const open = project.tasks.filter((t) => t.status !== 'completed');
    const high = open.filter((t) => t.priority === 'high');
    if (high.length > 0) {
      reply = `Priority focus for "${project.title}": ${high.slice(0, 3).map((t) => `"${t.title}" (${t.status})`).join(', ')}. Completing these will unlock the biggest jump in project progress.`;
    } else if (open.length > 0) {
      reply = `There are ${open.length} open task(s) remaining. Next up: "${open[0].title}".`;
    } else {
      reply = `Every task in "${project.title}" is completed! You can generate the final Report Summary and mark the project complete.`;
    }
  } else if (q.includes('nudge') || q.includes('remind')) {
    const candidate = [...project.members].sort((a, b) => a.contributionPercentage - b.contributionPercentage)[0];
    reply = candidate
      ? `Based on current metrics, ${candidate.name} (${candidate.contributionPercentage}% contribution) is the best candidate for a supportive reminder nudge. Head to Project Details → AI Insights or Collaborate → Voice Notes & Nudges to send and log it.`
      : 'Add team members first so I can suggest targeted nudges.';
  } else {
    reply = `I'm connected directly to your PostgreSQL database for "${project.title}" (${insights.progressPercentage}% complete, health score ${insights.healthScore}/100). Try asking about "progress", "team contributions", "overdue tasks", "next priority", or "who to nudge".`;
  }

  res.json({ reply, projectTitle: project?.title || null });
}));

// Server-side ElevenLabs TTS proxy (keeps API keys strictly off the client + validates voiceId)
app.post('/api/assistant/tts', requireAuth, asyncHandler(async (req, res) => {
  const { text, voiceId = '21m00Tcm4TlvDq8ikWAM' } = req.body || {};
  const cleanText = clampString(text, 2000);
  if (!cleanText) return res.status(400).json({ error: 'Text is required.' });
  if (!SAFE_VOICE_ID_REGEX.test(String(voiceId))) {
    return res.status(400).json({ error: 'Invalid voice ID.' });
  }
  if (!process.env.ELEVENLABS_API_KEY) {
    return res.status(501).json({ error: 'TTS provider not configured on server; use browser speech synthesis.' });
  }
  const resp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
    method: 'POST',
    headers: {
      Accept: 'audio/mpeg',
      'Content-Type': 'application/json',
      'xi-api-key': process.env.ELEVENLABS_API_KEY,
    },
    body: JSON.stringify({
      text: cleanText,
      model_id: 'eleven_monolingual_v1',
      voice_settings: { stability: 0.65, similarity_boost: 0.75 },
    }),
  });
  if (!resp.ok) return res.status(502).json({ error: 'TTS provider request failed.' });
  const buf = Buffer.from(await resp.arrayBuffer());
  res.setHeader('Content-Type', 'audio/mpeg');
  res.send(buf);
}));

// Serve built frontend in production if dist/ exists
const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// Safe central error handler (never leaks SQL internals, secrets, or stack traces)
app.use((err, _req, res, _next) => {
  console.error('[API Error]', err?.code || '', err?.message || err);
  if (err?.code === '23505') {
    return res.status(409).json({ error: 'A record with that value already exists.' });
  }
  if (err?.code === '22P02') {
    return res.status(400).json({ error: 'Invalid input syntax.' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON body.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload too large.' });
  }
  res.status(500).json({ error: 'Internal server error.' });
});

async function start() {
  try {
    await initDatabase();
    const server = app.listen(PORT, () => {
      console.log(`CollabKill API + PostgreSQL server running on http://localhost:${PORT}`);
    });

    const shutdown = (signal) => {
      console.log(`[CollabKill] Received ${signal}, shutting down gracefully...`);
      server.close(async () => {
        try {
          await pool.end();
        } finally {
          process.exit(0);
        }
      });
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (err) {
    console.error('[CollabKill] Failed to initialize PostgreSQL database:', err.message);
    process.exit(1);
  }
}

start();
