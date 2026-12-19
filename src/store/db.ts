import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";

const g = globalThis as unknown as { __lokiDb?: Database.Database; __lokiSchemaStamp?: string; __lokiSyncTimer?: ReturnType<typeof setInterval>; __lokiSyncOnExit?: boolean };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS seller_profile (
  id TEXT PRIMARY KEY, products_text TEXT NOT NULL DEFAULT '', icp_text TEXT NOT NULL DEFAULT '',
  playbook_text TEXT NOT NULL DEFAULT '', compiled_rules TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL,
  seller_name TEXT NOT NULL DEFAULT '', seller_company TEXT NOT NULL DEFAULT '', seller_intro TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS mission (
  id TEXT PRIMARY KEY, company TEXT NOT NULL, domain TEXT, goal TEXT NOT NULL, status TEXT NOT NULL,
  thread_id TEXT NOT NULL, last_checked_at TEXT, next_check_at TEXT, follow_up_at TEXT, follow_up_note TEXT,
  summary TEXT, created_at TEXT NOT NULL, logo_url TEXT, play_approved_at TEXT, user_id TEXT NOT NULL DEFAULT 'demo');
CREATE TABLE IF NOT EXISTS stakeholder (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, name TEXT NOT NULL, title TEXT, role_hypothesis TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]', confidence TEXT NOT NULL, relationship_status TEXT NOT NULL,
  is_missing_role INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 3, prev_priority INTEGER,
  profile_url TEXT, rationale TEXT, email TEXT, email_status TEXT, email_note TEXT, photo_url TEXT, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_stakeholder_mission ON stakeholder(mission_id);
CREATE TABLE IF NOT EXISTS event (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0, processed_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_event_mission ON event(mission_id, seq);
CREATE TABLE IF NOT EXISTS action (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, tool_call_id TEXT NOT NULL, tool TEXT NOT NULL,
  arguments TEXT NOT NULL, why TEXT NOT NULL, status TEXT NOT NULL, result TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(mission_id, tool_call_id));
CREATE TABLE IF NOT EXISTS human_task (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, person TEXT NOT NULL, action TEXT NOT NULL, why TEXT NOT NULL,
  url TEXT, suggested_copy TEXT, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, details TEXT);
CREATE TABLE IF NOT EXISTS seller_memory (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
  source_mission_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mission_fit (
  mission_id TEXT PRIMARY KEY, verdict TEXT NOT NULL, reasons TEXT NOT NULL, alternative TEXT, evidence TEXT NOT NULL DEFAULT '[]',
  overridden INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS linkedin_resource (
  key TEXT PRIMARY KEY, list_id INTEGER, campaign_id INTEGER, version INTEGER NOT NULL DEFAULT 1,
  started INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS linkedin_touch (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, stakeholder_id TEXT NOT NULL, touch_type TEXT NOT NULL,
  status TEXT NOT NULL, target_url TEXT NOT NULL, intended_url TEXT, note TEXT, followup TEXT, message TEXT,
  campaign_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS path_step (
  id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, summary TEXT, detail TEXT, person TEXT, at TEXT, condition TEXT, draft TEXT,
  owner TEXT NOT NULL DEFAULT 'agent', done_when TEXT, parent_id TEXT, touch_no INTEGER, approval TEXT, stop_reason TEXT, message TEXT, angle TEXT,
  why TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, edited_by TEXT NOT NULL DEFAULT 'agent', proposal TEXT, outcome TEXT, woken_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_step_mission ON path_step(mission_id);
CREATE TABLE IF NOT EXISTS mission_brief (
  mission_id TEXT PRIMARY KEY, headline TEXT NOT NULL, sections TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT NOT NULL, headline TEXT NOT NULL, steps TEXT NOT NULL,
  reason TEXT NOT NULL, trigger_event_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS graph_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, dedupe_key TEXT,
  state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL, last_error TEXT,
  created_at TEXT NOT NULL, done_at TEXT, claimed_until TEXT);
CREATE INDEX IF NOT EXISTS idx_outbox_mission ON graph_outbox(mission_id, state, id);
CREATE TABLE IF NOT EXISTS graph_cursor (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL);
`;

/** Changes whenever the schema text changes, so a connection opened by older code is brought up to date. */
const SCHEMA_STAMP = `${SCHEMA.length}:${SCHEMA.split("").reduce((hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) | 0, 7)}`;

function applySchema(db: Database.Database): void {
  db.exec(SCHEMA);
  // Databases created before the seller's own name, company and one-line introduction were kept.
  for (const col of ["seller_name TEXT NOT NULL DEFAULT ''", "seller_company TEXT NOT NULL DEFAULT ''", "seller_intro TEXT NOT NULL DEFAULT ''"]) {
    try {
      db.exec(`ALTER TABLE seller_profile ADD COLUMN ${col}`);
    } catch {
      /* column already there */
    }
  }
  // Databases created before the email columns existed.
  for (const col of ["email TEXT", "email_status TEXT", "email_note TEXT", "photo_url TEXT"]) {
    try {
      db.exec(`ALTER TABLE stakeholder ADD COLUMN ${col}`);
    } catch {
      /* column already there */
    }
  }
  // Missions created before the company logo, or the play's approval, were kept.
  for (const col of ["logo_url TEXT", "play_approved_at TEXT"]) {
    try {
      db.exec(`ALTER TABLE mission ADD COLUMN ${col}`);
    } catch {
      /* column already there */
    }
  }
  // Missions created before they belonged to a signed-in user.
  try {
    db.exec("ALTER TABLE mission ADD COLUMN user_id TEXT NOT NULL DEFAULT 'demo'");
  } catch {
    /* column already there */
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_mission_user ON mission(user_id)");
  // The demo scenarios written from a mission's play, kept until the play changes.
  db.exec("CREATE TABLE IF NOT EXISTS demo_suggestion (mission_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, scenarios TEXT NOT NULL, created_at TEXT NOT NULL)");
  // Lessons saved before they belonged to a user directly. They were found through the mission they came from, which the seller may now remove.
  try {
    db.exec("ALTER TABLE seller_memory ADD COLUMN user_id TEXT");
  } catch {
    /* column already there */
  }
  db.exec("UPDATE seller_memory SET user_id=(SELECT user_id FROM mission WHERE mission.id=seller_memory.source_mission_id) WHERE user_id IS NULL");
  // Tasks for the seller created before they carried their longer instructions.
  try {
    db.exec("ALTER TABLE human_task ADD COLUMN details TEXT");
  } catch {
    /* column already there */
  }
  // Path steps created before they carried a draft, an owner, or belonged to a cadence.
  for (const col of ["summary TEXT", "draft TEXT", "owner TEXT NOT NULL DEFAULT 'agent'", "done_when TEXT", "parent_id TEXT", "touch_no INTEGER", "approval TEXT", "stop_reason TEXT", "message TEXT", "angle TEXT"]) {
    try {
      db.exec(`ALTER TABLE path_step ADD COLUMN ${col}`);
    } catch {
      /* column already there */
    }
  }
  // Graph jobs queued before a claim was recorded on its own.
  try {
    db.exec("ALTER TABLE graph_outbox ADD COLUMN claimed_until TEXT");
  } catch {
    /* column already there */
  }
  // Steps saved under the agent's earlier name: anything that is not the seller's is the agent's.
  db.exec("UPDATE path_step SET owner='agent' WHERE owner NOT IN ('agent','seller')");
}

/** Opens the database file. Writes land in it at once; on a host with a disk the file survives deploys and restarts. */
function openDatabase(p: string): Database.Database {
  const db = new Database(p);
  if (p !== ":memory:") db.pragma("journal_mode = WAL");
  return db;
}

export function getDb(): Database.Database {
  if (!g.__lokiDb) {
    const p = env.dbPath;
    if (p !== ":memory:") fs.mkdirSync(path.dirname(p), { recursive: true });
    const db = openDatabase(p);
    g.__lokiDb = db;
    g.__lokiSchemaStamp = undefined;
  }
  // Hot reload keeps this connection alive across code changes, so a table added later must be created on the live connection.
  if (g.__lokiSchemaStamp !== SCHEMA_STAMP) {
    applySchema(g.__lokiDb);
    g.__lokiSchemaStamp = SCHEMA_STAMP;
  }
  return g.__lokiDb;
}

export function resetDbForTests(): void {
  g.__lokiDb?.close();
  g.__lokiDb = undefined;
  g.__lokiSchemaStamp = undefined;
}

export const nowIso = () => new Date().toISOString();
