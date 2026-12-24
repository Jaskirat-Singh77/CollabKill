import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  db,
  hashPassword,
  verifyPassword,
  makeAvatar,
  newId,
  recalculateMemberStats,
  logActivity,
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(express.json({ limit: '10mb' }));

// CORS for local development flexibility
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// --- Helpers ---
function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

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
    tags: safeJsonParse(t.tags, []),
    deadline: t.deadline,
    hoursLogged: Number(t.hours_logged || 0),
    priority: t.priority,
    createdAt: t.created_at,
  };
}

function loadFullProject(projectRow) {
  const members = db
    .prepare('SELECT * FROM project_members WHERE project_id = ? ORDER BY joined_at ASC')
    .all(projectRow.id)
    .map(formatMember);

  const tasks = db
    .prepare('SELECT * FROM project_tasks WHERE project_id = ? ORDER BY created_at ASC')
    .all(projectRow.id)
    .map(formatTask);

  return {
    id: projectRow.id,
    title: projectRow.title,
    description: projectRow.description || '',
    createdBy: projectRow.created_by,
    members,
    tasks,
    phases: safeJsonParse(projectRow.phases, ['Planning', 'Design', 'Development', 'Testing', 'Deployment']),
    currentPhase: projectRow.current_phase || 'Planning',
    deadline: projectRow.deadline,
    status: projectRow.status,
    createdAt: projectRow.created_at,
    updatedAt: projectRow.updated_at,
  };
}

