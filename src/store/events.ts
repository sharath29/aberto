import { EventEmitter } from "node:events";
import { getDb, nowIso } from "./db";
import type { LokiEvent } from "@/types";

const g = globalThis as unknown as { __lokiBus?: EventEmitter };
const bus = (g.__lokiBus ??= new EventEmitter().setMaxListeners(100));

type Row = { seq: number; mission_id: string; type: string; payload: string; is_demo: number; processed_at: string | null; created_at: string };
const map = (r: Row): LokiEvent => ({ ...r, payload: JSON.parse(r.payload), is_demo: !!r.is_demo });

export function appendEvent(missionId: string, type: string, payload: Record<string, unknown>, opts: { isDemo?: boolean } = {}): LokiEvent {
  const created_at = nowIso();
  const info = getDb()
    .prepare("INSERT INTO event (mission_id,type,payload,is_demo,created_at) VALUES (?,?,?,?,?)")
    .run(missionId, type, JSON.stringify(payload), opts.isDemo ? 1 : 0, created_at);
  const ev: LokiEvent = { seq: Number(info.lastInsertRowid), mission_id: missionId, type, payload, is_demo: !!opts.isDemo, processed_at: null, created_at };
  bus.emit(`m:${missionId}`, ev);
  return ev;
}

export function listEventsAfter(missionId: string, afterSeq: number): LokiEvent[] {
  return (getDb().prepare("SELECT * FROM event WHERE mission_id=? AND seq>? ORDER BY seq").all(missionId, afterSeq) as Row[]).map(map);
}

/** The last few things that happened on the account worth knowing: meetings and outcomes, what the seller said, signals and replies. */
export function listRecentHistory(missionId: string, limit = 8): LokiEvent[] {
  const rows = getDb()
    .prepare("SELECT * FROM event WHERE mission_id=? AND (type IN ('timeline.outcome','seller.message') OR type LIKE 'signal%' OR type LIKE 'reply%') ORDER BY seq DESC LIMIT ?")
    .all(missionId, limit) as Row[];
  return rows.map(map).reverse();
}

export function listUnprocessedEvents(missionId: string, types: string[]): LokiEvent[] {
  const q = `SELECT * FROM event WHERE mission_id=? AND processed_at IS NULL AND type IN (${types.map(() => "?").join(",")}) ORDER BY seq`;
  return (getDb().prepare(q).all(missionId, ...types) as Row[]).map(map);
}

export function markEventsProcessed(seqs: number[]): void {
  const st = getDb().prepare("UPDATE event SET processed_at=? WHERE seq=?");
  const t = nowIso();
  for (const s of seqs) st.run(t, s);
}

export function subscribe(missionId: string, cb: (e: LokiEvent) => void): () => void {
  const key = `m:${missionId}`;
  bus.on(key, cb);
  return () => bus.off(key, cb);
}

export function latestSeq(missionId: string): number {
  const r = getDb().prepare("SELECT MAX(seq) AS s FROM event WHERE mission_id=?").get(missionId) as { s: number | null };
  return r.s ?? 0;
}

/** True when the most recent run hit a failure, or stopped without ever writing its closing event. */
export function lastRunFailed(missionId: string): boolean {
  const rows = getDb().prepare("SELECT type FROM event WHERE mission_id=? AND type IN ('run.started','run.ended','run.failed') ORDER BY seq DESC LIMIT 12").all(missionId) as { type: string }[];
  let ended = false;
  for (const { type } of rows) {
    if (type === "run.started") return !ended;
    if (type === "run.failed") return true;
    if (type === "run.ended") ended = true;
  }
  return false;
}

/** The type of the last event that is part of the mission's own story. graph.* events are bookkeeping from the knowledge graph and must never count as news. */
export function latestEventType(missionId: string): string | null {
  const r = getDb().prepare("SELECT type FROM event WHERE mission_id=? AND type NOT LIKE 'graph.%' ORDER BY seq DESC LIMIT 1").get(missionId) as { type: string } | undefined;
  return r?.type ?? null;
}
