import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import type { Action, ActionStatus, HumanTask } from "@/types";

type ARow = Omit<Action, "arguments" | "result"> & { arguments: string; result: string | null };
const mapA = (r: ARow): Action => ({ ...r, arguments: JSON.parse(r.arguments), result: r.result ? JSON.parse(r.result) : null });

export function getAction(id: string): Action | null {
  const r = getDb().prepare("SELECT * FROM action WHERE id=?").get(id) as ARow | undefined;
  return r ? mapA(r) : null;
}
export function listActions(missionId: string): Action[] {
  return (getDb().prepare("SELECT * FROM action WHERE mission_id=? ORDER BY created_at").all(missionId) as ARow[]).map(mapA);
}
export function upsertAction(i: { mission_id: string; tool_call_id: string; tool: string; arguments: Record<string, unknown>; why: string; status: ActionStatus }): { action: Action; created: boolean } {
  const db = getDb();
  const ex = db.prepare("SELECT * FROM action WHERE mission_id=? AND tool_call_id=?").get(i.mission_id, i.tool_call_id) as ARow | undefined;
  if (ex) return { action: mapA(ex), created: false };
  const id = randomUUID();
  const t = nowIso();
  db.prepare("INSERT INTO action (id,mission_id,tool_call_id,tool,arguments,why,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)").run(id, i.mission_id, i.tool_call_id, i.tool, JSON.stringify(i.arguments), i.why, i.status, t, t);
  return { action: getAction(id)!, created: true };
}
export function updateAction(id: string, patch: { status?: ActionStatus; result?: Record<string, unknown> | null }): Action {
  const cur = getAction(id)!;
  const result = patch.result === undefined ? cur.result : patch.result;
  getDb().prepare("UPDATE action SET status=?, result=?, updated_at=? WHERE id=?").run(patch.status ?? cur.status, result === null ? null : JSON.stringify(result), nowIso(), id);
  return getAction(id)!;
}
export function pauseOpenActions(missionId: string): number {
  return Number(getDb().prepare("UPDATE action SET status='paused', updated_at=? WHERE mission_id=? AND status IN ('planned','drafted','awaiting_approval')").run(nowIso(), missionId).changes);
}
/** Drafts a new event paused while the seller was deciding. The seller never said no, so they still owe an answer. */
export function listDraftsPausedBySystem(missionId: string): Action[] {
  return listActions(missionId).filter((a) => a.tool === "send_message" && a.status === "paused" && a.result?.by_system === true && !a.result?.superseded);
}
export function markSuperseded(id: string): void {
  const cur = getAction(id)!;
  updateAction(id, { result: { ...(cur.result ?? {}), superseded: true } });
}
export function countExecutedSends(missionId: string, recipientName: string): number {
  return listActions(missionId).filter((a) => a.tool === "send_message" && a.status === "executed" && String(a.arguments.recipient_name ?? "").toLowerCase() === recipientName.toLowerCase()).length;
}
export function createHumanTask(i: Omit<HumanTask, "id" | "status" | "created_at" | "details"> & { details?: string | null }): HumanTask {
  const id = randomUUID();
  const created_at = nowIso();
  getDb().prepare("INSERT INTO human_task (id,mission_id,person,action,why,url,suggested_copy,status,created_at,details) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id, i.mission_id, i.person, i.action, i.why, i.url, i.suggested_copy, "open", created_at, i.details ?? null);
  return { id, ...i, details: i.details ?? null, status: "open", created_at };
}
export function listHumanTasks(missionId: string): HumanTask[] {
  return getDb().prepare("SELECT * FROM human_task WHERE mission_id=? ORDER BY created_at").all(missionId) as HumanTask[];
}
export function setHumanTaskStatus(id: string, status: HumanTask["status"]): HumanTask {
  getDb().prepare("UPDATE human_task SET status=? WHERE id=?").run(status, id);
  return getDb().prepare("SELECT * FROM human_task WHERE id=?").get(id) as HumanTask;
}