function userCanAccessProject(user, projectId) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  if (!project) return null;
  if (user.role === 'professor') return project;
  if (project.created_by === user.id) return project;
  const member = db
    .prepare('SELECT id FROM project_members WHERE project_id = ? AND (user_id = ? OR LOWER(email) = LOWER(?))')
    .get(projectId, user.id, user.email);
  return member ? project : null;
}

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

  // Compute health score (0-100)
  let healthScore = 100;
  healthScore -= Math.min(35, overdueTasks.length * 14);
  if (balanceStatus === 'imbalanced') healthScore -= 18;
  else if (balanceStatus === 'moderate') healthScore -= 8;
  if (totalTasks > 0 && progressPercentage < 30 && project.status === 'active') {
    healthScore -= 10;
  }
  const daysLeft = Math.ceil((new Date(project.deadline).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft < 7 && progressPercentage < 75 && project.status === 'active') {
    healthScore -= 12;
  }
  healthScore = Math.max(25, Math.min(100, Math.round(healthScore)));

  const alerts = [];
  const strengths = [];
  const recommendations = [];

  // Overdue alert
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

  // Contribution imbalance alerts
  if (memberCount > 1 && totalTasks > 0) {
    const lowMembers = project.members.filter((m) => m.contributionPercentage < idealShare * 0.6);
    const highMembers = project.members.filter((m) => m.contributionPercentage > idealShare * 1.4);

    for (const m of lowMembers) {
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

    for (const m of highMembers) {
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

  // Strengths
  const topMembers = [...project.members]
    .sort((a, b) => b.contributionPercentage - a.contributionPercentage)
    .slice(0, 2);

  for (const m of topMembers) {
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
      message: `No overdue tasks detected — all active deliverables are tracking against their deadlines.`,
    });
  }

  if (recommendations.length === 0) {
    recommendations.push('Maintain weekly standups and keep logging hours as tasks move through review.');
    recommendations.push('Collect anonymous peer feedback before switching to the next project phase.');
  }

  return {
    healthScore,
    balanceStatus,
    progressPercentage,
    overdueTasks,
    alerts,
    strengths,
    recommendations,
  };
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
    .map(
      (m) =>
        `${m.name} (${m.role}) contributed ${m.contributionPercentage}% with ${m.tasksCompleted} completed tasks and ${m.hoursLogged} hours logged.`
    )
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
      bullets: project.members.map(
        (m) => `${m.name} — ${m.contributionPercentage}% (${m.tasksCompleted} tasks, ${m.hoursLogged}h)`
      ),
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

// --- Auth Middleware ---
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString(); // 7 days
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    expiresAt
  );
  return token;
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });

  const session = db
    .prepare(
      `SELECT s.token, s.expires_at, u.id, u.name, u.email, u.role, u.avatar
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!session) return res.status(401).json({ error: 'Invalid or expired session' });
  if (new Date(session.expires_at) < new Date()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return res.status(401).json({ error: 'Session expired' });
  }

  req.user = formatUser(session);
  req.token = token;
  next();
}

// --- Health Check ---
app.get('/api/health', (_req, res) => {
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const projectCount = db.prepare('SELECT COUNT(*) as c FROM projects').get().c;
  res.json({
    ok: true,
    database: 'SQLite (node:sqlite)',
    users: userCount,
    projects: projectCount,
    externalAI: {
      tavusConfigured: Boolean(process.env.TAVUS_API_KEY),
      elevenlabsConfigured: Boolean(process.env.ELEVENLABS_API_KEY),
    },
  });
});

// --- Auth Routes ---
app.post('/api/auth/signup', (req, res) => {
  const { email, password, name, role = 'student' } = req.body || {};
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'Name, email, and password are required.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const normalizedRole = role === 'professor' ? 'professor' : 'student';
  const normalizedEmail = String(email).trim().toLowerCase();

  const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const userId = newId();
  const avatar = makeAvatar(normalizedEmail);
  db.prepare(`
    INSERT INTO users (id, name, email, password_hash, role, avatar)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, String(name).trim(), normalizedEmail, hashPassword(password), normalizedRole, avatar);

  const token = createSession(userId);
  const user = formatUser({ id: userId, name: String(name).trim(), email: normalizedEmail, role: normalizedRole, avatar });
  res.status(201).json({ token, user });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
  if (!row || !verifyPassword(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  const token = createSession(row.id);
  res.json({ token, user: formatUser(row) });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// --- Projects CRUD ---
app.get('/api/projects', requireAuth, (req, res) => {
  let rows;
  if (req.user.role === 'professor') {
    rows = db.prepare('SELECT * FROM projects ORDER BY updated_at DESC, created_at DESC').all();
  } else {
    rows = db
      .prepare(
        `SELECT DISTINCT p.*
         FROM projects p
         LEFT JOIN project_members pm ON pm.project_id = p.id
         WHERE p.created_by = ? OR pm.user_id = ? OR LOWER(pm.email) = LOWER(?)
         ORDER BY p.updated_at DESC, p.created_at DESC`
      )
      .all(req.user.id, req.user.id, req.user.email);
  }
  res.json({ projects: rows.map(loadFullProject) });
});

app.get('/api/projects/:id', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  res.json({ project: loadFullProject(projectRow) });
});

app.post('/api/projects', requireAuth, (req, res) => {
  const { title, description = '', phases, currentPhase, deadline, members = [] } = req.body || {};
  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: 'Project title is required.' });
  }

  const projectId = newId();
  const projectPhases =
    Array.isArray(phases) && phases.length > 0
      ? phases.map((p) => String(p).trim()).filter(Boolean)
      : ['Planning', 'Design', 'Development', 'Testing', 'Deployment'];
  const activePhase = currentPhase && projectPhases.includes(currentPhase) ? currentPhase : projectPhases[0];
  const dueDate = deadline ? new Date(deadline).toISOString() : new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();

  db.prepare(`
    INSERT INTO projects (id, title, description, created_by, phases, current_phase, deadline, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
  `).run(projectId, String(title).trim(), String(description).trim(), req.user.id, JSON.stringify(projectPhases), activePhase, dueDate);

  const insertMember = db.prepare(`
    INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  // Ensure creator is included as a member unless already listed
  const hasCreator = members.some(
    (m) => String(m.email || '').trim().toLowerCase() === req.user.email.toLowerCase()
  );
  if (!hasCreator) {
    insertMember.run(
      newId(),
      projectId,
      req.user.id,
      req.user.name,
      req.user.email,
      req.user.role === 'professor' ? 'Advisor' : 'Project Lead',
      req.user.avatar
    );
  }

  for (const m of members) {
    const email = String(m.email || '').trim().toLowerCase();
    const name = String(m.name || '').trim();
    if (!email || !name) continue;
    const matchedUser = db.prepare('SELECT id, avatar FROM users WHERE LOWER(email) = ?').get(email);
    insertMember.run(
      newId(),
      projectId,
      matchedUser?.id || null,
      name,
      email,
      String(m.role || 'Team Member').trim(),
      matchedUser?.avatar || makeAvatar(email)
    );
  }

  // Initialize shared document
  db.prepare(`
    INSERT INTO project_documents (project_id, title, content, updated_by)
    VALUES (?, ?, ?, ?)
  `).run(
    projectId,
    `${String(title).trim()} — Requirements Specification`,
    `# ${String(title).trim()}\n\n${String(description).trim() || 'Add your project overview, goals, and architecture notes here.'}\n\n## Milestones\n${projectPhases.map((p) => `- ${p}`).join('\n')}`,
    req.user.name
  );

  logActivity(projectId, req.user.name, 'Created project', `${String(title).trim()}`);

  const created = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  res.status(201).json({ project: loadFullProject(created) });
});

