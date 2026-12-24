import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = process.env.COLLABKILL_DB_PATH || path.join(dataDir, 'collabkill.db');
export const db = new DatabaseSync(dbPath);

// Pragmas for durability, performance, and relational integrity
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
`);

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function makeAvatar(seed) {
  return `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(seed)}`;
}

export function newId() {
  return crypto.randomUUID();
}

export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'professor')) DEFAULT 'student',
      avatar TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      created_by TEXT NOT NULL,
      phases TEXT NOT NULL DEFAULT '["Planning","Design","Development","Testing","Deployment"]',
      current_phase TEXT NOT NULL DEFAULT 'Planning',
      deadline TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('active', 'completed', 'archived')) DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_members (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_id TEXT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Team Member',
      avatar TEXT,
      contribution_percentage REAL NOT NULL DEFAULT 0,
      tasks_completed INTEGER NOT NULL DEFAULT 0,
      hours_logged REAL NOT NULL DEFAULT 0,
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS project_tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      assigned_to TEXT,
      status TEXT NOT NULL CHECK(status IN ('todo', 'in-progress', 'completed')) DEFAULT 'todo',
      tags TEXT NOT NULL DEFAULT '[]',
      deadline TEXT NOT NULL,
      hours_logged REAL NOT NULL DEFAULT 0,
      priority TEXT NOT NULL CHECK(priority IN ('low', 'medium', 'high')) DEFAULT 'medium',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_activity (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sticky_notes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      x REAL NOT NULL DEFAULT 100,
      y REAL NOT NULL DEFAULT 100,
      content TEXT NOT NULL DEFAULT 'New Note',
      color TEXT NOT NULL DEFAULT 'yellow',
      author TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_id TEXT,
      user_name TEXT NOT NULL,
      user_avatar TEXT,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_documents (
      project_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Project Requirements Document',
      content TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS anonymous_feedback (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      target_member_name TEXT NOT NULL DEFAULT 'Team',
      category TEXT NOT NULL DEFAULT 'Collaboration',
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_nudges (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      target_member_id TEXT,
      target_member_name TEXT NOT NULL,
      nudge_type TEXT NOT NULL CHECK(nudge_type IN ('reminder', 'motivation', 'workload_balance')),
      message TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('sent', 'acknowledged')) DEFAULT 'sent',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS voice_notes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      title TEXT NOT NULL,
      transcript TEXT DEFAULT '',
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      audio_data TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS report_snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_id TEXT,
      mode TEXT NOT NULL DEFAULT 'interactive',
      video_url TEXT,
      script TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );
  `);
}

/**
 * Recalculates each project member's tasks_completed, hours_logged, and
 * contribution_percentage strictly from actual task records in SQLite.
 */
export function recalculateMemberStats(projectId) {
  const members = db
    .prepare('SELECT id FROM project_members WHERE project_id = ?')
    .all(projectId);

  if (members.length === 0) return;

  const tasks = db
    .prepare('SELECT assigned_to, status, hours_logged FROM project_tasks WHERE project_id = ?')
    .all(projectId);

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

  // Weighted score: hours logged + 4 pts per completed task + 1 pt per active task
  const scores = new Map();
  for (const m of members) {
    const s = statsMap.get(m.id);
    const score = s.hoursLogged + s.tasksCompleted * 4 + (s.totalAssigned - s.tasksCompleted) * 0.5;
    scores.set(m.id, score);
    totalScore += score;
  }

  const updateStmt = db.prepare(`
    UPDATE project_members
    SET tasks_completed = ?, hours_logged = ?, contribution_percentage = ?
    WHERE id = ?
  `);

  let assignedPctSum = 0;
  members.forEach((m, idx) => {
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
    updateStmt.run(s.tasksCompleted, Math.round(s.hoursLogged * 10) / 10, pct, m.id);
  });
}

