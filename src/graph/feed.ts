import { createHash } from "node:crypto";
import { getDb } from "@/store/db";
import { getMission } from "@/store/missions";
import { env } from "@/lib/env";
import type { Brief, HumanTask, LokiEvent, Mission, Stakeholder } from "@/types";
import type { Basis, EpisodeKind } from "./types";
import { isBareApproval } from "./approval";
import { shortDate } from "./dates";
import { enqueueGraphJob, noteGraphSync, type JobKind, type JobPayloads } from "./outbox";

/** A job ready to be queued, with the key that keeps the same thing from being queued twice. */
export interface PlannedJob<K extends JobKind = JobKind> {
  kind: K;
  payload: JobPayloads[K];
  dedupeKey: string;
}

const CONFIDENCE: Record<Stakeholder["confidence"], number> = { low: 0.4, medium: 0.7, high: 0.9 };
const digest = (...parts: unknown[]) => createHash("sha1").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

/** Queues planned jobs. Never throws and never waits: the agent's tools call this. */
/** Where a finding's evidence came from, as a source label: the site of its first linked claim ("LinkedIn"), else Aberto's research. */
export function evidenceSource(evidence: { claim: string; source_url?: string | null }[]): string {
  for (const e of evidence) {
    if (!e.source_url) continue;
    try {
      const host = new URL(e.source_url).hostname.replace(/^www\./, "");
      return host.endsWith("linkedin.com") ? "LinkedIn" : host;
    } catch {
      /* not a link: try the next claim */
    }
  }
  return "Aberto's research";
}

export function queueJobs(missionId: string, jobs: PlannedJob[], now?: Date): number {
  let queued = 0;
  for (const j of jobs) if (enqueueGraphJob(missionId, j.kind, j.payload as never, { dedupeKey: j.dedupeKey, now })) queued++;
  // An open room starts to show that the graph is taking something in.
  if (queued) noteGraphSync(missionId, now);
  return queued;
}