app.patch('/api/projects/:id', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });

  const { title, description, phases, currentPhase, deadline, status } = req.body || {};
  const nextPhases = Array.isArray(phases) ? JSON.stringify(phases) : projectRow.phases;
  const nextStatus = ['active', 'completed', 'archived'].includes(status) ? status : projectRow.status;

  db.prepare(`
    UPDATE projects
    SET title = ?, description = ?, phases = ?, current_phase = ?, deadline = ?, status = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    title !== undefined ? String(title).trim() : projectRow.title,
    description !== undefined ? String(description).trim() : projectRow.description,
    nextPhases,
    currentPhase !== undefined ? String(currentPhase) : projectRow.current_phase,
    deadline !== undefined ? new Date(deadline).toISOString() : projectRow.deadline,
    nextStatus,
    projectRow.id
  );

  if (currentPhase && currentPhase !== projectRow.current_phase) {
    logActivity(projectRow.id, req.user.name, 'Changed phase', `Moved to ${currentPhase}`);
  }
  if (status && status !== projectRow.status) {
    logActivity(projectRow.id, req.user.name, 'Updated status', `Marked project as ${status}`);
  }

  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectRow.id);
  res.json({ project: loadFullProject(updated) });
});

app.delete('/api/projects/:id', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  db.prepare('DELETE FROM projects WHERE id = ?').run(projectRow.id);
  res.json({ ok: true });
});

// --- Project Members ---
app.post('/api/projects/:id/members', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });

  const { name, email, role = 'Team Member' } = req.body || {};
  if (!name || !email) return res.status(400).json({ error: 'Name and email are required.' });

  const normalizedEmail = String(email).trim().toLowerCase();
  const exists = db
    .prepare('SELECT id FROM project_members WHERE project_id = ? AND LOWER(email) = ?')
    .get(projectRow.id, normalizedEmail);
  if (exists) return res.status(409).json({ error: 'This member is already part of the project.' });

  const matchedUser = db.prepare('SELECT id, avatar FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
  const memberId = newId();
  db.prepare(`
    INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    memberId,
    projectRow.id,
    matchedUser?.id || null,
    String(name).trim(),
    normalizedEmail,
    String(role).trim(),
    matchedUser?.avatar || makeAvatar(normalizedEmail)
  );

  recalculateMemberStats(projectRow.id);
  logActivity(projectRow.id, req.user.name, 'Added member', `${name} (${role})`);

  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectRow.id);
  res.status(201).json({ project: loadFullProject(updated) });
});

app.delete('/api/projects/:id/members/:memberId', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });

  const member = db
    .prepare('SELECT * FROM project_members WHERE id = ? AND project_id = ?')
    .get(req.params.memberId, projectRow.id);
  if (!member) return res.status(404).json({ error: 'Member not found' });

  db.prepare('DELETE FROM project_members WHERE id = ?').run(member.id);
  recalculateMemberStats(projectRow.id);
  logActivity(projectRow.id, req.user.name, 'Removed member', member.name);

  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectRow.id);
  res.json({ project: loadFullProject(updated) });
});

