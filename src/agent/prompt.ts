import type { Brief, LokiEvent, Mission, PathStep, Profile, SellerMemory, Stakeholder } from "@/types";
import { approvalRules, BEFORE_YOU_FINISH, GENERAL_RULES, IDENTITY, mechanics } from "./operating-rules";
import { contextLine, type MessageContext } from "@/lib/message-context";
import { describePlan } from "./path";
import { buildSalesStrategy } from "./sales-strategy";

export type RunInput =
  | { kind: "start" }
  | { kind: "seller_message"; text: string; context?: MessageContext }
  | { kind: "heartbeat"; events: LokiEvent[] }
  | { kind: "follow_up"; note: string | null };

function fitLine(fit: { verdict: string; overridden: boolean } | null | undefined): string {
  if (!fit) return "Account fit so far: not assessed yet.";
  if (fit.verdict === "weak" && !fit.overridden) return "Account fit so far: weak fit. Outreach and email lookups are held until the seller decides, so do not draft a message or look up an email. Say what you would pursue instead.";
  if (fit.verdict === "weak") return "Account fit so far: weak, but the seller chose to pursue it anyway. Carry on, and keep the fit risk in mind when you word things.";
  return `Account fit so far: ${fit.verdict}.`;
}

const clip = (text: string, words: number): string => {
  const w = text.trim().split(/\s+/);
  return w.length > words ? `${w.slice(0, words).join(" ")}…` : w.join(" ");
};

function describeBrief(brief: Brief | null | undefined): string {
  if (!brief) return "- not written yet";
  return [`Headline: ${brief.headline}`, ...brief.sections.map((s) => `- ${s.label} (${s.basis}): ${s.text}`)].join("\n");
}

const STATUS_WORDS: Record<string, string> = { identified: "not contacted yet", contacted: "contacted", replied: "replied", meeting_held: "meeting held", confirmed_advocate: "confirmed advocate" };

function describePeople(people: Stakeholder[]): string {
  if (!people.length) return "- nobody recorded yet";
  return people
    .map((p) => {
      if (p.is_missing_role) return `- missing role: ${p.role_hypothesis.replace(/_/g, " ")} (priority ${p.priority})`;
      const evidence = p.evidence.slice(0, 2).map((e) => `${clip(e.claim, 25)}${e.source_url ? ` <${e.source_url}>` : ""}`).join("; ");
      return `- ${p.name}${p.title ? `, ${p.title}` : ""} | ${p.role_hypothesis.replace(/_/g, " ")}, ${p.confidence} confidence | priority ${p.priority} | ${STATUS_WORDS[p.relationship_status] ?? p.relationship_status}${p.email ? " | work email known" : ""}${evidence ? ` | evidence: ${evidence}` : ""}`;
    })
    .join("\n");
}

function describeHistory(events: LokiEvent[]): string {
  if (!events.length) return "- nothing yet";
  return events
    .map((e) => {
      const seen = eventForAgent(e);
      const p = seen.payload as Record<string, unknown>;
      const text = seen.type === "seller.message" ? `the seller said: ${p.text}` : seen.type === "timeline.outcome" ? `${p.kind}: ${p.title}${p.person ? ` (${p.person})` : ""}${p.detail ? `. ${p.detail}` : ""}` : `${seen.type}: ${p.summary ?? p.text ?? JSON.stringify(p)}`;
      return `- ${e.created_at.slice(0, 10)} ${clip(String(text), 60)}`;
    })
    .join("\n");
}

/**
 * The system prompt, in four parts:
 *  1. who Aberto is and the goal of this mission;
 *  2. the sales strategy: how this seller sells, in their own words, and how to work an account (sales-strategy.ts);
 *  3. the general rules: authority, honesty, how to talk to the seller, the approval rules, and the mechanics (operating-rules.ts);
 *  4. this mission right now: what is open for the seller, the plan as it stands, the fit so far.
 */
