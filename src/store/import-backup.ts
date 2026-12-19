import type Database from "better-sqlite3";
import type { Brief, HumanTask, LokiEvent, Mission, PathStep, Stakeholder } from "@/types";

/** What the production app's own API gives for a mission: the snapshot, and every event from the start. */
export interface MissionBackup {
  snapshot: { mission: Mission & { _metadata?: unknown }; stakeholders: Stakeholder[]; tasks: HumanTask[] };
  events: LokiEvent[];
}
export interface Backup {
  missions: { id: string }[];
  detail: Record<string, MissionBackup>;
}

const json = (v: unknown) => JSON.stringify(v ?? null);
const text = (v: unknown) => (v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v));

/**
 * Puts missions saved from a running app back into a database file. The Brief, Orbit and Play screens are built from the events, so those
 * come across whole and in order. The tables the agent and the heartbeat read (the mission, its people, its plan steps, brief, fit and
 * tasks) are rebuilt from the snapshot and from the last version of each thing in the events. A mission already in the file is left alone.
 * Nothing here needs the app to be running, which is the point: the file can be changed before the app opens it.
 */
export function importBackup(db: Database.Database, backup: Backup): { imported: string[]; skipped: string[] } {
  const imported: string[] = [];
  const skipped: string[] = [];
  const exists = db.prepare("SELECT 1 FROM mission WHERE id=?");
  const insertMission = db.prepare("INSERT INTO mission (id,company,domain,goal,status,thread_id,last_checked_at,next_check_at,follow_up_at,follow_up_note,summary,created_at,logo_url,play_approved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const insertPerson = db.prepare("INSERT OR REPLACE INTO stakeholder (id,mission_id,name,title,role_hypothesis,evidence,confidence,relationship_status,is_missing_role,priority,prev_priority,profile_url,rationale,email,email_status,email_note,photo_url,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const insertEvent = db.prepare("INSERT INTO event (mission_id,type,payload,is_demo,processed_at,created_at) VALUES (?,?,?,?,?,?)");
  const insertStep = db.prepare("INSERT OR REPLACE INTO path_step (id,mission_id,kind,title,summary,detail,person,at,condition,draft,owner,done_when,parent_id,touch_no,approval,stop_reason,message,angle,why,state,edited_by,proposal,outcome,woken_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const insertBrief = db.prepare("INSERT OR REPLACE INTO mission_brief (mission_id,headline,sections,updated_at) VALUES (?,?,?,?)");
  const insertFit = db.prepare("INSERT OR REPLACE INTO mission_fit (mission_id,verdict,reasons,alternative,evidence,overridden,updated_at) VALUES (?,?,?,?,?,?,?)");
  const insertTask = db.prepare("INSERT OR REPLACE INTO human_task (id,mission_id,person,action,why,url,suggested_copy,status,created_at,details) VALUES (?,?,?,?,?,?,?,?,?,?)");

  const one = db.transaction((id: string, m: MissionBackup) => {
    const x = m.snapshot.mission;
    insertMission.run(x.id, x.company, x.domain ?? null, x.goal, x.status, x.thread_id, x.last_checked_at ?? null, x.next_check_at ?? null, x.follow_up_at ?? null, x.follow_up_note ?? null, x.summary ?? null, x.created_at, x.logo_url ?? null, x.play_approved_at ?? null);
    for (const p of m.snapshot.stakeholders) {
      insertPerson.run(p.id, id, p.name, p.title ?? null, p.role_hypothesis, json(p.evidence ?? []), p.confidence, p.relationship_status, p.is_missing_role ? 1 : 0, p.priority, p.prev_priority ?? null, p.profile_url ?? null, p.rationale ?? null, p.email ?? null, p.email_status ?? null, p.email_note ?? null, p.photo_url ?? null, p.updated_at);
    }
    // The events go in the order they happened. They were all handled in the app they came from, so none is left waiting to wake the agent.
    const steps = new Map<string, PathStep>();
    let brief: Brief | null = null;
    let fit: { verdict: string; reasons: string[]; alternative: string | null; overridden: boolean; at: string } | null = null;
    for (const e of m.events) {
      insertEvent.run(id, e.type, json(e.payload), e.is_demo ? 1 : 0, e.processed_at ?? e.created_at, e.created_at);
      const p = e.payload as Record<string, any>;
      if (e.type === "step.updated" && p.step) steps.set(p.step.id, p.step as PathStep);
      if (e.type === "brief.updated" && p.brief) brief = p.brief as Brief;
      if (e.type === "fit.assessed") fit = { verdict: p.verdict, reasons: p.reasons ?? [], alternative: p.alternative ?? null, overridden: !!p.overridden, at: e.created_at };
    }
    for (const s of steps.values()) {
      insertStep.run(s.id, id, s.kind, s.title, s.summary ?? null, s.detail ?? null, s.person ?? null, s.at ?? null, s.condition ?? null, s.draft ?? null, s.owner === "seller" ? "seller" : "agent", s.done_when ?? null, s.parent_id ?? null, s.touch_no ?? null, s.approval ?? null, s.stop_reason ?? null, text(s.message), s.angle ?? null, s.why ?? "", s.state, s.edited_by ?? "agent", text(s.proposal), text(s.outcome), s.woken_at ?? null, s.created_at, s.updated_at);
    }
    if (brief) insertBrief.run(id, brief.headline, json(brief.sections), brief.updated_at);
    if (fit) insertFit.run(id, fit.verdict, json(fit.reasons), fit.alternative, "[]", fit.overridden ? 1 : 0, fit.at);
    for (const t of m.snapshot.tasks ?? []) insertTask.run(t.id, id, t.person, t.action, t.why, t.url ?? null, t.suggested_copy ?? null, t.status, t.created_at, t.details ?? null);
  });

  for (const { id } of backup.missions) {
    if (exists.get(id)) { skipped.push(id); continue; }
    one(id, backup.detail[id]);
    imported.push(id);
  }
  return { imported, skipped };
}
