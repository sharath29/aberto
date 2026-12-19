import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db";
import { getMission } from "./missions";
import type { Profile, Rules, SellerMemory } from "@/types";

export const DEFAULT_RULES: Rules = { approve_play: true, approve_replies: true };

/** The rules as stored. A profile saved before the two controls existed carries older keys: replies carry over, the rest means nothing now. */
function readRules(raw: Record<string, unknown>): Rules {
  const replies = typeof raw.approve_replies === "boolean" ? raw.approve_replies : typeof raw.draft_inbound_replies === "boolean" ? raw.draft_inbound_replies : DEFAULT_RULES.approve_replies;
  return { approve_play: typeof raw.approve_play === "boolean" ? raw.approve_play : DEFAULT_RULES.approve_play, approve_replies: replies };
}

type ProfileRow = { products_text: string; icp_text: string; playbook_text: string; compiled_rules: string; updated_at: string; seller_name: string; seller_company: string; seller_intro: string };
const NO_SELLER = { seller_name: "", seller_company: "", seller_intro: "" };

export function getProfile(userId: string): Profile {
  const r = getDb().prepare("SELECT * FROM seller_profile WHERE id=?").get(userId) as ProfileRow | undefined;
  if (!r) return { products_text: "", icp_text: "", playbook_text: "", ...NO_SELLER, rules: DEFAULT_RULES, updated_at: nowIso() };
  return { products_text: r.products_text, icp_text: r.icp_text, playbook_text: r.playbook_text, seller_name: r.seller_name ?? "", seller_company: r.seller_company ?? "", seller_intro: r.seller_intro ?? "", rules: readRules(JSON.parse(r.compiled_rules || "{}")), updated_at: r.updated_at };
}
export function saveProfile(userId: string, p: { products_text: string; icp_text: string; playbook_text: string; seller_name?: string; seller_company?: string; seller_intro?: string; rules: Rules }): Profile {
  // Who the seller is carries over when a caller does not send it.
  const keep = getProfile(userId);
  const who = { seller_name: p.seller_name ?? keep.seller_name, seller_company: p.seller_company ?? keep.seller_company, seller_intro: p.seller_intro ?? keep.seller_intro };
  getDb().prepare(`INSERT INTO seller_profile (id,products_text,icp_text,playbook_text,compiled_rules,updated_at,seller_name,seller_company,seller_intro) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET products_text=excluded.products_text, icp_text=excluded.icp_text, playbook_text=excluded.playbook_text, compiled_rules=excluded.compiled_rules, updated_at=excluded.updated_at,
      seller_name=excluded.seller_name, seller_company=excluded.seller_company, seller_intro=excluded.seller_intro`).run(userId, p.products_text, p.icp_text, p.playbook_text, JSON.stringify(p.rules), nowIso(), (who.seller_name ?? "").trim(), (who.seller_company ?? "").trim(), (who.seller_intro ?? "").trim());
  return getProfile(userId);
}
/** The rules of whoever owns the mission: the agent and heartbeat have no request to tell them who is asking. */
export function profileForMission(missionId: string): Profile {
  return getProfile(getMission(missionId)?.user_id ?? "demo");
}
/** What Aberto needs before it can start: what is sold and to whom. How the seller likes to work is optional, because Aberto already knows how to sell. */
export const profileIsEmpty = (p: Profile) => !p.products_text.trim() || !p.icp_text.trim();
export function addMemory(m: Omit<SellerMemory, "id" | "created_at">): SellerMemory {
  const id = randomUUID();
  const created_at = nowIso();
  // The lesson belongs to whoever owns the mission it came from, so it outlives that mission.
  getDb()
    .prepare("INSERT INTO seller_memory (id,scope,kind,text,source_mission_id,created_at,user_id) VALUES (?,?,?,?,?,?,(SELECT user_id FROM mission WHERE id=?))")
    .run(id, m.scope, m.kind, m.text, m.source_mission_id, created_at, m.source_mission_id);
  return { id, ...m, created_at };
}
export function listMemoriesFor(missionId: string): SellerMemory[] {
  return getDb().prepare("SELECT id,scope,kind,text,source_mission_id,created_at FROM seller_memory WHERE (scope='future' AND user_id=(SELECT user_id FROM mission WHERE id=?)) OR (scope='account' AND source_mission_id=?) ORDER BY created_at").all(missionId, missionId) as SellerMemory[];
}
