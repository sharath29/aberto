import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";

export type TouchStatus = "queued" | "connection_sent" | "connected" | "messaged" | "replied" | "failed";

export interface LinkedInResource {
  key: string;
  list_id: number | null;
  campaign_id: number | null;
  version: number;
  started: boolean;
  created_at: string;
}

export interface LinkedInTouch {
  id: string;
  mission_id: string;
  stakeholder_id: string;
  touch_type: string;
  status: TouchStatus;
  target_url: string;
  intended_url: string | null;
  note: string | null;
  followup: string | null;
  message: string | null;
  campaign_id: number | null;
  created_at: string;
  updated_at: string;
}

/** "https://www.LinkedIn.com/in/Ada/?x=1" and "linkedin.com/in/ada" are the same profile. */
export const normalizeLinkedInUrl = (url: string) =>
  url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[?#]/)[0]!.replace(/\/+$/, "");

type ResourceRow = Omit<LinkedInResource, "started"> & { started: number };

export function getResource(key: string): LinkedInResource | null {
  const row = getDb().prepare("SELECT * FROM linkedin_resource WHERE key=?").get(key) as ResourceRow | undefined;
  return row ? { ...row, started: !!row.started } : null;
}

export function saveResource(key: string, value: { list_id: number | null; campaign_id: number | null; version: number; started: boolean }): void {
  getDb()
    .prepare(`INSERT INTO linkedin_resource (key,list_id,campaign_id,version,started,created_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET list_id=excluded.list_id, campaign_id=excluded.campaign_id, version=excluded.version, started=excluded.started`)
    .run(key, value.list_id, value.campaign_id, value.version, value.started ? 1 : 0, nowIso());
}

export function createTouch(input: Omit<LinkedInTouch, "id" | "status" | "created_at" | "updated_at">): LinkedInTouch {
  const id = randomUUID();
  const now = nowIso();
  getDb()
    .prepare("INSERT INTO linkedin_touch (id,mission_id,stakeholder_id,touch_type,status,target_url,intended_url,note,followup,message,campaign_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, input.mission_id, input.stakeholder_id, input.touch_type, "queued", input.target_url, input.intended_url, input.note, input.followup, input.message, input.campaign_id, now, now);
  return getTouch(id)!;
}

export function getTouch(id: string): LinkedInTouch | null {
  return (getDb().prepare("SELECT * FROM linkedin_touch WHERE id=?").get(id) as LinkedInTouch | undefined) ?? null;
}

export function updateTouchStatus(id: string, status: TouchStatus): LinkedInTouch {
  getDb().prepare("UPDATE linkedin_touch SET status=?, updated_at=? WHERE id=?").run(status, nowIso(), id);
  return getTouch(id)!;
}

/** The newest touch aimed at this profile that is still in progress. */
export function findOpenTouchByUrl(url: string): LinkedInTouch | null {
  const wanted = normalizeLinkedInUrl(url);
  const rows = getDb().prepare("SELECT * FROM linkedin_touch WHERE status NOT IN ('replied','failed') ORDER BY created_at DESC, rowid DESC").all() as LinkedInTouch[];
  return rows.find((row) => normalizeLinkedInUrl(row.target_url) === wanted) ?? null;
}

export function listTouches(missionId: string): LinkedInTouch[] {
  return getDb().prepare("SELECT * FROM linkedin_touch WHERE mission_id=? ORDER BY created_at").all(missionId) as LinkedInTouch[];
}
