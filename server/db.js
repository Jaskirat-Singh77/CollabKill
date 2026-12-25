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
 * Transparently verifies legacy scrypt (`salt:hex`) hashes and flags them
 * with `needsRehash: true` so the login handler upgrades them to Argon2id.
 */
export async function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }

  if (storedHash.startsWith('$argon2id$')) {
    try {
      const valid = await argon2.verify(storedHash, String(password));
      const needsRehash = valid ? argon2.needsRehash(storedHash, ARGON2_OPTIONS) : false;
      return { valid, needsRehash };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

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
 * leak never exposes active session cookies.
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
      user_id TEXT,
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

export async function initDatabase() {
  await initSchema();
  await query('ALTER TABLE voice_notes ADD COLUMN IF NOT EXISTS user_id TEXT');
  await query('DELETE FROM sessions WHERE expires_at < NOW()');
}