// --- Tasks CRUD ---
app.post('/api/projects/:id/tasks', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });

  const {
    title,
    description = '',
    assignedTo = '',
    status = 'todo',
    tags = [],
    deadline,
    hoursLogged = 0,
    priority = 'medium',
  } = req.body || {};

  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: 'Task title is required.' });
  }

  const taskId = newId();
  const validStatus = ['todo', 'in-progress', 'completed'].includes(status) ? status : 'todo';
  const validPriority = ['low', 'medium', 'high'].includes(priority) ? priority : 'medium';
  const taskDeadline = deadline ? new Date(deadline).toISOString() : new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();

  db.prepare(`
    INSERT INTO project_tasks (id, project_id, title, description, assigned_to, status, tags, deadline, hours_logged, priority)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    taskId,
    projectRow.id,
    String(title).trim(),
    String(description).trim(),
    assignedTo || null,
    validStatus,
    JSON.stringify(Array.isArray(tags) ? tags : []),
    taskDeadline,
    Math.max(0, Number(hoursLogged) || 0),
    validPriority
  );

  recalculateMemberStats(projectRow.id);
  db.prepare("UPDATE projects SET updated_at = datetime('now') WHERE id = ?").run(projectRow.id);
  logActivity(projectRow.id, req.user.name, 'Created task', String(title).trim());

  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectRow.id);
  res.status(201).json({ project: loadFullProject(updated) });
});

app.patch('/api/projects/:id/tasks/:taskId', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });

  const task = db
    .prepare('SELECT * FROM project_tasks WHERE id = ? AND project_id = ?')
    .get(req.params.taskId, projectRow.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  const { title, description, assignedTo, status, tags, deadline, hoursLogged, priority } = req.body || {};
  const nextStatus = ['todo', 'in-progress', 'completed'].includes(status) ? status : task.status;
  const nextPriority = ['low', 'medium', 'high'].includes(priority) ? priority : task.priority;
  const nextHours = hoursLogged !== undefined ? Math.max(0, Number(hoursLogged) || 0) : task.hours_logged;

  db.prepare(`
    UPDATE project_tasks
    SET title = ?, description = ?, assigned_to = ?, status = ?, tags = ?, deadline = ?, hours_logged = ?, priority = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    title !== undefined ? String(title).trim() : task.title,
    description !== undefined ? String(description).trim() : task.description,
    assignedTo !== undefined ? assignedTo || null : task.assigned_to,
    nextStatus,
    Array.isArray(tags) ? JSON.stringify(tags) : task.tags,
    deadline !== undefined ? new Date(deadline).toISOString() : task.deadline,
    nextHours,
    nextPriority,
    task.id
  );

  recalculateMemberStats(projectRow.id);
  db.prepare("UPDATE projects SET updated_at = datetime('now') WHERE id = ?").run(projectRow.id);

  if (nextStatus !== task.status) {
    logActivity(projectRow.id, req.user.name, 'Moved task', `"${task.title}" → ${nextStatus}`);
  } else if (nextHours !== task.hours_logged) {
    logActivity(projectRow.id, req.user.name, 'Logged hours', `"${task.title}" (${nextHours}h total)`);
  }

  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectRow.id);
  res.json({ project: loadFullProject(updated) });
});

app.delete('/api/projects/:id/tasks/:taskId', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });

  const task = db
    .prepare('SELECT * FROM project_tasks WHERE id = ? AND project_id = ?')
    .get(req.params.taskId, projectRow.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  db.prepare('DELETE FROM project_tasks WHERE id = ?').run(task.id);
  recalculateMemberStats(projectRow.id);
  logActivity(projectRow.id, req.user.name, 'Deleted task', task.title);

  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectRow.id);
  res.json({ project: loadFullProject(updated) });
});

