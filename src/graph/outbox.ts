import { getDb } from "@/store/db";
import { appendEvent } from "@/store/events";
import { getMission } from "@/store/missions";
import { env } from "@/lib/env";
import { createGraphClient, GraphAuthError, GraphRequestError, TIMEOUT_MS, type EpisodeRequest, type FactRequest, type GraphClient } from "./client";

export type JobKind = "episode" | "fact" | "clear";

/** What each kind of job carries. The mission id is the graph's group_id, so the worker adds it when it sends. */
export interface JobPayloads {
  episode: Omit<EpisodeRequest, "group_id">;
  fact: Omit<FactRequest, "group_id">;
  clear: Record<string, never>;
}

export interface OutboxRow {
  id: number;
  mission_id: string;
  kind: JobKind;
  payload: string;
  dedupe_key: string | null;
  state: "queued" | "done" | "failed";
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
  done_at: string | null;
  /** Set while a process is sending the job: until when it holds it. */
  claimed_until: string | null;
}

/** After this many failed tries a job is given up on. The row stays, with last_error, so it can be seen and backfilled. */
export const MAX_ATTEMPTS = 8;
/** The wait after the first failure; each further failure waits twice as long, up to the cap (10s, 20s, 40s ... 10 min). */
export const RETRY_BASE_MS = 10_000;
export const RETRY_MAX_MS = 600_000;

/**
 * How long a claimed job is held for the process that claimed it; if that process dies, the job becomes due again after this.
 * It outlasts the longest call the client allows, so a slow episode is never claimed and sent a second time by another process.
 */
export const CLAIM_LEASE_MS = Math.max(...Object.values(TIMEOUT_MS)) + 60_000;

export const retryDelayMs = (failures: number): number => Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, failures - 1));

const g = globalThis as unknown as { __lokiGraphInFlight?: Set<string> };
const inFlight = (g.__lokiGraphInFlight ??= new Set<string>());

/**
 * Writes a job for the graph. Synchronous and never throws: the agent's tools must not wait on, or fail because of, the graph.
 * With no GRAPHITI_URL it does nothing. A job with a dedupe key that is already queued or done is not written twice.
 * Returns whether a row was written.
 */
export function enqueueGraphJob<K extends JobKind>(missionId: string, kind: K, payload: JobPayloads[K], opts: { dedupeKey?: string; now?: Date } = {}): boolean {
  if (!env.graphitiUrl) return false;
  try {
    const db = getDb();
    if (opts.dedupeKey && isRepeat(db, missionId, opts.dedupeKey)) return false;
    const at = (opts.now ?? new Date()).toISOString();
    db.prepare("INSERT INTO graph_outbox (mission_id,kind,payload,dedupe_key,state,attempts,next_attempt_at,created_at) VALUES (?,?,?,?, 'queued',0,?,?)").run(missionId, kind, JSON.stringify(payload), opts.dedupeKey ?? null, at, at);
    return true;
  } catch (e) {
    console.error("could not queue a graph job", e);
    return false;
  }
}

/**
 * A key may be written "subject#version". Then it only counts as a repeat while it is the latest version sent for that subject:
 * a reading that was replaced and then comes back is a new assertion and must be sent again. A key with no "#" is a repeat
 * whenever any row (queued or done) carries it. A job that was given up on is never a repeat.
 */
function isRepeat(db: ReturnType<typeof getDb>, missionId: string, key: string): boolean {
  const cut = key.lastIndexOf("#");
  if (cut < 0) return !!db.prepare("SELECT 1 FROM graph_outbox WHERE mission_id=? AND dedupe_key=? AND state!='failed' LIMIT 1").get(missionId, key);
  const scope = key.slice(0, cut + 1);
  const latest = db
    .prepare("SELECT dedupe_key FROM graph_outbox WHERE mission_id=? AND state!='failed' AND substr(dedupe_key,1,?)=? ORDER BY id DESC LIMIT 1")
    .get(missionId, scope.length, scope) as { dedupe_key: string } | undefined;
  return latest?.dedupe_key === key;
}