export function logActivity(projectId, userName, action, details = '') {
  db.prepare(`
    INSERT INTO project_activity (id, project_id, user_name, action, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(newId(), projectId, userName, action, details);
}

function addDaysISO(daysOffset) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString();
}

export function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (count > 0) return;

  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, password_hash, role, avatar)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const demoPasswordHash = hashPassword('password123');

  const aliceId = newId();
  const bobId = newId();
  const charlieId = newId();
  const dianaId = newId();
  const profId = newId();

  insertUser.run(aliceId, 'Alice Johnson', 'alice@university.edu', demoPasswordHash, 'student', makeAvatar('alice@university.edu'));
  insertUser.run(bobId, 'Bob Smith', 'bob@university.edu', demoPasswordHash, 'student', makeAvatar('bob@university.edu'));
  insertUser.run(charlieId, 'Charlie Brown', 'charlie@university.edu', demoPasswordHash, 'student', makeAvatar('charlie@university.edu'));
  insertUser.run(dianaId, 'Diana Prince', 'diana@university.edu', demoPasswordHash, 'student', makeAvatar('diana@university.edu'));
  insertUser.run(profId, 'Prof. Elena Miller', 'prof.miller@university.edu', demoPasswordHash, 'professor', makeAvatar('prof.miller@university.edu'));

  const insertProject = db.prepare(`
    INSERT INTO projects (id, title, description, created_by, phases, current_phase, deadline, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMember = db.prepare(`
    INSERT INTO project_members (id, project_id, user_id, name, email, role, avatar)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTask = db.prepare(`
    INSERT INTO project_tasks (id, project_id, title, description, assigned_to, status, tags, deadline, hours_logged, priority)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertNote = db.prepare(`
    INSERT INTO sticky_notes (id, project_id, x, y, content, color, author)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertChat = db.prepare(`
    INSERT INTO chat_messages (id, project_id, user_id, user_name, user_avatar, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertDoc = db.prepare(`
    INSERT INTO project_documents (project_id, title, content, updated_by)
    VALUES (?, ?, ?, ?)
  `);

  const insertFeedback = db.prepare(`
    INSERT INTO anonymous_feedback (id, project_id, target_member_name, category, rating, comment)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertNudge = db.prepare(`
    INSERT INTO ai_nudges (id, project_id, target_member_id, target_member_name, nudge_type, message, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertVoiceNote = db.prepare(`
    INSERT INTO voice_notes (id, project_id, author_name, title, transcript, duration_seconds)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  // --- Project 1: E-commerce Mobile Application (Active) ---
  const p1 = newId();
  insertProject.run(
    p1,
    'E-commerce Mobile Application',
    'Full-stack shopping application built with React Native and Node.js featuring smart search, cart management, checkout, and order tracking.',
    aliceId,
    JSON.stringify(['Planning', 'Design', 'Development', 'Testing', 'Deployment']),
    'Development',
    addDaysISO(21),
    'active',
    addDaysISO(-32)
  );

  const p1m1 = newId();
  const p1m2 = newId();
  const p1m3 = newId();
  const p1m4 = newId();
  insertMember.run(p1m1, p1, aliceId, 'Alice Johnson', 'alice@university.edu', 'Frontend Lead', makeAvatar('alice@university.edu'));
  insertMember.run(p1m2, p1, bobId, 'Bob Smith', 'bob@university.edu', 'Backend Developer', makeAvatar('bob@university.edu'));
  insertMember.run(p1m3, p1, charlieId, 'Charlie Brown', 'charlie@university.edu', 'UI/UX Designer', makeAvatar('charlie@university.edu'));
  insertMember.run(p1m4, p1, dianaId, 'Diana Prince', 'diana@university.edu', 'QA Tester', makeAvatar('diana@university.edu'));

  insertTask.run(newId(), p1, 'Design authentication & onboarding flow', 'Create high-fidelity wireframes and prototype for sign-in, sign-up, and password recovery.', p1m3, 'completed', JSON.stringify(['UI', 'Design']), addDaysISO(-10), 10, 'high');
  insertTask.run(newId(), p1, 'Build responsive product catalog grid', 'Implement filtering, category chips, price sorting, and infinite scrolling cards.', p1m1, 'completed', JSON.stringify(['Frontend', 'UI']), addDaysISO(-5), 14, 'high');
  insertTask.run(newId(), p1, 'Shopping cart state & persistence', 'Manage cart items, quantities, promo codes, and local cache synchronization.', p1m1, 'completed', JSON.stringify(['Frontend', 'State']), addDaysISO(-2), 11, 'medium');
  insertTask.run(newId(), p1, 'Implement REST authentication API', 'JWT session endpoints, salted password hashing, and role guard middleware.', p1m2, 'completed', JSON.stringify(['Backend', 'Security']), addDaysISO(-4), 13, 'high');
  insertTask.run(newId(), p1, 'Payment gateway sandbox integration', 'Wire checkout flow with mock Stripe webhook handlers and order receipts.', p1m2, 'in-progress', JSON.stringify(['Backend', 'API']), addDaysISO(6), 9, 'high');
  insertTask.run(newId(), p1, 'Checkout UI polish & accessibility', 'Add form validation messages, keyboard navigation, and screen reader labels.', p1m1, 'in-progress', JSON.stringify(['Frontend', 'A11y']), addDaysISO(9), 6, 'medium');
  insertTask.run(newId(), p1, 'Design order tracking status cards', 'Create clean timeline visuals for processing, shipped, and delivered states.', p1m3, 'in-progress', JSON.stringify(['Design', 'UX']), addDaysISO(7), 7, 'medium');
  insertTask.run(newId(), p1, 'Write authentication E2E test suite', 'Cover login, signup, invalid credentials, and protected route redirects.', p1m4, 'todo', JSON.stringify(['Testing', 'QA']), addDaysISO(-1), 2, 'high');
  insertTask.run(newId(), p1, 'Run cross-device layout QA pass', 'Verify tablet and compact mobile breakpoints on checkout and catalog screens.', p1m4, 'todo', JSON.stringify(['Testing', 'Mobile']), addDaysISO(14), 1, 'low');

  recalculateMemberStats(p1);

  insertNote.run(newId(), p1, 60, 60, 'API Design Discussion: agree on error response format & pagination.', 'yellow', 'Alice Johnson');
  insertNote.run(newId(), p1, 310, 90, 'Database Schema Review: index orders(user_id, created_at).', 'blue', 'Bob Smith');
  insertNote.run(newId(), p1, 160, 250, 'UI Wireframe Feedback: simplify mobile checkout to 2 steps.', 'green', 'Charlie Brown');
  insertNote.run(newId(), p1, 450, 270, 'QA Checklist: add edge cases for expired discount codes.', 'pink', 'Diana Prince');

  insertChat.run(newId(), p1, aliceId, 'Alice Johnson', makeAvatar('alice@university.edu'), 'Hey team! The product catalog and cart persistence are merged. Ready for review!', addDaysISO(-2));
  insertChat.run(newId(), p1, bobId, 'Bob Smith', makeAvatar('bob@university.edu'), 'Awesome work! Auth API is live too. I am wrapping up payment webhooks this week.', addDaysISO(-1));
  insertChat.run(newId(), p1, charlieId, 'Charlie Brown', makeAvatar('charlie@university.edu'), 'Dropped new order-tracking notes on the whiteboard. Let me know what you think about the progress bar style.', addDaysISO(-1));
  insertChat.run(newId(), p1, dianaId, 'Diana Prince', makeAvatar('diana@university.edu'), 'Thanks everyone — I will start running the auth test cases tomorrow afternoon.', addDaysISO(0));

  insertDoc.run(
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
    'Alice Johnson'
  );

  insertFeedback.run(newId(), p1, 'Alice Johnson', 'Leadership', 5, 'Alice keeps the frontend architecture super clean and unblocks teammates quickly during sprint check-ins.');
  insertFeedback.run(newId(), p1, 'Bob Smith', 'Technical Skills', 4, 'Solid API implementation and clear endpoint documentation. Sharing ETA updates earlier would help QA plan ahead.');
  insertFeedback.run(newId(), p1, 'Charlie Brown', 'Creativity', 5, 'Very thoughtful UX improvements on the mobile checkout flow—cut out unnecessary taps.');
  insertFeedback.run(newId(), p1, 'Diana Prince', 'Initiative', 2, 'Needs to pick up testing tasks proactively before deadlines slip. Happy to pair on writing the E2E suite!');

  insertNudge.run(newId(), p1, p1m4, 'Diana Prince', 'reminder', 'Hi Diana! The authentication E2E test suite task is past its due date. Let your team know if you need pairing help or want to break it into smaller steps.', 'sent');
  insertNudge.run(newId(), p1, p1m1, 'Alice Johnson', 'workload_balance', 'Alice is currently carrying a high share of project hours (31h). Consider moving the accessibility QA review to another teammate to balance velocity.', 'sent');
  insertNudge.run(newId(), p1, p1m3, 'Charlie Brown', 'motivation', 'Great momentum on the design system and order-tracking cards! Your work is keeping the whole team moving smoothly through Development.', 'acknowledged');

  insertVoiceNote.run(newId(), p1, 'Alice Johnson', 'Sprint 4 Frontend Sync', 'Completed product catalog grid and cart persistence. Starting checkout accessibility pass today; let me know if any API fields change.', 95);
  insertVoiceNote.run(newId(), p1, 'Bob Smith', 'Payment Webhook Update', 'Auth API is fully stable. Payment sandbox integration handles success and decline callbacks; working on idempotency checks next.', 110);

  logActivity(p1, 'Alice Johnson', 'Completed task', 'Shopping cart state & persistence (11h logged)');
  logActivity(p1, 'Bob Smith', 'Completed task', 'Implement REST authentication API (13h logged)');
  logActivity(p1, 'Charlie Brown', 'Updated whiteboard', 'Added UI Wireframe Feedback note');
  logActivity(p1, 'Prof. Elena Miller', 'Reviewed phase', 'Approved transition to Development phase');

  // --- Project 2: Smart Campus Energy Dashboard (Active) ---
  const p2 = newId();
  insertProject.run(
    p2,
    'Smart Campus Energy Dashboard',
    'Real-time IoT visualization platform tracking solar generation, HVAC load, and building energy efficiency across five university halls.',
    bobId,
    JSON.stringify(['Discovery', 'Architecture', 'Development', 'Testing', 'Launch']),
    'Testing',
    addDaysISO(12),
    'active',
    addDaysISO(-45)
  );

  const p2m1 = newId();
  const p2m2 = newId();
  const p2m3 = newId();
  const p2m4 = newId();
  insertMember.run(p2m1, p2, aliceId, 'Alice Johnson', 'alice@university.edu', 'Data Visualization', makeAvatar('alice@university.edu'));
  insertMember.run(p2m2, p2, bobId, 'Bob Smith', 'bob@university.edu', 'Project Lead', makeAvatar('bob@university.edu'));
  insertMember.run(p2m3, p2, charlieId, 'Charlie Brown', 'charlie@university.edu', 'UX Researcher', makeAvatar('charlie@university.edu'));
  insertMember.run(p2m4, p2, dianaId, 'Diana Prince', 'diana@university.edu', 'QA & Analytics', makeAvatar('diana@university.edu'));

  insertTask.run(newId(), p2, 'Ingest simulated smart-meter feeds', 'Build ingestion endpoint storing 15-minute kWh intervals by building.', p2m2, 'completed', JSON.stringify(['Backend', 'IoT']), addDaysISO(-20), 14, 'high');
  insertTask.run(newId(), p2, 'Build building comparison bar charts', 'Interactive Recharts dashboard showing peak vs off-peak usage.', p2m1, 'completed', JSON.stringify(['Frontend', 'Charts']), addDaysISO(-12), 12, 'high');
  insertTask.run(newId(), p2, 'Conduct facility manager interviews', 'Gather KPI requirements and alert thresholds from campus operations.', p2m3, 'completed', JSON.stringify(['Research', 'UX']), addDaysISO(-15), 11, 'medium');
  insertTask.run(newId(), p2, 'Verify anomaly detection alerts', 'Test threshold triggers for sudden overnight HVAC power spikes.', p2m4, 'completed', JSON.stringify(['QA', 'Analytics']), addDaysISO(-4), 10, 'high');
  insertTask.run(newId(), p2, 'Optimize CSV export for large date ranges', 'Ensure 1-year export completes under 2 seconds without freezing UI.', p2m2, 'in-progress', JSON.stringify(['Performance']), addDaysISO(4), 6, 'medium');
  insertTask.run(newId(), p2, 'Final usability walkthrough', 'Test dashboard readability with 5 student volunteers before demo day.', p2m3, 'todo', JSON.stringify(['UX', 'Testing']), addDaysISO(8), 2, 'low');

  recalculateMemberStats(p2);

  insertNote.run(newId(), p2, 80, 70, 'Alert threshold: flag spikes > 25% above 7-day rolling average.', 'green', 'Bob Smith');
  insertNote.run(newId(), p2, 340, 120, 'Add dark-mode display layout for campus lobby TV screen.', 'blue', 'Alice Johnson');

  insertChat.run(newId(), p2, bobId, 'Bob Smith', makeAvatar('bob@university.edu'), 'Anomaly alerts passed all test scenarios! Just CSV export left on my end.', addDaysISO(-1));
  insertChat.run(newId(), p2, dianaId, 'Diana Prince', makeAvatar('diana@university.edu'), 'Great news! I also logged the final KPI verification metrics.', addDaysISO(0));

  insertDoc.run(
    p2,
    'Smart Campus Energy Dashboard — Technical Spec',
    `# Objective
Provide live visibility into campus energy use and highlight waste reduction opportunities.

## Key Metrics
- Solar generation vs grid draw (kWh)
- Building efficiency ranking
- Overnight HVAC anomaly alerts`,
    'Bob Smith'
  );

  insertFeedback.run(newId(), p2, 'Diana Prince', 'Reliability', 5, 'Diana caught two subtle threshold bugs in the anomaly alerts before testing wrapped up!');
  insertFeedback.run(newId(), p2, 'Bob Smith', 'Organization', 5, 'Super well-paced project. Everyone had clear weekly targets and balanced hours.');

  logActivity(p2, 'Diana Prince', 'Completed task', 'Verify anomaly detection alerts (10h logged)');
  logActivity(p2, 'Alice Johnson', 'Completed task', 'Build building comparison bar charts (12h logged)');

  // --- Project 3: AI Study Planner Web App (Completed) ---
  const p3 = newId();
  insertProject.run(
    p3,
    'AI Study Planner Web App',
    'Completed capstone web application that schedules spaced-repetition study blocks around exam calendars and tracks weekly mastery.',
    aliceId,
    JSON.stringify(['Planning', 'Design', 'Development', 'Testing', 'Deployment']),
    'Deployment',
    addDaysISO(-7),
    'completed',
    addDaysISO(-60)
  );

  const p3m1 = newId();
  const p3m2 = newId();
  const p3m3 = newId();
  const p3m4 = newId();
  insertMember.run(p3m1, p3, aliceId, 'Alice Johnson', 'alice@university.edu', 'Full-Stack Dev', makeAvatar('alice@university.edu'));
  insertMember.run(p3m2, p3, bobId, 'Bob Smith', 'bob@university.edu', 'Algorithm Lead', makeAvatar('bob@university.edu'));
  insertMember.run(p3m3, p3, charlieId, 'Charlie Brown', 'charlie@university.edu', 'Designer', makeAvatar('charlie@university.edu'));
  insertMember.run(p3m4, p3, dianaId, 'Diana Prince', 'diana@university.edu', 'Documentation & QA', makeAvatar('diana@university.edu'));

  insertTask.run(newId(), p3, 'Design calendar & focus timer UI', 'Responsive weekly planner layout with Pomodoro integration.', p3m3, 'completed', JSON.stringify(['Design', 'UI']), addDaysISO(-40), 12, 'medium');
  insertTask.run(newId(), p3, 'Implement spaced-repetition scheduler', 'Calculate optimal review intervals based on confidence ratings.', p3m2, 'completed', JSON.stringify(['Algorithm']), addDaysISO(-30), 15, 'high');
  insertTask.run(newId(), p3, 'Build task completion analytics view', 'Track streaks, completed study hours, and upcoming exam readiness.', p3m1, 'completed', JSON.stringify(['Frontend', 'Charts']), addDaysISO(-20), 13, 'medium');
  insertTask.run(newId(), p3, 'Author deployment guide & QA report', 'Full manual, test matrix, and final submission video script.', p3m4, 'completed', JSON.stringify(['Docs', 'QA']), addDaysISO(-10), 11, 'medium');

  recalculateMemberStats(p3);

  insertDoc.run(
    p3,
    'AI Study Planner — Post-Mortem & Wrap-up',
    `# Project Wrap-Up
All core features shipped on time with balanced contributions across all four team members.

## Final Grade Reflection
- Consistent weekly velocity
- Zero missed deadlines
- High peer feedback scores across all categories`,
    'Prof. Elena Miller'
  );

  insertFeedback.run(newId(), p3, 'Team', 'Collaboration', 5, 'Best group project experience all semester—everyone owned their milestone and supported each other.');

  logActivity(p3, 'Diana Prince', 'Completed task', 'Author deployment guide & QA report');
  logActivity(p3, 'Prof. Elena Miller', 'Marked completed', 'Capstone project submitted and graded');
}

initSchema();
seedIfEmpty();