// --- Whiteboard Sticky Notes ---
app.get('/api/projects/:id/notes', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const notes = db
    .prepare('SELECT * FROM sticky_notes WHERE project_id = ? ORDER BY updated_at ASC')
    .all(projectRow.id)
    .map((n) => ({
      id: n.id,
      projectId: n.project_id,
      x: Number(n.x),
      y: Number(n.y),
      content: n.content,
      color: n.color,
      author: n.author,
      updatedAt: n.updated_at,
    }));
  res.json({ notes });
});

app.post('/api/projects/:id/notes', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const { x = 120, y = 120, content = 'New idea...', color = 'yellow' } = req.body || {};
  const id = newId();
  const safeColor = ['yellow', 'blue', 'green', 'pink'].includes(color) ? color : 'yellow';
  db.prepare(`
    INSERT INTO sticky_notes (id, project_id, x, y, content, color, author)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, projectRow.id, Number(x), Number(y), String(content), safeColor, req.user.name);
  const note = db.prepare('SELECT * FROM sticky_notes WHERE id = ?').get(id);
  res.status(201).json({
    note: {
      id: note.id,
      projectId: note.project_id,
      x: Number(note.x),
      y: Number(note.y),
      content: note.content,
      color: note.color,
      author: note.author,
      updatedAt: note.updated_at,
    },
  });
});

app.patch('/api/projects/:id/notes/:noteId', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const note = db
    .prepare('SELECT * FROM sticky_notes WHERE id = ? AND project_id = ?')
    .get(req.params.noteId, projectRow.id);
  if (!note) return res.status(404).json({ error: 'Note not found' });

  const { x, y, content, color } = req.body || {};
  const safeColor = ['yellow', 'blue', 'green', 'pink'].includes(color) ? color : note.color;
  db.prepare(`
    UPDATE sticky_notes
    SET x = ?, y = ?, content = ?, color = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    x !== undefined ? Number(x) : note.x,
    y !== undefined ? Number(y) : note.y,
    content !== undefined ? String(content) : note.content,
    safeColor,
    note.id
  );
  const updated = db.prepare('SELECT * FROM sticky_notes WHERE id = ?').get(note.id);
  res.json({
    note: {
      id: updated.id,
      projectId: updated.project_id,
      x: Number(updated.x),
      y: Number(updated.y),
      content: updated.content,
      color: updated.color,
      author: updated.author,
      updatedAt: updated.updated_at,
    },
  });
});

app.delete('/api/projects/:id/notes/:noteId', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  db.prepare('DELETE FROM sticky_notes WHERE id = ? AND project_id = ?').run(req.params.noteId, projectRow.id);
  res.json({ ok: true });
});

// --- Team Chat ---
app.get('/api/projects/:id/chat', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const messages = db
    .prepare('SELECT * FROM chat_messages WHERE project_id = ? ORDER BY created_at ASC')
    .all(projectRow.id)
    .map((m) => ({
      id: m.id,
      projectId: m.project_id,
      userId: m.user_id,
      userName: m.user_name,
      userAvatar: m.user_avatar || makeAvatar(m.user_name),
      message: m.message,
      createdAt: m.created_at,
    }));
  res.json({ messages });
});

app.post('/api/projects/:id/chat', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const { message } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: 'Message cannot be empty.' });
  }
  const id = newId();
  db.prepare(`
    INSERT INTO chat_messages (id, project_id, user_id, user_name, user_avatar, message)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, projectRow.id, req.user.id, req.user.name, req.user.avatar, String(message).trim());

  const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  res.status(201).json({
    message: {
      id: m.id,
      projectId: m.project_id,
      userId: m.user_id,
      userName: m.user_name,
      userAvatar: m.user_avatar,
      message: m.message,
      createdAt: m.created_at,
    },
  });
});

// --- Shared Project Document ---
app.get('/api/projects/:id/document', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  let doc = db.prepare('SELECT * FROM project_documents WHERE project_id = ?').get(projectRow.id);
  if (!doc) {
    db.prepare(`
      INSERT INTO project_documents (project_id, title, content, updated_by)
      VALUES (?, ?, ?, ?)
    `).run(projectRow.id, `${projectRow.title} — Spec`, `# ${projectRow.title}\n\nStart collaborating on your requirements document.`, req.user.name);
    doc = db.prepare('SELECT * FROM project_documents WHERE project_id = ?').get(projectRow.id);
  }
  res.json({
    document: {
      projectId: doc.project_id,
      title: doc.title,
      content: doc.content,
      updatedBy: doc.updated_by || 'Team',
      updatedAt: doc.updated_at,
    },
  });
});