/**
 * Writes to the graph under way for a mission: queued and not yet tried, or claimed and being sent now. A job that failed and is
 * waiting out its backoff is not counted, nor is a clear (the mission is going away).
 */
export function pendingGraphJobs(missionId: string, now: Date = new Date()): number {
  const r = getDb()
    .prepare("SELECT COUNT(*) AS n FROM graph_outbox WHERE mission_id=? AND state='queued' AND kind!='clear' AND (attempts=0 OR (claimed_until IS NOT NULL AND claimed_until>?))")
    .get(missionId, now.toISOString()) as { n: number };
  return r.n;
}

/**
 * Tells an open room that the graph's writes changed (some were queued, or one failed), so it asks again how many are under way.
 * A write that lands says so with graph.updated instead. Bookkeeping only: graph.* events never count as news. Never throws.
 */
export function noteGraphSync(missionId: string, now: Date = new Date()): void {
  try {
    appendEvent(missionId, "graph.sync", { pending: pendingGraphJobs(missionId, now) });
  } catch (e) {
    console.error("could not record graph.sync", e);
  }
}

/** How many jobs are still waiting, for the backfill report and tests. */
export function countOutbox(missionId?: string): Record<OutboxRow["state"], number> {
  const rows = (missionId
    ? getDb().prepare("SELECT state, COUNT(*) AS n FROM graph_outbox WHERE mission_id=? GROUP BY state").all(missionId)
    : getDb().prepare("SELECT state, COUNT(*) AS n FROM graph_outbox GROUP BY state").all()) as { state: OutboxRow["state"]; n: number }[];
  const out = { queued: 0, done: 0, failed: 0 };
  for (const r of rows) out[r.state] = r.n;
  return out;
}

export function listOutbox(missionId: string): OutboxRow[] {
  return getDb().prepare("SELECT * FROM graph_outbox WHERE mission_id=? ORDER BY id").all(missionId) as OutboxRow[];
}

/**
 * For a mission being deleted: drops what is waiting for the graph, then queues the one job that empties its group. A job that
 * some process is sending right now is kept, so it stays first in line and the clear goes only after it has landed; otherwise
 * the late write could recreate the group after it was emptied.
 */
export function replaceWithClear(missionId: string, now: Date = new Date()): void {
  getDb().prepare("DELETE FROM graph_outbox WHERE mission_id=? AND NOT (state='queued' AND claimed_until IS NOT NULL AND claimed_until>?)").run(missionId, now.toISOString());
  enqueueGraphJob(missionId, "clear", {}, { now });
}

export interface OutboxDeps {
  client?: GraphClient;
  now?: () => Date;
  fetch?: typeof fetch;
}

export interface OutboxReport {
  done: number;
  retried: number;
  failed: number;
}

/**
 * One pass over the outbox. For each mission whose oldest waiting job is due, and that has nothing in flight, the job is sent.
 * Missions go side by side; within a mission jobs go strictly in order, because an episode that arrives before the one it
 * follows would be read out of order. A job that failed waits out its backoff and blocks the ones behind it until it is
 * done or given up on.
 */