/** Runs a feed step so that no failure in it reaches the caller. */
function safely(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    console.error("could not feed the graph", e);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Findings

/** The person as a fact (so the graph has the node at once, without waiting on the model) and as an episode (so it can read the rest). */
export function findingJobs(mission: Pick<Mission, "company">, s: Stakeholder, now: Date = new Date()): PlannedJob[] {
  if (s.is_missing_role) return [];
  const low = s.confidence === "low";
  const claims = s.evidence.map((e) => e.claim).filter(Boolean);
  const key = digest(s.name.toLowerCase(), s.title, s.role_hypothesis, s.confidence, claims);
  const role = s.role_hypothesis.replace(/_/g, " ");
  const lines = [
    `${s.name}${s.title ? `, ${s.title},` : ""} works at ${mission.company}.`,
    `Aberto's reading of their role in the deal: ${role}. Confidence: ${s.confidence}.`,
    s.rationale ? `Why: ${s.rationale}` : null,
    claims.length ? `Evidence:\n${s.evidence.map((e) => `- ${e.claim}${e.source_url ? ` (${e.source_url})` : ""}`).join("\n")}` : null,
  ].filter(Boolean);
  const fact: PlannedJob<"fact"> = {
    kind: "fact",
    dedupeKey: `finding:${s.name.toLowerCase()}:fact#${key}`,
    payload: {
      source: { name: s.name, type: "Person", attributes: { title: s.title, role: s.role_hypothesis, confidence: s.confidence } },
      target: { name: mission.company, type: "Company" },
      relation: "WORKS_AT",
      fact: `${s.name} works at ${mission.company}${s.title ? ` as ${s.title}` : ""}`,
      basis: low ? "inferred" : "known",
      confidence: CONFIDENCE[s.confidence],
      source_text: evidenceSource(s.evidence),
      valid_at: now.toISOString(),
    },
  };
  const episode: PlannedJob<"episode"> = {
    kind: "episode",
    dedupeKey: `finding:${s.name.toLowerCase()}:episode#${key}`,
    payload: {
      name: `Finding · ${s.name}`,
      body: lines.join("\n"),
      kind: "finding",
      source_description: `finding: ${s.name}`,
      reference_time: now.toISOString(),
      ...(low ? { default_basis: "inferred" as Basis } : {}),
    },
  };
  return [fact, episode];
}

export function feedFinding(missionId: string, s: Stakeholder): void {
  safely(() => {
    if (!env.graphitiUrl) return;
    const mission = getMission(missionId);
    if (mission) queueJobs(missionId, findingJobs(mission, s));
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The brief

/** One episode per section, each carrying its own basis so a guessed section never becomes known facts. A section that has not changed is not sent again. */
export function briefJobs(mission: Pick<Mission, "company">, brief: Pick<Brief, "headline" | "sections">, now: Date = new Date()): PlannedJob[] {
  return brief.sections.map((sec) => ({
    kind: "episode" as const,
    dedupeKey: `brief:${sec.label.toLowerCase()}#${digest(sec.label, sec.text, sec.basis)}`,
    payload: {
      name: `Brief · ${sec.label}`,
      body: `Aberto's brief on ${mission.company}. ${brief.headline}\n\n${sec.label}: ${sec.text}`,
      kind: "brief" as const,
      source_description: `brief: ${sec.label}`,
      reference_time: now.toISOString(),
      default_basis: sec.basis,
      default_source: sec.sources?.[0]?.url ?? sec.sources?.[0]?.title,
    },
  }));
}

export function feedBrief(missionId: string, brief: Brief): void {
  safely(() => {
    if (!env.graphitiUrl) return;
    const mission = getMission(missionId);
    if (mission) queueJobs(missionId, briefJobs(mission, brief));
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Conversations

export interface SentMessage {
  /** The action's id, so the same send is never queued twice. */
  actionId: string;
  channel: "email" | "linkedin";
  recipient: string;
  recipientTitle?: string | null;
  /** The words as they actually went out, after any edits the seller made when approving. */
  subject?: string;
  body: string;
  followup?: string;
  /** LinkedIn only: "message" for someone already connected, otherwise a connection request. */
  linkedinTouch?: "message" | "connect";
  at: Date;
  /** Who pressed send: Aberto, or the seller themselves from a task Aberto handed them. Aberto by default. */
  sentBy?: "aberto" | "seller";
}

export function sentJob(m: SentMessage): PlannedJob<"episode"> {
  const email = m.channel === "email";
  const kind: EpisodeKind = email ? "sent_email" : "sent_linkedin";
  const day = shortDate(m.at.toISOString());
  const who = `${m.recipient}${m.recipientTitle ? ` (${m.recipientTitle})` : ""}`;
  const bySeller = m.sentBy === "seller";
  const header = email
    ? `${bySeller ? `The seller emailed ${who} on ${day}, from Aberto's draft.` : `Aberto emailed ${who} for the seller on ${day}.`}${m.subject ? ` Subject: "${m.subject}".` : ""}`
    : bySeller
      ? `The seller sent ${who} a LinkedIn message on ${day}, from Aberto's draft.`
      : `Aberto sent ${who} a LinkedIn ${m.linkedinTouch === "message" ? "message" : "connection request"} for the seller on ${day}.`;
  const words = [m.body.trim() || (email ? "" : "(no note)"), !email && m.followup?.trim() ? `Once they accept, the follow-up is:\n${m.followup.trim()}` : ""].filter(Boolean).join("\n\n");
  return {
    kind: "episode",
    dedupeKey: `sent:${m.actionId}`,
    payload: { name: `${email ? "Email" : "LinkedIn"} · ${day}`, body: `${header}\n\n${words}`, kind, source_description: `${kind}: to ${m.recipient} via ${email ? "email" : "LinkedIn"}`, reference_time: m.at.toISOString() },
  };
}

/** Records a message that went out (or is queued to). Called after the seller's edits are applied, so the graph holds the final words. */
export function feedSentMessage(missionId: string, m: SentMessage): void {
  safely(() => {
    if (env.graphitiUrl) queueJobs(missionId, [sentJob(m)]);
  });
}

/**
 * A task the seller did by hand that was a message going out to the person: Aberto's own hand-off ("Send this email"), or a task
 * that says it sends something ("Send call recap to Manmohit"). A task whose copy is something else to paste (a comment on a post,
 * a reply under it, a connection request) is not a message to them, so it is not recorded as one.
 */
function sentTask(task: Pick<HumanTask, "id" | "person" | "action" | "status" | "suggested_copy" | "url">): { channel: "email" | "linkedin" } | null {
  if (task.status !== "done" || !task.suggested_copy?.trim() || !task.person?.trim()) return null;
  const action = task.action.trim();
  if (!/^(send|email)\b/i.test(action)) return null;
  if (/\b(comment|post|posts|connect|connection|invite|invitation|like|endorse)\b/i.test(action)) return null;
  return { channel: /linkedin/i.test(action) || /linkedin\.com/i.test(task.url ?? "") ? "linkedin" : "email" };
}

const OUTCOME_NAME: Record<string, string> = { meeting: "Meeting", win: "Win", setback: "Setback", info: "Note" };

/**
 * What an event on the account adds to the graph, or null when it adds nothing. The time is the event's own.
 * - A reply, or the seller's own chat message (not one that only approves a suggestion), as a conversation.
 * - A task the seller marked done that was a message going out, as a message from the seller.
 * - An outcome Aberto recorded on the timeline: a meeting, win or setback is drawn; a plain fact (info) goes in as a note.
 * - The deal closing, as a note. The line from "you" to the company comes from the deal itself, not from this note.
 */
export function eventJob(e: Pick<LokiEvent, "seq" | "type" | "payload" | "created_at">, mission?: Pick<Mission, "company"> | null): PlannedJob<"episode"> | null {
  const day = shortDate(e.created_at);
  const text = String(e.payload.text ?? "").trim();
  if (e.type === "reply.demo" || e.type === "reply.linkedin") {
    if (!text) return null;
    const from = String(e.payload.from ?? "").trim() || "Someone at the account";
    const via = e.type === "reply.linkedin" ? "LinkedIn" : "email";
    return {
      kind: "episode",
      dedupeKey: `event:${e.seq}`,
      payload: { name: `Reply · ${day}`, body: `${from} replied by ${via} on ${day}.\n\n${text}`, kind: "reply", source_description: `reply: ${from} via ${via}`, reference_time: e.created_at },
    };
  }
  if (e.type === "seller.message") {
    if (!text || isBareApproval(text)) return null;
    return {
      kind: "episode",
      dedupeKey: `event:${e.seq}`,
      payload: { name: `Chat · ${day}`, body: `The seller told Aberto on ${day}.\n\n${text}`, kind: "seller_chat", source_description: "seller_chat: the seller", reference_time: e.created_at },
    };
  }
  if (e.type === "task.updated") {
    const task = e.payload.task as HumanTask | undefined;
    const sent = task ? sentTask(task) : null;
    if (!task || !sent) return null;
    return sentJob({ actionId: `task-${task.id}`, channel: sent.channel, recipient: task.person, body: task.suggested_copy ?? "", linkedinTouch: "message", at: new Date(e.created_at), sentBy: "seller" });
  }
  if (e.type === "timeline.outcome") {
    const kind = String(e.payload.kind ?? "info");
    const title = String(e.payload.title ?? "").trim().slice(0, 300);
    const detail = String(e.payload.detail ?? "").trim();
    const person = String(e.payload.person ?? "").trim();
    if (!title) return null;
    const drawn = kind === "meeting" || kind === "win" || kind === "setback";
    const header =
      kind === "meeting"
        ? `The seller had a meeting or call on ${day}${person ? ` with ${person}` : ""}${mission ? ` at ${mission.company}` : ""}.`
        : kind === "win"
          ? `The deal${mission ? ` with ${mission.company}` : ""} moved forward on ${day}.`
          : kind === "setback"
            ? `The deal${mission ? ` with ${mission.company}` : ""} hit a setback on ${day}.`
            : `Aberto noted on ${day}${mission ? `, about ${mission.company}` : ""}.`;
    return {
      kind: "episode",
      dedupeKey: `event:${e.seq}`,
      payload: {
        name: `${OUTCOME_NAME[kind] ?? "Note"} · ${day}`,
        body: `${header}\n\n${/[.!?]$/.test(title) ? title : `${title}.`}${detail ? ` ${detail}` : ""}`,
        kind: drawn ? "outcome" : "note",
        source_description: drawn ? `outcome: ${kind}: ${title}` : `note: ${title}`,
        reference_time: e.created_at,
      },
    };
  }
  if (e.type === "mission.closed") {
    const won = e.payload.outcome === "won";
    return {
      kind: "episode",
      dedupeKey: `event:${e.seq}`,
      payload: {
        name: `${won ? "Won" : "Lost"} · ${day}`,
        body: `The seller closed the deal${mission ? ` with ${mission.company}` : ""} on ${day}.\n\nThe deal was ${won ? "won" : "lost"}.`,
        kind: "note",
        source_description: `note: Deal ${won ? "won" : "lost"}`,
        reference_time: e.created_at,
      },
    };
  }
  return null;
}

/** The events the graph follows: replies, the seller's chat, tasks they finished, outcomes on the timeline, and the deal closing. */
export const GRAPH_EVENT_TYPES = ["reply.demo", "reply.linkedin", "seller.message", "task.updated", "timeline.outcome", "mission.closed"] as const;

/**
 * Follows the event table for what the graph takes in (GRAPH_EVENT_TYPES), however it was written (several routes append them) and across restarts.
 * The first time it runs it starts at the newest event, so history is left to the backfill script. Each pass reads everything up to the
 * newest event in one transaction, queues what it finds and moves the cursor, so nothing is missed or sent twice.
 */
export function tailEvents(now?: Date): number {
  const db = getDb();
  return db.transaction(() => {
    const max = (db.prepare("SELECT MAX(seq) AS s FROM event").get() as { s: number | null }).s ?? 0;
    const cur = db.prepare("SELECT seq FROM graph_cursor WHERE id=1").get() as { seq: number } | undefined;
    if (!cur) {
      db.prepare("INSERT INTO graph_cursor (id, seq) VALUES (1, ?)").run(max);
      return 0;
    }
    if (max <= cur.seq) return 0;
    const rows = db
      .prepare(`SELECT * FROM event WHERE seq>? AND seq<=? AND type IN (${GRAPH_EVENT_TYPES.map(() => "?").join(",")}) ORDER BY seq`)
      .all(cur.seq, max, ...GRAPH_EVENT_TYPES) as (Omit<LokiEvent, "payload" | "is_demo"> & { payload: string })[];
    let queued = 0;
    for (const r of rows) {
      const mission = getMission(r.mission_id);
      if (!mission) continue;
      const job = eventJob({ ...r, payload: JSON.parse(r.payload) }, mission);
      if (job) queued += queueJobs(r.mission_id, [job], now);
    }
    db.prepare("UPDATE graph_cursor SET seq=? WHERE id=1").run(max);
    return queued;
  })();
}