app.put('/api/projects/:id/document', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const { title = `${projectRow.title} — Spec`, content = '' } = req.body || {};

  db.prepare(`
    INSERT INTO project_documents (project_id, title, content, updated_by, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(project_id) DO UPDATE SET
      title = excluded.title,
      content = excluded.content,
      updated_by = excluded.updated_by,
      updated_at = datetime('now')
  `).run(projectRow.id, String(title).trim(), String(content), req.user.name);

  logActivity(projectRow.id, req.user.name, 'Updated document', String(title).trim());
  const doc = db.prepare('SELECT * FROM project_documents WHERE project_id = ?').get(projectRow.id);
  res.json({
    document: {
      projectId: doc.project_id,
      title: doc.title,
      content: doc.content,
      updatedBy: doc.updated_by,
      updatedAt: doc.updated_at,
    },
  });
});

// --- Anonymous Feedback ---
app.get('/api/projects/:id/feedback', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const feedback = db
    .prepare('SELECT * FROM anonymous_feedback WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectRow.id)
    .map((f) => ({
      id: f.id,
      projectId: f.project_id,
      targetMemberName: f.target_member_name,
      category: f.category,
      rating: Number(f.rating),
      comment: f.comment,
      createdAt: f.created_at,
    }));
  res.json({ feedback });
});