export async function runOutboxOnce(deps: OutboxDeps = {}): Promise<OutboxReport> {
  const now = (deps.now ?? (() => new Date()))();
  const client = deps.client ?? createGraphClient({ fetch: deps.fetch });
  const due = getDb()
    .prepare("SELECT * FROM graph_outbox o WHERE o.state='queued' AND o.next_attempt_at<=? AND o.id=(SELECT MIN(id) FROM graph_outbox WHERE mission_id=o.mission_id AND state='queued') ORDER BY o.id")
    .all(now.toISOString()) as OutboxRow[];
  const report: OutboxReport = { done: 0, retried: 0, failed: 0 };
  await Promise.all(
    due
      .filter((row) => !inFlight.has(row.mission_id))
      .map(async (row) => {
        // The app and the backfill script are separate processes, so the in-memory guard is not enough: claim the row in the database.
        // Pushing next_attempt_at forward is the claim; the row stays first in line for its mission, so nothing behind it is picked up.
        // claimed_until is the claim's token: only the holder's own result is written back.
        const lease = new Date(now.getTime() + CLAIM_LEASE_MS).toISOString();
        const claimed = getDb().prepare("UPDATE graph_outbox SET next_attempt_at=?, claimed_until=? WHERE id=? AND state='queued' AND next_attempt_at=?").run(lease, lease, row.id, row.next_attempt_at);
        if (!claimed.changes) return;
        inFlight.add(row.mission_id);
        try {
          const outcome = await sendJob(client, row, now, lease);
          if (outcome) report[outcome]++;
        } finally {
          inFlight.delete(row.mission_id);
        }
      }),
  );
  return report;
}

async function sendJob(client: GraphClient, row: OutboxRow, now: Date, lease: string): Promise<keyof OutboxReport | null> {
  const db = getDb();
  // Writes this process's result, unless its claim was lost meanwhile (the row was deleted with its mission, or claimed again).
  const settle = (sql: string, ...args: unknown[]) => db.prepare(`UPDATE graph_outbox SET ${sql}, claimed_until=NULL WHERE id=? AND claimed_until=?`).run(...args, row.id, lease).changes > 0;
  // What was queued for a mission that has since been deleted is not sent: its group is about to be emptied.
  if (row.kind !== "clear" && !getMission(row.mission_id)) {
    settle("state='done', done_at=?, last_error=?", now.toISOString(), "skipped: the mission was deleted");
    return null;
  }
  try {
    const payload = JSON.parse(row.payload);
    let stats = { nodes: 0, edges: 0 };
    if (row.kind === "episode") {
      const res = await client.addEpisode({ ...payload, group_id: row.mission_id });
      stats = { nodes: res.nodes?.length ?? 0, edges: res.edges?.length ?? 0 };
    } else if (row.kind === "fact") {
      await client.addFact({ ...payload, group_id: row.mission_id });
      stats = { nodes: 0, edges: 1 };
    } else {
      await client.clearGroup(row.mission_id);
    }
    const mine = settle("state='done', done_at=?, last_error=NULL", now.toISOString());
    // A cleared mission is gone, and a mission deleted while its job was in flight must not get an event back.
    if (mine && row.kind !== "clear" && getMission(row.mission_id)) {
      try {
        appendEvent(row.mission_id, "graph.updated", { kind: row.kind, ...stats });
      } catch (e) {
        console.error("could not record graph.updated", e);
      }
    }
    return "done";
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // A wrong or missing API key is the setup's fault, not the job's: it waits, without using up its tries, until the key is fixed.
    if (e instanceof GraphAuthError) {
      if (settle("last_error=?, next_attempt_at=?", message, new Date(now.getTime() + RETRY_MAX_MS).toISOString())) syncRoom(row, now);
      return "retried";
    }
    const attempts = row.attempts + 1;
    // A refusal that will not change (a 4xx other than "slow down") is not worth eight tries.
    const hopeless = e instanceof GraphRequestError && e.status !== 408 && e.status !== 429;
    if (hopeless || attempts >= MAX_ATTEMPTS) {
      if (settle("state='failed', attempts=?, last_error=?", attempts, message)) syncRoom(row, now);
      return "failed";
    }
    if (settle("attempts=?, last_error=?, next_attempt_at=?", attempts, message, new Date(now.getTime() + retryDelayMs(attempts)).toISOString())) syncRoom(row, now);
    return "retried";
  }
}

/** A write that did not land stops counting as under way: the room is told, unless the job was a clear or its mission is gone. */
function syncRoom(row: OutboxRow, now: Date): void {
  if (row.kind !== "clear" && getMission(row.mission_id)) noteGraphSync(row.mission_id, now);
}
