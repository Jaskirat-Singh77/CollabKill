import 'dotenv/config';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import pg from 'pg';

const { Pool } = pg;

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error(
    '\n[CollabKill] Missing DATABASE_URL environment variable.\n' +
      'Create a .env file in the project root (copy .env.example) and set your PostgreSQL connection string:\n' +
      '  DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE\n'
  );
  process.exit(1);
}

const isLocalHost =
  databaseUrl.includes('localhost') ||
  databaseUrl.includes('127.0.0.1') ||
  process.env.PGSSL === 'false';

export const pool = new Pool({
  connectionString: databaseUrl,
  ssl: isLocalHost ? false : { rejectUnauthorized: false },
});

export async function query(text, params = []) {
  return pool.query(text, params);
}

// OWASP-recommended Argon2id parameters (64 MiB memory, 3 iterations, 1 lane)
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
};

export async function hashPassword(password) {
  return argon2.hash(String(password), ARGON2_OPTIONS);
}

/**
 * Verifies a password against an Argon2id hash.
 * Transparently supports verifying legacy scrypt (`salt:hex`) hashes and flags
 * them with `needsRehash: true` so the login handler upgrades them to Argon2id.
 */
export async function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }

  // Modern Argon2id hash
  if (storedHash.startsWith('$argon2id$')) {
    try {
      const valid = await argon2.verify(storedHash, String(password));
      const needsRehash = valid ? argon2.needsRehash(storedHash, ARGON2_OPTIONS) : false;
      return { valid, needsRehash };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Legacy scrypt (`salt:hex`) migration path
  if (storedHash.includes(':')) {
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return { valid: false, needsRehash: false };
    try {
      const derived = crypto.scryptSync(String(password), salt, 64);
      const keyBuf = Buffer.from(keyHex, 'hex');
      if (derived.length !== keyBuf.length) return { valid: false, needsRehash: false };
      const valid = crypto.timingSafeEqual(derived, keyBuf);
      return { valid, needsRehash: valid };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  return { valid: false, needsRehash: false };
}

/**
 * Store only a SHA-256 digest of session tokens in PostgreSQL so a database
 * leak never exposes active bearer/cookie session secrets.
 */
export function hashSessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function isValidUuid(value) {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function makeAvatar(seed) {
  return `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(seed)}`;
}

export function newId() {
  return crypto.randomUUID();
}

export async function initSchema() {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'professor')) DEFAULT 'student',
      avatar TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      phases JSONB NOT NULL DEFAULT '["Planning","Design","Development","Testing","Deployment"]'::jsonb,
      current_phase TEXT NOT NULL DEFAULT 'Planning',
      deadline TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('active', 'completed', 'archived')) DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_members (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Team Member',
      avatar TEXT,
      contribution_percentage DOUBLE PRECISION NOT NULL DEFAULT 0,
      tasks_completed INTEGER NOT NULL DEFAULT 0,
      hours_logged DOUBLE PRECISION NOT NULL DEFAULT 0,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      assigned_to TEXT,
      status TEXT NOT NULL CHECK(status IN ('todo', 'in-progress', 'completed')) DEFAULT 'todo',
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      deadline TIMESTAMPTZ NOT NULL,
      hours_logged DOUBLE PRECISION NOT NULL DEFAULT 0,
      priority TEXT NOT NULL CHECK(priority IN ('low', 'medium', 'high')) DEFAULT 'medium',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_activity (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sticky_notes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      x DOUBLE PRECISION NOT NULL DEFAULT 100,
      y DOUBLE PRECISION NOT NULL DEFAULT 100,
      content TEXT NOT NULL DEFAULT 'New Note',
      color TEXT NOT NULL DEFAULT 'yellow',
      author TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT,
      user_name TEXT NOT NULL,
      user_avatar TEXT,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_documents (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Project Requirements Document',
      content TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS anonymous_feedback (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      target_member_name TEXT NOT NULL DEFAULT 'Team',
      category TEXT NOT NULL DEFAULT 'Collaboration',
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ai_nudges (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      target_member_id TEXT,
      target_member_name TEXT NOT NULL,
      nudge_type TEXT NOT NULL CHECK(nudge_type IN ('reminder', 'motivation', 'workload_balance')),
      message TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('sent', 'acknowledged')) DEFAULT 'sent',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS voice_notes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL,
      title TEXT NOT NULL,
      transcript TEXT DEFAULT '',
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      audio_data TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS report_snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT,
      mode TEXT NOT NULL DEFAULT 'interactive',
      video_url TEXT,
      script TEXT NOT NULL,
      summary_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

/**
 * Recalculates each project member's tasks_completed, hours_logged, and
 * contribution_percentage strictly from actual task records in PostgreSQL.
 */
export async function recalculateMemberStats(projectId) {
  const { rows: members } = await query(
    'SELECT id FROM project_members WHERE project_id = $1 ORDER BY joined_at ASC',
    [projectId]
  );

  if (members.length === 0) return;

  const { rows: tasks } = await query(
    'SELECT assigned_to, status, hours_logged FROM project_tasks WHERE project_id = $1',
    [projectId]
  );

  const statsMap = new Map();
  for (const m of members) {
    statsMap.set(m.id, { tasksCompleted: 0, hoursLogged: 0, totalAssigned: 0 });
  }

  let totalScore = 0;
  for (const t of tasks) {
    if (!t.assigned_to || !statsMap.has(t.assigned_to)) continue;
    const s = statsMap.get(t.assigned_to);
    s.totalAssigned += 1;
    const hrs = Number(t.hours_logged || 0);
    s.hoursLogged += hrs;
    if (t.status === 'completed') {
      s.tasksCompleted += 1;
    }
  }

  const scores = new Map();
  for (const m of members) {
    const s = statsMap.get(m.id);
    const score = s.hoursLogged + s.tasksCompleted * 4 + (s.totalAssigned - s.tasksCompleted) * 0.5;
    scores.set(m.id, score);
    totalScore += score;
  }

  let assignedPctSum = 0;
  for (let idx = 0; idx < members.length; idx++) {
    const m = members[idx];
    const s = statsMap.get(m.id);
    let pct = 0;
    if (totalScore > 0) {
      if (idx === members.length - 1) {
        pct = Math.max(0, Math.round(100 - assignedPctSum));
      } else {
        pct = Math.round((scores.get(m.id) / totalScore) * 100);
        assignedPctSum += pct;
      }
    }
    await query(
      `UPDATE project_members
       SET tasks_completed = $1, hours_logged = $2, contribution_percentage = $3
       WHERE id = $4`,
      [s.tasksCompleted, Math.round(s.hoursLogged * 10) / 10, pct, m.id]
    );
  }
}

export async function logActivity(projectId, userName, action, details = '') {
  await query(
    `INSERT INTO project_activity (id, project_id, user_name, action, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [newId(), projectId, userName, action, details]
  );
}

function addDaysISO(daysOffset) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString();
}

export async function seedIfEmpty() {
  const { rows } = await query('SELECT COUNT(*)::int AS c FROM users');
  if (rows[0].c > 0) return;

  const demoPasswordHash = await hashPassword('password123');

  const aliceId = newId();
  const bobId = newId();
  const charlieId = newId();
  const dianaId = newId();
  const profId = newId();

  const users = [
    [aliceId, 'Alice Johnson', 'alice@university.edu', demoPasswordHash, 'student', makeAvatar('alice@university.edu')],
    [bobId, 'Bob Smith', 'bob@university.edu', demoPasswordHash, 'student', makeAvatar('bob@university.edu')],
    [charlieId, 'Charlie Brown', 'charlie@university.edu', demoPasswordHash, 'student', makeAvatar('charlie@university.edu')],
    [dianaId, 'Diana Prince', 'diana@university.edu', demoPasswordHash, 'student', makeAvatar('diana@university.edu')],
    [profId, 'Prof. Elena Miller', 'prof.miller@university.edu', demoPasswordHash, 'professor', makeAvatar('prof.miller@university.edu')],
  ];

  for (const u of users) {
    await query(
      `INSERT INTO users (id, name, email, password_hash, role, avatar)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      u
    );
  }

  // --- Project 1: E-commerce Mobile Application (Active) ---
  const p1 = newId();
  await query(
    `INSERT INTO projects (id, title, description, created_by, phases, current_phase, deadline, status, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
    [
      p1,
      'E-commerce Mobile Application',
      'Full-stack shopping application built with React Native and Node.js featuring smart search, cart management, checkout, and order tracking.',
      aliceId,
      JSON.stringify(['Planning', 'Design', 'Development', 'Testing', 'Deployment']),
      'Development',
      addDaysISO(21),
      'active',
      addDaysISO(-32),
    ]
  );

  const p1m1 = newId();
  const p1m2 = newId();
  const p1m3 = newId();
  const p1m4 = newId();
  for (const m of [
    [p1m1, p1, aliceId, 'Alice Johnson', 'alice@university.edu', 'Frontend Lead', makeAvatar('alice@university.edu')],
    [p1m2, p1, bobId, 'Bob Smith', 'bob@university.edu', 'Backend Developer', makeAvatar('bob@university.edu')],
    [p1m3, p1, charlieId, 'Charlie Brown', 'charlie@university.edu', 'UI/UX Designer', makeAvatar('charlie@university.edu')],
    [p1m4, p1, dianaId, 'Diana Prince', 'diana@university.edu', 'QA Tester', makeAvatar('diana@university.edu')],
  ]) {
    await query(
      `INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      m
    );
  }

  for (const t of [
    [newId(), p1, 'Design authentication & onboarding flow', 'Create high-fidelity wireframes and prototype for sign-in, sign-up, and password recovery.', p1m3, 'completed', JSON.stringify(['UI', 'Design']), addDaysISO(-10), 10, 'high'],
    [newId(), p1, 'Build responsive product catalog grid', 'Implement filtering, category chips, price sorting, and infinite scrolling cards.', p1m1, 'completed', JSON.stringify(['Frontend', 'UI']), addDaysISO(-5), 14, 'high'],
    [newId(), p1, 'Shopping cart state & persistence', 'Manage cart items, quantities, promo codes, and local cache synchronization.', p1m1, 'completed', JSON.stringify(['Frontend', 'State']), addDaysISO(-2), 11, 'medium'],
    [newId(), p1, 'Implement REST authentication API', 'Session endpoints, salted password hashing, and role guard middleware.', p1m2, 'completed', JSON.stringify(['Backend', 'Security']), addDaysISO(-4), 13, 'high'],
    [newId(), p1, 'Payment gateway sandbox integration', 'Wire checkout flow with mock Stripe webhook handlers and order receipts.', p1m2, 'in-progress', JSON.stringify(['Backend', 'API']), addDaysISO(6), 9, 'high'],
    [newId(), p1, 'Checkout UI polish & accessibility', 'Add form validation messages, keyboard navigation, and screen reader labels.', p1m1, 'in-progress', JSON.stringify(['Frontend', 'A11y']), addDaysISO(9), 6, 'medium'],
    [newId(), p1, 'Design order tracking status cards', 'Create clean timeline visuals for processing, shipped, and delivered states.', p1m3, 'in-progress', JSON.stringify(['Design', 'UX']), addDaysISO(7), 7, 'medium'],
    [newId(), p1, 'Write authentication E2E test suite', 'Cover login, signup, invalid credentials, and protected route redirects.', p1m4, 'todo', JSON.stringify(['Testing', 'QA']), addDaysISO(-1), 2, 'high'],
    [newId(), p1, 'Run cross-device layout QA pass', 'Verify tablet and compact mobile breakpoints on checkout and catalog screens.', p1m4, 'todo', JSON.stringify(['Testing', 'Mobile']), addDaysISO(14), 1, 'low'],
  ]) {
    await query(
      `INSERT INTO project_tasks (id, project_id, title, description, assigned_to, status, tags, deadline, hours_logged, priority)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
      t
    );
  }
  await recalculateMemberStats(p1);

  for (const n of [
    [newId(), p1, 60, 60, 'API Design Discussion: agree on error response format & pagination.', 'yellow', 'Alice Johnson'],
    [newId(), p1, 310, 90, 'Database Schema Review: index orders(user_id, created_at).', 'blue', 'Bob Smith'],
    [newId(), p1, 160, 250, 'UI Wireframe Feedback: simplify mobile checkout to 2 steps.', 'green', 'Charlie Brown'],
    [newId(), p1, 450, 270, 'QA Checklist: add edge cases for expired discount codes.', 'pink', 'Diana Prince'],
  ]) {
    await query(
      `INSERT INTO sticky_notes (id, project_id, x, y, content, color, author)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      n
    );
  }

  for (const c of [
    [newId(), p1, aliceId, 'Alice Johnson', makeAvatar('alice@university.edu'), 'Hey team! The product catalog and cart persistence are merged. Ready for review!', addDaysISO(-2)],
    [newId(), p1, bobId, 'Bob Smith', makeAvatar('bob@university.edu'), 'Awesome work! Auth API is live too. I am wrapping up payment webhooks this week.', addDaysISO(-1)],
    [newId(), p1, charlieId, 'Charlie Brown', makeAvatar('charlie@university.edu'), 'Dropped new order-tracking notes on the whiteboard. Let me know what you think about the progress bar style.', addDaysISO(-1)],
    [newId(), p1, dianaId, 'Diana Prince', makeAvatar('diana@university.edu'), 'Thanks everyone — I will start running the auth test cases tomorrow afternoon.', addDaysISO(0)],
  ]) {
    await query(
      `INSERT INTO chat_messages (id, project_id, user_id, user_name, user_avatar, message, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      c
    );
  }

  await query(
    `INSERT INTO project_documents (project_id, title, content, updated_by)
     VALUES ($1, $2, $3, $4)`,
    [
      p1,
      'E-commerce Mobile App — Requirements Specification',
      `# Project Overview
We are building a full-stack mobile shopping application with React Native and Node.js.

## Core Modules
- User authentication & role-based access
- Product catalog with search, filters, and sorting
- Persistent shopping cart & promo code engine
- Sandbox payment checkout & receipt generation
- Order status tracking timeline
- Admin dashboard for inventory and orders

## Milestone Targets
- **Design Complete:** Wireframes approved by team & professor
- **Beta Build:** End-to-end cart + checkout flow working locally
- **Final Demo:** Full test coverage and video summary generated`,
      'Alice Johnson',
    ]
  );

  for (const f of [
    [newId(), p1, 'Alice Johnson', 'Leadership', 5, 'Alice keeps the frontend architecture super clean and unblocks teammates quickly during sprint check-ins.'],
    [newId(), p1, 'Bob Smith', 'Technical Skills', 4, 'Solid API implementation and clear endpoint documentation. Sharing ETA updates earlier would help QA plan ahead.'],
    [newId(), p1, 'Charlie Brown', 'Creativity', 5, 'Very thoughtful UX improvements on the mobile checkout flow—cut out unnecessary taps.'],
    [newId(), p1, 'Diana Prince', 'Initiative', 2, 'Needs to pick up testing tasks proactively before deadlines slip. Happy to pair on writing the E2E suite!'],
  ]) {
    await query(
      `INSERT INTO anonymous_feedback (id, project_id, target_member_name, category, rating, comment)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      f
    );
  }

  for (const n of [
    [newId(), p1, p1m4, 'Diana Prince', 'reminder', 'Hi Diana! The authentication E2E test suite task is past its due date. Let your team know if you need pairing help or want to break it into smaller steps.', 'sent'],
    [newId(), p1, p1m1, 'Alice Johnson', 'workload_balance', 'Alice is currently carrying a high share of project hours (31h). Consider moving the accessibility QA review to another teammate to balance velocity.', 'sent'],
    [newId(), p1, p1m3, 'Charlie Brown', 'motivation', 'Great momentum on the design system and order-tracking cards! Your work is keeping the whole team moving smoothly through Development.', 'acknowledged'],
  ]) {
    await query(
      `INSERT INTO ai_nudges (id, project_id, target_member_id, target_member_name, nudge_type, message, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      n
    );
  }

  for (const v of [
    [newId(), p1, 'Alice Johnson', 'Sprint 4 Frontend Sync', 'Completed product catalog grid and cart persistence. Starting checkout accessibility pass today; let me know if any API fields change.', 95],
    [newId(), p1, 'Bob Smith', 'Payment Webhook Update', 'Auth API is fully stable. Payment sandbox integration handles success and decline callbacks; working on idempotency checks next.', 110],
  ]) {
    await query(
      `INSERT INTO voice_notes (id, project_id, author_name, title, transcript, duration_seconds)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      v
    );
  }

  await logActivity(p1, 'Alice Johnson', 'Completed task', 'Shopping cart state & persistence (11h logged)');
  await logActivity(p1, 'Bob Smith', 'Completed task', 'Implement REST authentication API (13h logged)');
  await logActivity(p1, 'Charlie Brown', 'Updated whiteboard', 'Added UI Wireframe Feedback note');
  await logActivity(p1, 'Prof. Elena Miller', 'Reviewed phase', 'Approved transition to Development phase');

  // --- Project 2: Smart Campus Energy Dashboard (Active) ---
  const p2 = newId();
  await query(
    `INSERT INTO projects (id, title, description, created_by, phases, current_phase, deadline, status, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
    [
      p2,
      'Smart Campus Energy Dashboard',
      'Real-time IoT visualization platform tracking solar generation, HVAC load, and building energy efficiency across five university halls.',
      bobId,
      JSON.stringify(['Discovery', 'Architecture', 'Development', 'Testing', 'Launch']),
      'Testing',
      addDaysISO(12),
      'active',
      addDaysISO(-45),
    ]
  );

  const p2m1 = newId();
  const p2m2 = newId();
  const p2m3 = newId();
  const p2m4 = newId();
  for (const m of [
    [p2m1, p2, aliceId, 'Alice Johnson', 'alice@university.edu', 'Data Visualization', makeAvatar('alice@university.edu')],
    [p2m2, p2, bobId, 'Bob Smith', 'bob@university.edu', 'Project Lead', makeAvatar('bob@university.edu')],
    [p2m3, p2, charlieId, 'Charlie Brown', 'charlie@university.edu', 'UX Researcher', makeAvatar('charlie@university.edu')],
    [p2m4, p2, dianaId, 'Diana Prince', 'diana@university.edu', 'QA & Analytics', makeAvatar('diana@university.edu')],
  ]) {
    await query(
      `INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      m
    );
  }

  for (const t of [
    [newId(), p2, 'Ingest simulated smart-meter feeds', 'Build ingestion endpoint storing 15-minute kWh intervals by building.', p2m2, 'completed', JSON.stringify(['Backend', 'IoT']), addDaysISO(-20), 14, 'high'],
    [newId(), p2, 'Build building comparison bar charts', 'Interactive Recharts dashboard showing peak vs off-peak usage.', p2m1, 'completed', JSON.stringify(['Frontend', 'Charts']), addDaysISO(-12), 12, 'high'],
    [newId(), p2, 'Conduct facility manager interviews', 'Gather KPI requirements and alert thresholds from campus operations.', p2m3, 'completed', JSON.stringify(['Research', 'UX']), addDaysISO(-15), 11, 'medium'],
    [newId(), p2, 'Verify anomaly detection alerts', 'Test threshold triggers for sudden overnight HVAC power spikes.', p2m4, 'completed', JSON.stringify(['QA', 'Analytics']), addDaysISO(-4), 10, 'high'],
    [newId(), p2, 'Optimize CSV export for large date ranges', 'Ensure 1-year export completes under 2 seconds without freezing UI.', p2m2, 'in-progress', JSON.stringify(['Performance']), addDaysISO(4), 6, 'medium'],
    [newId(), p2, 'Final usability walkthrough', 'Test dashboard readability with 5 student volunteers before demo day.', p2m3, 'todo', JSON.stringify(['UX', 'Testing']), addDaysISO(8), 2, 'low'],
  ]) {
    await query(
      `INSERT INTO project_tasks (id, project_id, title, description, assigned_to, status, tags, deadline, hours_logged, priority)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
      t
    );
  }
  await recalculateMemberStats(p2);

  await query(
    `INSERT INTO sticky_notes (id, project_id, x, y, content, color, author) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [newId(), p2, 80, 70, 'Alert threshold: flag spikes > 25% above 7-day rolling average.', 'green', 'Bob Smith']
  );
  await query(
    `INSERT INTO sticky_notes (id, project_id, x, y, content, color, author) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [newId(), p2, 340, 120, 'Add dark-mode display layout for campus lobby TV screen.', 'blue', 'Alice Johnson']
  );
  await query(
    `INSERT INTO chat_messages (id, project_id, user_id, user_name, user_avatar, message, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [newId(), p2, bobId, 'Bob Smith', makeAvatar('bob@university.edu'), 'Anomaly alerts passed all test scenarios! Just CSV export left on my end.', addDaysISO(-1)]
  );
  await query(
    `INSERT INTO project_documents (project_id, title, content, updated_by) VALUES ($1, $2, $3, $4)`,
    [p2, 'Smart Campus Energy Dashboard — Technical Spec', '# Objective\nProvide live visibility into campus energy use and highlight waste reduction opportunities.\n\n## Key Metrics\n- Solar generation vs grid draw (kWh)\n- Building efficiency ranking\n- Overnight HVAC anomaly alerts', 'Bob Smith']
  );
  await query(
    `INSERT INTO anonymous_feedback (id, project_id, target_member_name, category, rating, comment) VALUES ($1, $2, $3, $4, $5, $6)`,
    [newId(), p2, 'Diana Prince', 'Reliability', 5, 'Diana caught two subtle threshold bugs in the anomaly alerts before testing wrapped up!']
  );
  await logActivity(p2, 'Diana Prince', 'Completed task', 'Verify anomaly detection alerts (10h logged)');

  // --- Project 3: AI Study Planner Web App (Completed) ---
  const p3 = newId();
  await query(
    `INSERT INTO projects (id, title, description, created_by, phases, current_phase, deadline, status, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
    [
      p3,
      'AI Study Planner Web App',
      'Completed capstone web application that schedules spaced-repetition study blocks around exam calendars and tracks weekly mastery.',
      aliceId,
      JSON.stringify(['Planning', 'Design', 'Development', 'Testing', 'Deployment']),
      'Deployment',
      addDaysISO(-7),
      'completed',
      addDaysISO(-60),
    ]
  );

  const p3m1 = newId();
  const p3m2 = newId();
  const p3m3 = newId();
  const p3m4 = newId();
  for (const m of [
    [p3m1, p3, aliceId, 'Alice Johnson', 'alice@university.edu', 'Full-Stack Dev', makeAvatar('alice@university.edu')],
    [p3m2, p3, bobId, 'Bob Smith', 'bob@university.edu', 'Algorithm Lead', makeAvatar('bob@university.edu')],
    [p3m3, p3, charlieId, 'Charlie Brown', 'charlie@university.edu', 'Designer', makeAvatar('charlie@university.edu')],
    [p3m4, p3, dianaId, 'Diana Prince', 'diana@university.edu', 'Documentation & QA', makeAvatar('diana@university.edu')],
  ]) {
    await query(
      `INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      m
    );
  }

  for (const t of [
    [newId(), p3, 'Design calendar & focus timer UI', 'Responsive weekly planner layout with Pomodoro integration.', p3m3, 'completed', JSON.stringify(['Design', 'UI']), addDaysISO(-40), 12, 'medium'],
    [newId(), p3, 'Implement spaced-repetition scheduler', 'Calculate optimal review intervals based on confidence ratings.', p3m2, 'completed', JSON.stringify(['Algorithm']), addDaysISO(-30), 15, 'high'],
    [newId(), p3, 'Build task completion analytics view', 'Track streaks, completed study hours, and upcoming exam readiness.', p3m1, 'completed', JSON.stringify(['Frontend', 'Charts']), addDaysISO(-20), 13, 'medium'],
    [newId(), p3, 'Author deployment guide & QA report', 'Full manual, test matrix, and final submission video script.', p3m4, 'completed', JSON.stringify(['Docs', 'QA']), addDaysISO(-10), 11, 'medium'],
  ]) {
    await query(
      `INSERT INTO project_tasks (id, project_id, title, description, assigned_to, status, tags, deadline, hours_logged, priority)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
      t
    );
  }
  await recalculateMemberStats(p3);

  await query(
    `INSERT INTO project_documents (project_id, title, content, updated_by) VALUES ($1, $2, $3, $4)`,
    [p3, 'AI Study Planner — Post-Mortem & Wrap-up', '# Project Wrap-Up\nAll core features shipped on time with balanced contributions across all four team members.', 'Prof. Elena Miller']
  );
  await query(
    `INSERT INTO anonymous_feedback (id, project_id, target_member_name, category, rating, comment) VALUES ($1, $2, $3, $4, $5, $6)`,
    [newId(), p3, 'Team', 'Collaboration', 5, 'Best group project experience all semester—everyone owned their milestone and supported each other.']
  );
  await logActivity(p3, 'Prof. Elena Miller', 'Marked completed', 'Capstone project submitted and graded');
}

export async function initDatabase() {
  await initSchema();
  // Idempotent migration: track voice note author user_id for RBAC delete checks
  await query('ALTER TABLE voice_notes ADD COLUMN IF NOT EXISTS user_id TEXT');
  // Purge expired sessions on startup
  await query('DELETE FROM sessions WHERE expires_at < NOW()');
  await seedIfEmpty();
}