app.post('/api/projects/:id/feedback', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const { targetMemberName = 'Team', category = 'Collaboration', rating, comment } = req.body || {};
  const numericRating = Number(rating);
  if (!comment || !String(comment).trim() || numericRating < 1 || numericRating > 5) {
    return res.status(400).json({ error: 'Please provide a rating (1–5) and feedback comment.' });
  }
  const id = newId();
  // Intentionally omits sender identity for genuine anonymity
  db.prepare(`
    INSERT INTO anonymous_feedback (id, project_id, target_member_name, category, rating, comment)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, projectRow.id, String(targetMemberName).trim(), String(category).trim(), Math.round(numericRating), String(comment).trim());

  const f = db.prepare('SELECT * FROM anonymous_feedback WHERE id = ?').get(id);
  res.status(201).json({
    feedback: {
      id: f.id,
      projectId: f.project_id,
      targetMemberName: f.target_member_name,
      category: f.category,
      rating: Number(f.rating),
      comment: f.comment,
      createdAt: f.created_at,
    },
  });
});

// --- AI Nudges ---
app.get('/api/projects/:id/nudges', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const nudges = db
    .prepare('SELECT * FROM ai_nudges WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectRow.id)
    .map((n) => ({
      id: n.id,
      projectId: n.project_id,
      targetMemberId: n.target_member_id,
      targetMemberName: n.target_member_name,
      nudgeType: n.nudge_type,
      message: n.message,
      status: n.status,
      createdAt: n.created_at,
    }));
  res.json({ nudges });
});

app.post('/api/projects/:id/nudges', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const { targetMemberId = null, targetMemberName = 'Team', nudgeType = 'reminder', message } = req.body || {};
  const validType = ['reminder', 'motivation', 'workload_balance'].includes(nudgeType) ? nudgeType : 'reminder';
  const finalMessage = message && String(message).trim() ? String(message).trim() : generateNudgeText(validType, targetMemberName, projectRow.title);

  const id = newId();
  db.prepare(`
    INSERT INTO ai_nudges (id, project_id, target_member_id, target_member_name, nudge_type, message, status)
    VALUES (?, ?, ?, ?, ?, ?, 'sent')
  `).run(id, projectRow.id, targetMemberId, String(targetMemberName), validType, finalMessage);

  logActivity(projectRow.id, req.user.name, 'Sent AI nudge', `${validType.replace('_', ' ')} → ${targetMemberName}`);

  const n = db.prepare('SELECT * FROM ai_nudges WHERE id = ?').get(id);
  res.status(201).json({
    nudge: {
      id: n.id,
      projectId: n.project_id,
      targetMemberId: n.target_member_id,
      targetMemberName: n.target_member_name,
      nudgeType: n.nudge_type,
      message: n.message,
      status: n.status,
      createdAt: n.created_at,
    },
  });
});

app.patch('/api/projects/:id/nudges/:nudgeId', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const status = req.body?.status === 'acknowledged' ? 'acknowledged' : 'sent';
  db.prepare('UPDATE ai_nudges SET status = ? WHERE id = ? AND project_id = ?').run(status, req.params.nudgeId, projectRow.id);
  res.json({ ok: true, status });
});

// --- Voice Notes ---
app.get('/api/projects/:id/voice-notes', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const notes = db
    .prepare('SELECT * FROM voice_notes WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectRow.id)
    .map((v) => ({
      id: v.id,
      projectId: v.project_id,
      authorName: v.author_name,
      title: v.title,
      transcript: v.transcript || '',
      durationSeconds: Number(v.duration_seconds || 0),
      audioData: v.audio_data,
      createdAt: v.created_at,
    }));
  res.json({ voiceNotes: notes });
});

app.post('/api/projects/:id/voice-notes', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const { title = 'Voice Update', transcript = '', durationSeconds = 0, audioData = null } = req.body || {};
  const id = newId();
  db.prepare(`
    INSERT INTO voice_notes (id, project_id, author_name, title, transcript, duration_seconds, audio_data)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, projectRow.id, req.user.name, String(title).trim(), String(transcript).trim(), Math.round(Number(durationSeconds) || 0), audioData);

  logActivity(projectRow.id, req.user.name, 'Added voice note', String(title).trim());
  const v = db.prepare('SELECT * FROM voice_notes WHERE id = ?').get(id);
  res.status(201).json({
    voiceNote: {
      id: v.id,
      projectId: v.project_id,
      authorName: v.author_name,
      title: v.title,
      transcript: v.transcript,
      durationSeconds: Number(v.duration_seconds),
      audioData: v.audio_data,
      createdAt: v.created_at,
    },
  });
});

app.delete('/api/projects/:id/voice-notes/:noteId', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  db.prepare('DELETE FROM voice_notes WHERE id = ? AND project_id = ?').run(req.params.noteId, projectRow.id);
  res.json({ ok: true });
});

// --- Activity Log ---
app.get('/api/projects/:id/activity', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const activity = db
    .prepare('SELECT * FROM project_activity WHERE project_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(projectRow.id)
    .map((a) => ({
      id: a.id,
      projectId: a.project_id,
      userName: a.user_name,
      action: a.action,
      details: a.details || '',
      createdAt: a.created_at,
    }));
  res.json({ activity });
});

// --- Computed AI Insights ---
app.get('/api/projects/:id/insights', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const project = loadFullProject(projectRow);
  res.json({ insights: computeInsights(project) });
});

// --- Report / Video Summary Snapshots ---
app.get('/api/projects/:id/reports/summaries', requireAuth, (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });
  const rows = db
    .prepare('SELECT * FROM report_snapshots WHERE project_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(projectRow.id)
    .map((r) => ({
      id: r.id,
      projectId: r.project_id,
      mode: r.mode,
      videoUrl: r.video_url,
      script: r.script,
      summary: safeJsonParse(r.summary_json, {}),
      createdAt: r.created_at,
    }));
  res.json({ summaries: rows });
});

