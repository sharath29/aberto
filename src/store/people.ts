import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import { RELATIONSHIP_ORDER, type RelationshipStatus, type Stakeholder } from "@/types";

type Row = Omit<Stakeholder, "evidence" | "is_missing_role"> & { evidence: string; is_missing_role: number };
const map = (r: Row): Stakeholder => ({ ...r, evidence: JSON.parse(r.evidence), is_missing_role: !!r.is_missing_role });

export function listStakeholders(missionId: string): Stakeholder[] {
  return (getDb().prepare("SELECT * FROM stakeholder WHERE mission_id=? ORDER BY priority, name").all(missionId) as Row[]).map(map);
}
export function getStakeholder(id: string): Stakeholder | null {
  const r = getDb().prepare("SELECT * FROM stakeholder WHERE id=?").get(id) as Row | undefined;
  return r ? map(r) : null;
}
export function findStakeholderByName(missionId: string, name: string): Stakeholder | null {
  const r = getDb().prepare("SELECT * FROM stakeholder WHERE mission_id=? AND lower(name)=lower(?) AND is_missing_role=0").get(missionId, name) as Row | undefined;
  return r ? map(r) : null;
}
export function upsertStakeholder(input: Omit<Stakeholder, "id" | "updated_at" | "prev_priority" | "email" | "email_status" | "email_note" | "photo_url"> & { id?: string; photo_url?: string | null }): Stakeholder {
  const db = getDb();
  const existing = input.is_missing_role
    ? (db.prepare("SELECT * FROM stakeholder WHERE mission_id=? AND is_missing_role=1 AND role_hypothesis=?").get(input.mission_id, input.role_hypothesis) as Row | undefined)
    : (db.prepare("SELECT * FROM stakeholder WHERE mission_id=? AND lower(name)=lower(?) AND is_missing_role=0").get(input.mission_id, input.name) as Row | undefined);
  const updated_at = nowIso();
  if (existing) {
    const prev = existing.priority !== input.priority ? existing.priority : existing.prev_priority;
    db.prepare("UPDATE stakeholder SET title=?, role_hypothesis=?, evidence=?, confidence=?, priority=?, prev_priority=?, profile_url=?, rationale=?, photo_url=COALESCE(?, photo_url), updated_at=? WHERE id=?").run(
      input.title, input.role_hypothesis, JSON.stringify(input.evidence), input.confidence, input.priority, prev, input.profile_url, input.rationale, input.photo_url ?? null, updated_at, existing.id);
    return getStakeholder(existing.id)!;
  }
  const id = input.id ?? randomUUID();
  db.prepare("INSERT INTO stakeholder (id,mission_id,name,title,role_hypothesis,evidence,confidence,relationship_status,is_missing_role,priority,prev_priority,profile_url,rationale,photo_url,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    id, input.mission_id, input.name, input.title, input.role_hypothesis, JSON.stringify(input.evidence), input.confidence, input.relationship_status, input.is_missing_role ? 1 : 0, input.priority, null, input.profile_url, input.rationale, input.photo_url ?? null, updated_at);
  return getStakeholder(id)!;
}
export function setRelationshipStatus(id: string, status: RelationshipStatus): Stakeholder {
  const s = getStakeholder(id);
  if (!s) throw new Error("stakeholder not found");
  const from = RELATIONSHIP_ORDER.indexOf(s.relationship_status);
  const to = RELATIONSHIP_ORDER.indexOf(status);
  if (to !== from + 1 && to !== from) throw new Error(`relationship cannot move from ${s.relationship_status} to ${status}`);
  getDb().prepare("UPDATE stakeholder SET relationship_status=?, updated_at=? WHERE id=?").run(status, nowIso(), id);
  return getStakeholder(id)!;
}

const normRole = (r: string) => r.trim().toLowerCase().replace(/[\s-]+/g, "_");

/** Deletes the "not found yet" ghost rows for a role once a real person is recorded for it. Returns the removed ids. */
export function removeMissingRoles(missionId: string, role: string): string[] {
  const db = getDb();
  const rows = db.prepare("SELECT id, role_hypothesis FROM stakeholder WHERE mission_id=? AND is_missing_role=1").all(missionId) as { id: string; role_hypothesis: string }[];
  const ids = rows.filter((r) => normRole(r.role_hypothesis) === normRole(role)).map((r) => r.id);
  for (const id of ids) db.prepare("DELETE FROM stakeholder WHERE id=?").run(id);
  return ids;
}

/** Stores what FullEnrich found. `email` is null with status "NOT_FOUND" when it looked and found nothing. */
export function setStakeholderEmail(id: string, email: string | null, status: string, note: string | null = null): Stakeholder {
  getDb().prepare("UPDATE stakeholder SET email=?, email_status=?, email_note=?, updated_at=? WHERE id=?").run(email, status, note, nowIso(), id);
  return getStakeholder(id)!;
}
