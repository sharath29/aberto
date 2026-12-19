import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import type { Brief, BriefSection, PathStep, StepProposal, TouchMessage } from "@/types";

/** The reason on a task the seller added for themselves. Aberto does not hand those back to them. */
export const SELLER_ADDED = "Added by you.";

type Row = Omit<PathStep, "proposal" | "message"> & { proposal: string | null; message: string | null };
const map = (r: Row): PathStep => ({ ...r, proposal: r.proposal ? (JSON.parse(r.proposal) as StepProposal) : null, message: r.message ? (JSON.parse(r.message) as TouchMessage) : null });

export function getStep(id: string): PathStep | null {
  const r = getDb().prepare("SELECT * FROM path_step WHERE id=?").get(id) as Row | undefined;
  return r ? map(r) : null;
}

export function listSteps(missionId: string): PathStep[] {
  return (getDb().prepare("SELECT * FROM path_step WHERE mission_id=? ORDER BY created_at, rowid").all(missionId) as Row[]).map(map);
}

export function insertStep(i: Pick<PathStep, "mission_id" | "kind" | "title" | "why" | "state" | "edited_by"> & Partial<Pick<PathStep, "summary" | "detail" | "person" | "at" | "condition" | "draft" | "message" | "owner" | "done_when" | "parent_id" | "touch_no" | "approval" | "stop_reason" | "angle" | "proposal" | "outcome">>): PathStep {
  const id = randomUUID();
  const t = nowIso();
  getDb()
    .prepare("INSERT INTO path_step (id,mission_id,kind,title,summary,detail,person,at,condition,draft,owner,done_when,parent_id,touch_no,approval,stop_reason,message,angle,why,state,edited_by,proposal,outcome,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, i.mission_id, i.kind, i.title, i.summary ?? null, i.detail ?? null, i.person ?? null, i.at ?? null, i.condition ?? null, i.draft ?? null, i.owner ?? "agent", i.done_when ?? null, i.parent_id ?? null, i.touch_no ?? null, i.approval ?? null, i.stop_reason ?? null, i.message ? JSON.stringify(i.message) : null, i.angle ?? null, i.why, i.state, i.edited_by, i.proposal ? JSON.stringify(i.proposal) : null, i.outcome ?? null, t, t);
  return getStep(id)!;
}

export type StepPatch = Partial<Pick<PathStep, "kind" | "title" | "summary" | "detail" | "person" | "at" | "condition" | "draft" | "message" | "done_when" | "approval" | "stop_reason" | "angle" | "why" | "state" | "edited_by" | "proposal" | "outcome" | "woken_at">>;

export function updateStep(id: string, patch: StepPatch): PathStep {
  const cur = getStep(id)!;
  const next = { ...cur, ...patch };
  getDb()
    .prepare("UPDATE path_step SET kind=?,title=?,summary=?,detail=?,person=?,at=?,condition=?,draft=?,message=?,done_when=?,approval=?,stop_reason=?,angle=?,why=?,state=?,edited_by=?,proposal=?,outcome=?,woken_at=?,updated_at=? WHERE id=?")
    .run(next.kind, next.title, next.summary, next.detail, next.person, next.at, next.condition, next.draft, next.message ? JSON.stringify(next.message) : null, next.done_when, next.approval, next.stop_reason, next.angle, next.why, next.state, next.edited_by, next.proposal ? JSON.stringify(next.proposal) : null, next.outcome, next.woken_at, nowIso(), id);
  return getStep(id)!;
}

/** The touches of a cadence, in order. */
export function listTouches(parentId: string): PathStep[] {
  return (getDb().prepare("SELECT * FROM path_step WHERE parent_id=? ORDER BY touch_no, rowid").all(parentId) as Row[]).map(map);
}

/**
 * What has come due: scheduled work, and a paused cadence whose pause has ended. Aberto is woken once for each; asking again
 * (the seller pressed Wake now) offers what it was woken for and has not handled. A task the seller added for themselves is theirs to do.
 */
export function listDueSteps(missionId: string, nowIsoStr: string, includeWoken = false): PathStep[] {
  return listSteps(missionId).filter(
    (s) => (s.state === "scheduled" || (s.state === "paused" && s.kind === "outreach")) && s.kind !== "close" && !!s.at && s.at <= nowIsoStr && (includeWoken || !s.woken_at) && !(s.owner === "seller" && s.why === SELLER_ADDED),
  );
}

export function getBrief(missionId: string): Brief | null {
  const r = getDb().prepare("SELECT * FROM mission_brief WHERE mission_id=?").get(missionId) as { mission_id: string; headline: string; sections: string; updated_at: string } | undefined;
  return r ? { ...r, sections: JSON.parse(r.sections) as BriefSection[] } : null;
}

export function saveBrief(missionId: string, headline: string, sections: BriefSection[]): Brief {
  getDb()
    .prepare(`INSERT INTO mission_brief (mission_id,headline,sections,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(mission_id) DO UPDATE SET headline=excluded.headline, sections=excluded.sections, updated_at=excluded.updated_at`)
    .run(missionId, headline, JSON.stringify(sections), nowIso());
  return getBrief(missionId)!;
}