app.post('/api/projects/:id/reports/summary', requireAuth, async (req, res) => {
  const projectRow = userCanAccessProject(req.user, req.params.id);
  if (!projectRow) return res.status(404).json({ error: 'Project not found' });

  const project = loadFullProject(projectRow);
  const insights = computeInsights(project);
  const feedbackList = db
    .prepare('SELECT * FROM anonymous_feedback WHERE project_id = ?')
    .all(projectRow.id);
  const { script, summary } = buildReportData(project, insights, feedbackList);

  let mode = 'interactive';
  let videoUrl = null;

  // Optional real Tavus integration if key is configured on the server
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
    } catch (err) {
      console.warn('Tavus unavailable, falling back to interactive summary:', err.message);
    }
  }

  const id = newId();
  db.prepare(`
    INSERT INTO report_snapshots (id, project_id, user_id, mode, video_url, script, summary_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, project.id, req.user.id, mode, videoUrl, script, JSON.stringify(summary));

  logActivity(project.id, req.user.name, 'Generated summary', `${mode === 'tavus' ? 'AI Video' : 'Interactive Summary'} snapshot created`);

  res.status(201).json({
    snapshot: {
      id,
      projectId: project.id,
      mode,
      videoUrl,
      script,
      summary,
      createdAt: new Date().toISOString(),
    },
  });
});

// --- Data-Aware AI Assistant ---
app.post('/api/assistant/chat', requireAuth, (req, res) => {
  const { message = '', projectId } = req.body || {};
  const q = String(message).toLowerCase().trim();

  if (!q) {
    return res.status(400).json({ error: 'Message is required' });
  }

  let project = null;
  let insights = null;
  if (projectId) {
    const row = userCanAccessProject(req.user, projectId);
    if (row) {
      project = loadFullProject(row);
      insights = computeInsights(project);
    }
  } else {
    // Load first accessible active project as default context
    const rows =
      req.user.role === 'professor'
        ? db.prepare("SELECT * FROM projects WHERE status = 'active' ORDER BY updated_at DESC LIMIT 1").all()
        : db
            .prepare(
              `SELECT DISTINCT p.* FROM projects p
               LEFT JOIN project_members pm ON pm.project_id = p.id
               WHERE (p.created_by = ? OR pm.user_id = ? OR LOWER(pm.email) = LOWER(?))
               AND p.status = 'active'
               ORDER BY p.updated_at DESC LIMIT 1`
            )
            .all(req.user.id, req.user.id, req.user.email);
    if (rows[0]) {
      project = loadFullProject(rows[0]);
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
    const breakdown = project.members
      .map((m) => `${m.name}: ${m.contributionPercentage}% (${m.tasksCompleted} done, ${m.hoursLogged}h)`)
      .join('; ');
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
      reply = `Priority focus for "${project.title}": ${high
        .slice(0, 3)
        .map((t) => `"${t.title}" (${t.status})`)
        .join(', ')}. Completing these will unlock the biggest jump in project progress.`;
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
    reply = `I'm connected directly to your SQLite database for "${project.title}" (${insights.progressPercentage}% complete, health score ${insights.healthScore}/100). Try asking about "progress", "team contributions", "overdue tasks", "next priority", or "who to nudge".`;
  }

  res.json({ reply, projectTitle: project?.title || null });
});

// Optional server-side ElevenLabs TTS proxy (keeps API keys off the client!)
app.post('/api/assistant/tts', requireAuth, async (req, res) => {
  const { text, voiceId = '21m00Tcm4TlvDq8ikWAM' } = req.body || {};
  if (!text) return res.status(400).json({ error: 'Text is required' });
  if (!process.env.ELEVENLABS_API_KEY) {
    return res.status(501).json({ error: 'ELEVENLABS_API_KEY not configured; use browser speech synthesis.' });
  }
  try {
    const resp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: {
        Accept: 'audio/mpeg',
        'Content-Type': 'application/json',
        'xi-api-key': process.env.ELEVENLABS_API_KEY,
      },
      body: JSON.stringify({
        text: String(text),
        model_id: 'eleven_monolingual_v1',
        voice_settings: { stability: 0.65, similarity_boost: 0.75 },
      }),
    });
    if (!resp.ok) {
      return res.status(resp.status).json({ error: 'ElevenLabs request failed' });
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve built frontend in production if dist/ exists
const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`CollabKill API + SQLite server running on http://localhost:${PORT}`);
});
