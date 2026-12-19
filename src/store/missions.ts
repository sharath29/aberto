import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import type { Evidence, Fit, FitVerdict, Mission, Plan, PlanStep } from "@/types";

export function createMission(input: { company: string; goal: string; domain?: string | null; user_id?: string }): Mission {
  const id = randomUUID();
  const m: Mission = { id, company: input.company, domain: input.domain ?? null, goal: input.goal, status: "working", thread_id: id, last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: nowIso() };
  getDb().prepare("INSERT INTO mission (id,company,domain,goal,status,thread_id,created_at,user_id) VALUES (?,?,?,?,?,?,?,?)").run(m.id, m.company, m.domain, m.goal, m.status, m.thread_id, m.created_at, input.user_id ?? "demo");
  return m;
}
export function getMission(id: string): Mission | null {
  return (getDb().prepare("SELECT * FROM mission WHERE id=?").get(id) as Mission | undefined) ?? null;
}
export function listMissions(userId: string): Mission[] {
  return getDb().prepare("SELECT * FROM mission WHERE user_id=? ORDER BY created_at DESC").all(userId) as Mission[];
}
/** Every user's missions: for the heartbeat's recovery only. */
export function listAllMissions(): Mission[] {
  return getDb().prepare("SELECT * FROM mission ORDER BY created_at DESC").all() as Mission[];
}
export function updateMission(id: string, patch: Partial<Omit<Mission, "id" | "created_at">>): Mission {
  const keys = Object.keys(patch);
  if (keys.length) {
    getDb().prepare(`UPDATE mission SET ${keys.map((k) => `${k}=@${k}`).join(",")} WHERE id=@id`).run({ ...patch, id });
  }
  return getMission(id)!;
}
export function listDueMissions(nowIsoStr: string): Mission[] {
  return getDb()
    .prepare("SELECT * FROM mission WHERE status NOT IN ('paused','working','closed') AND next_check_at IS NOT NULL AND next_check_at<=? ORDER BY next_check_at")
    .all(nowIsoStr) as Mission[];
}
type PlanRow = Omit<Plan, "steps"> & { steps: string };
const mapPlan = (r: PlanRow): Plan => ({ ...r, steps: JSON.parse(r.steps) });
export function insertPlan(p: { mission_id: string; headline: string; steps: PlanStep[]; reason: string; trigger_event_id: number | null }): Plan {
  const created_at = nowIso();
  const info = getDb().prepare("INSERT INTO plan (mission_id,headline,steps,reason,trigger_event_id,created_at) VALUES (?,?,?,?,?,?)").run(p.mission_id, p.headline, JSON.stringify(p.steps), p.reason, p.trigger_event_id, created_at);
  return { id: Number(info.lastInsertRowid), ...p, created_at };
}
export function latestPlans(missionId: string, n: number): Plan[] {
  return (getDb().prepare("SELECT * FROM plan WHERE mission_id=? ORDER BY id DESC LIMIT ?").all(missionId, n) as PlanRow[]).map(mapPlan);
}

type FitRow = Omit<Fit, "reasons" | "evidence" | "overridden"> & { reasons: string; evidence: string; overridden: number };

export function getFit(missionId: string): Fit | null {
  const row = getDb().prepare("SELECT * FROM mission_fit WHERE mission_id=?").get(missionId) as FitRow | undefined;
  return row ? { ...row, reasons: JSON.parse(row.reasons), evidence: JSON.parse(row.evidence), overridden: !!row.overridden } : null;
}

/** Stores Loki's verdict on the account. The seller's decision to pursue anyway survives a reassessment. */
export function saveFit(missionId: string, fit: { verdict: FitVerdict; reasons: string[]; alternative: string | null; evidence: Evidence[] }): Fit {
  getDb()
    .prepare(`INSERT INTO mission_fit (mission_id,verdict,reasons,alternative,evidence,overridden,updated_at) VALUES (?,?,?,?,?,0,?)
      ON CONFLICT(mission_id) DO UPDATE SET verdict=excluded.verdict, reasons=excluded.reasons, alternative=excluded.alternative, evidence=excluded.evidence, updated_at=excluded.updated_at`)
    .run(missionId, fit.verdict, JSON.stringify(fit.reasons), fit.alternative, JSON.stringify(fit.evidence), nowIso());
  return getFit(missionId)!;
}

export function overrideFit(missionId: string): void {
  getDb().prepare("UPDATE mission_fit SET overridden=1, updated_at=? WHERE mission_id=?").run(nowIso(), missionId);
}