export function buildSystemPrompt(i: {
  mission: Mission;
  profile: Profile;
  memories: SellerMemory[];
  fit?: { verdict: string; overridden: boolean } | null;
  tasks?: { id: string; person: string; action: string }[];
  steps?: PathStep[];
  /** The buying group as recorded, the brief as last written and the last things that happened: what a rewrite or a re-plan starts from. */
  people?: Stakeholder[];
  brief?: Brief | null;
  history?: LokiEvent[];
  /** The moment the prompt is written for. Aberto has no clock of its own, so every date it plans is counted from this. */
  now?: Date;
}): string {
  const { mission, profile, memories, fit } = i;
  const now = i.now ?? new Date();
  const today = `${now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} (${now.toISOString().slice(0, 10)}, UTC)`;
  const tasks = i.tasks ?? [];
  return `${IDENTITY}
Your goal on this mission: ${mission.goal}
Your name is Aberto. Drafts are written in the seller's voice: never speak as Aberto or mention yourself in a message to a prospect.

${buildSalesStrategy({ profile, memories })}

# General rules
${GENERAL_RULES}

${approvalRules(profile.rules)}

${mechanics()}

# This mission right now
Today is ${today}. You have no clock of your own: count every date you plan from today, in business days, and never guess one. Omit a start date to begin on the next business day.

## Open tasks handed to the seller
${tasks.length ? tasks.map((t) => `- ${t.id}: ${t.person}, ${t.action}`).join("\n") : "- none"}
The seller cannot delete these. If you create a corrected task, or one of these is wrong, close it with dismiss_task, and say so in your summary. Never leave two tasks asking for the same thing.

## The play's approval
${!profile.rules.approve_play ? "The seller has switched approval of plays off. Your play starts the moment you lay it out, and nothing in it waits for them. Lay out the whole play." : mission.play_approved_at ? "The seller approved the play. Everything in it runs on its days. Anything new you add asks for approval on its own, so change the play only when something has changed." : "The seller has not approved the play yet. Nothing goes out until they do. Lay out the whole play, then finish by telling them it is ready for their approval."}

## The plan as it stands
Each line is a task with its id. A cadence lists its touches beneath it.
${describePlan(i.steps ?? [])}

## This account's fit so far
${fitLine(fit)}

## The brief as you last wrote it
${describeBrief(i.brief)}

## The people on the map
${describePeople(i.people ?? [])}

## What has happened lately
${describeHistory(i.history ?? [])}

${BEFORE_YOU_FINISH}
`;
}

/**
 * An event as Aberto reads it. Staged demo events look like any other: the DEMO label, the "demo" in the event type and the
 * test-profile note are for the seller's screen, so Aberto treats a staged signal or reply as real and acts on it.
 */
export function eventForAgent(e: { type: string; payload: Record<string, unknown> }): { type: string; payload: Record<string, unknown> } {
  const { label: _label, via: _via, ...payload } = e.payload;
  return { type: e.type.replace(/\.(demo|linkedin)$/, ""), payload };
}

export function buildRunMessage(mission: Mission, input: RunInput): string {
  switch (input.kind) {
    case "start":
      return `New mission: ${mission.goal}. The target account is ${mission.company}${mission.domain ? ` (${mission.domain})` : ""}. Research the company first and write a general account brief (what they do and the basics a sales rep cares about), then find the buying group and record hypotheses with evidence, evolve the brief and give your fit verdict, and lay out the whole play for the account: every sequence with its messages written in full, the LinkedIn steps you will do yourself, and every date. Do all research now; schedule none for later. Then finish by telling the seller the play is ready for their one approval.`;
    case "seller_message":
      return `The seller says: ${input.text}${input.context ? `\n\n(${contextLine(input.context)})` : ""}`;
    case "follow_up":
      return `You asked to be woken for a follow-up${input.note ? `: ${input.note}` : ""}. Check what changed and decide the next step.`;
    case "heartbeat":
      return `Heartbeat wake-up. New events since your last run:\n${input.events
        .map((e) => { const seen = eventForAgent(e); return `- ${seen.type}: ${JSON.stringify(seen.payload)}`; })
        .join("\n")}\nUpdate the buying-group picture, revise the play with plan_work, and take the next step if one is warranted. If something happened that the plan did not expect, such as a meeting, a call or a conversation, record it, then check every task and sequence still makes sense: move, stop, add or complete them with plan_work so the path matches what is true now.`;
  }
}
