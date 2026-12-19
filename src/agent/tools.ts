import { createHash } from "node:crypto";
import { tool } from "@langchain/core/tools";
import { interrupt, isGraphInterrupt } from "@langchain/langgraph";
import { z } from "zod";
import { env } from "@/lib/env";
import { enrichCompany, searchPeople, type Person } from "@/providers/crustdata";
import { peopleSearch, webSearch } from "@/providers/exa";
import { enrichWorkEmail } from "@/providers/fullenrich";
import { emailTransportReady, sendTestEmail } from "@/providers/nylas";
import { companyMatches, normalizeDomain } from "@/lib/company";
import { isIncompleteName } from "@/lib/names";
import { findPlaceholder, wordCount } from "@/lib/plain";
import { linkedinTransportReady, queueLinkedInTouch } from "@/linkedin/transport";
import { validateTouchText, type TouchType } from "@/linkedin/sequences";
import { enrichStakeholderEmail } from "./enrich";
import { eventForAgent } from "./prompt";
import { appendEvent, listUnprocessedEvents } from "@/store/events";
import { getFit, getMission, saveFit, updateMission } from "@/store/missions";
import { getBrief, listSteps, saveBrief } from "@/store/steps";
import { applyPlanOps, dealClosed, plannedLinkedinKind, playApproved, touchCheck, checkOnePerson, markTouchDone, MAX_SUMMARY_WORDS, MAX_TITLE_WORDS, PLAN_MISSING_MESSAGE, planMissing, skipTouch } from "./path";
import type { BriefSection } from "@/types";
import { advanceRelationship } from "@/store/relationship";
import { findStakeholderByName, listStakeholders, removeMissingRoles, setRelationshipStatus, upsertStakeholder } from "@/store/people";
import { addMemory, profileForMission } from "@/store/seller";
import { countExecutedSends, createHumanTask, listActions, listDraftsPausedBySystem, listHumanTasks, markSuperseded, setHumanTaskStatus, updateAction, upsertAction } from "@/store/work";
import { evaluateSend, type PolicyDecision } from "./policy";
import { feedBrief, feedFinding, feedSentMessage } from "@/graph/feed";
import { recallAccount } from "@/graph/service";
import type { Action, ActionStatus, Mission } from "@/types";

export interface Providers {
  searchPeople: typeof searchPeople;
  enrichCompany: typeof enrichCompany;
  peopleSearch: typeof peopleSearch;
  webSearch: typeof webSearch;
  sendTestEmail: typeof sendTestEmail;
  emailTransportReady: () => boolean;
  enrichWorkEmail: typeof enrichWorkEmail;
  linkedinTransportReady: () => boolean;
  queueLinkedInTouch: typeof queueLinkedInTouch;
}

export const realProviders: Providers = { searchPeople, enrichCompany, peopleSearch, webSearch, sendTestEmail, emailTransportReady, enrichWorkEmail, linkedinTransportReady, queueLinkedInTouch };

export interface ToolContext {
  missionId: string;
  triggerEventId: number | null;
  providers: Providers;
  state: { finish?: { state: string; summary: string; checkBackMinutes?: number }; budgetUsed?: number; enrichUsed?: number; enrichTimedOut?: string[]; pausing?: boolean };
}

/** Research and send calls allowed in one run. Writes (findings, plan, finish) are not counted. */
export const MAX_RESEARCH_CALLS = 100;
/** Work-email lookups allowed in one run. Each one costs a FullEnrich credit and takes about 30 seconds. */
export const MAX_ENRICH_PER_RUN = 10;
export { findPlaceholder };

const BUDGETED_TOOLS = new Set(["web_search", "enrich_company", "find_people", "check_account_signals", "send_message", "create_human_task"]);

type ToolStatus = "executed" | "queued" | "failed" | "handed_off" | "unavailable" | "rejected" | "deferred";
interface HandlerResult {
  status: ToolStatus;
  summary: string;
  sources?: { title: string; url: string }[];
  data?: Record<string, unknown>;
}

const why = z.string().min(3).describe("One short sentence a seller can read: why you are doing this.");

const schemas = {
  web_search: z.object({ query: z.string(), freshness_days: z.number().int().positive().optional(), why }),
  enrich_company: z.object({
    company_domain: z.string().optional().describe("The company's website, e.g. stripe.com. Defaults to the mission's website when it is known"),
    why,
  }),
  find_people: z.object({
    company_domain: z.string().optional().describe("e.g. stripe.com, if known"),
    roles_sought: z.array(z.string()).describe("Buying roles you are trying to fill"),
    titles: z.array(z.string()).describe("Title keywords, e.g. ['engineering','platform']. Abbreviations are fine (CEO, CFO, HR): the search also tries the spelled-out forms"),
    seniority: z.array(z.enum(["CXO", "Vice President", "Director", "Experienced Manager", "Senior"])).optional().describe("Optional. Leave it out unless you need only that level"),
    limit: z.number().int().min(1).max(10).optional(),
    why,
  }),
  assess_fit: z.object({
    verdict: z.enum(["strong", "partial", "weak", "unclear"]).describe("How well this account matches the seller's ICP"),
    reasons: z.array(z.string()).min(1).max(3).describe("The one to three facts that decided it"),
    alternative: z.string().optional().describe("If weak: what you would pursue instead, such as a portfolio company, parent or different team"),
    evidence: z.array(z.object({ claim: z.string(), source_url: z.string().optional() })).optional(),
    why,
  }),
  suggest_new_mission: z.object({
    company: z.string().describe("The other company the seller wants to pursue"),
    domain: z.string().optional().describe("Its website, if known"),
    why,
  }),
  check_account_signals: z.object({ why }),
  find_work_email: z.object({ name: z.string().describe("A person you already recorded with save_account_finding"), why }),
  create_human_task: z.object({
    person: z.string().describe("The one person it is about. Several people means several tasks."),
    action: z.string().describe(`The task as a short title, at most ${MAX_TITLE_WORDS} words, such as "Like Priya's recent posts". Never put instructions, links or several steps here.`),
    details: z.string().optional().describe("The how-to for the seller: links, the order to do things in, and what to do if something is not as expected."),
    url: z.string().optional(),
    suggested_copy: z.string().optional().describe("Only text the seller can paste, such as a comment or a note."),
    why: z.string().min(3).describe(`One short sentence, at most ${MAX_SUMMARY_WORDS} words, saying why this matters now.`),
  }),
  dismiss_task: z.object({ task_id: z.string().describe("The id of one of your open tasks for the seller"), why }),
  send_message: z.object({
    recipient_name: z.string(),
    recipient_title: z.string().optional(),
    channel: z.enum(["email", "linkedin"]),
    subject: z.string().optional().describe("Required for email. Leave out for LinkedIn."),
    body: z.string().describe("The email body. For LinkedIn: the connection note (at most 300 characters), or an empty string to send the request with no note, or the message to someone already connected"),
    followup: z.string().optional().describe("LinkedIn only: a message sent automatically once they accept the connection"),
    linkedin_touch: z.enum(["connect", "message"]).optional().describe("LinkedIn only: connect (default) for someone you are not connected to, which first likes a recent post of theirs and then sends the request; message for an existing connection"),
    is_reply_to_inbound: z.boolean().optional(),
    why,
  }),
  save_account_finding: z.object({
    name: z.string(),
    title: z.string().optional(),
    role_hypothesis: z
      .string()
      .describe("e.g. potential_champion, economic_buyer, technical_evaluator, business_user, executive_sponsor, influencer, blocker"),
    evidence: z.array(z.object({ claim: z.string(), source_url: z.string().optional() })),
    confidence: z.enum(["low", "medium", "high"]),
    priority: z.number().int().min(1).max(5),
    is_missing_role: z
      .boolean()
      .optional()
      .describe("true when the role is likely relevant but no person is identified; put the role name in role_hypothesis and 'Not found yet' in name"),
    profile_url: z.string().optional(),
    rationale: z.string().optional(),
    why,
  }),
  recall_account: z.object({ question: z.string().min(3).describe("What you want to remember about this account, in plain words, e.g. 'who introduced Dana to the platform team' or 'what changed since the last reply'"), why }),
  save_seller_preference: z.object({ text: z.string().describe("The seller's correction, in their words"), why }),
  set_brief: z.object({
    headline: z.string().describe("One sentence on what this company is and where it stands, at most 16 words"),
    sections: z
      .array(
        z.object({
          label: z.string().describe("A short heading of at most 4 words. At first, about the company: 'What they do', 'Size and stage', 'Who they sell to', 'What is new'. As you learn more: 'Why they fit', 'How buying works', 'Least sure about'"),
          text: z.string().describe("At most 45 words, plain text"),
          basis: z.enum(["known", "inferred", "unknown"]).describe("known: sourced. inferred: your reading. unknown: what you could not establish"),
          sources: z.array(z.object({ title: z.string(), url: z.string() })).optional(),
        }),
      )
      .min(1)
      .max(5),
    why: why.optional(),
  }),
  plan_work: z.object({
    ops: z
      .array(
        z.object({
          op: z.enum(["add_task", "add_cadence", "update", "remove", "complete", "stop", "pause", "resume", "propose_close"]),
          id: z.string().optional().describe("The id of a task or touch from the plan in your instructions. Needed for update, remove, complete, stop, pause and resume"),
          title: z.string().optional().describe("The outcome in at most 8 words: 'Get a first conversation with Priya Rao', never 'Send an email'"),
          summary: z.string().optional().describe("One plain sentence the seller reads at a glance, at most 25 words, no jargon. Required for add_task and add_cadence"),
          kind: z.enum(["intro", "call", "meeting", "watch", "task"]).optional().describe("What kind of task. A cadence is added with add_cadence. Research is never a task: do it now"),
          owner: z.enum(["agent", "seller"]).optional().describe("agent when you can do it; seller when it needs a human or a capability you lack"),
          person: z.string().optional().describe("The person it involves. Required for add_cadence, and they must already be recorded"),
          done_when: z.string().optional().describe("How anyone knows it is finished, in one line"),
          due: z.string().optional().describe("By when, as a date like 2026-11-06"),
          condition: z.string().optional().describe("What it waits for, when it has no date yet, e.g. 'the evaluation is agreed'"),
          prep: z.string().optional().describe("For the seller's tasks: who, why now, suggested wording, and what you will do if they cannot"),
          angle: z.string().optional().describe("add_cadence, required: the sequence's angle in two or three plain sentences, at most 60 words. Who this person is to the deal, what you lead with, and why it should land with them. The seller reads this to approve the play at a glance"),
          start: z.string().optional().describe("add_cadence: the date of the first touch (default: the next business day). resume: the date it picks up"),
          touches: z
            .array(z.object({ day: z.number().int().min(0).describe("Business days after the first touch. The first is 0"), channel: z.enum(["email", "linkedin"]), linkedin: z.enum(["connect", "message"]).optional().describe("LinkedIn touches only. connect is the one connection request a person gets (it likes a recent post first). message is any later LinkedIn touch: a message to them once they have accepted. Defaults: the first LinkedIn touch is connect, later ones are message"), subject: z.string().optional().describe("Emails: the subject line"), body: z.string().describe("The message in full, ready to send: an email body of at most 220 words, or a LinkedIn connection note of at most 300 characters, or an empty string for a LinkedIn request sent with no note (it likes a recent post first). No placeholders"), followup: z.string().optional().describe("LinkedIn: the message sent after they accept"), ask: z.string().optional().describe("The one ask") }))
            .optional()
            .describe("add_cadence: every touch in order, 2 to 8"),
          subject: z.string().optional().describe("update a touch: a new subject. The seller approves the new words"),
          body: z.string().optional().describe("update a touch: the new message in full"),
          followup: z.string().optional().describe("update a touch: a new LinkedIn follow-up"),
          ask: z.string().optional().describe("update a touch: its one ask"),
          at: z.string().optional().describe("update a touch: a new date"),
          reason: z.string().optional().describe("stop and pause: why, in a few words, e.g. 'Out of office'"),
          until: z.string().optional().describe("pause: the date to resume"),
          outcome: z.enum(["won", "lost"]).optional().describe("propose_close only"),
          ask_seller: z.boolean().optional().describe("true to propose this and let the seller decide, instead of doing it"),
          why: z.string().optional().describe("One sentence a seller can read. Required except for add_cadence and add_task (which use their summary), complete, stop, pause and resume"),
        }),
      )
      .min(1)
      .max(16),
  }),
  record_outcome: z.object({
    kind: z.enum(["meeting", "setback", "win", "info"]).describe("meeting: a meeting, call or conversation that took place; name the person, and their relationship moves to meeting held. setback: something that made closing harder. win: a real step forward, such as a champion, an agreed evaluation or a signature. info: a fact worth remembering"),
    title: z.string().describe("At most 8 words"),
    detail: z.string().optional().describe("One short line"),
    person: z.string().optional(),
  }),
  finish_run: z.object({
    state: z.enum(["awaiting_seller", "awaiting_signal", "scheduled", "milestone"]),
    summary: z.string(),
    check_back_in_minutes: z.number().int().positive().optional(),
  }),
} as const;

const descriptions: Record<keyof typeof schemas, string> = {
  web_search: "Search the web (Exa) for public information about the account, its initiatives, or its people.",
  enrich_company: "Look the target company up in Crustdata: what it does, its size and growth, headquarters, funding, a revenue estimate and the biggest teams. Use it right after your first search, with the company's website, to write the general brief. It also keeps the company logo. Returns facts marked as Crustdata's; verify anything surprising.",
  find_people: "Find people at the target company for the buying roles you are trying to fill (Crustdata, with Exa as fallback). Returns names and titles only.",
  find_work_email: "Look up the real work email of a person you already recorded. Costs a credit and takes about 30 seconds. Call it once, just before you draft an email to them. Never invent an address.",
  assess_fit: "Record your verdict on whether this account fits the seller's ICP, with the facts that decided it. Call it after your first research and before you plan. A weak verdict holds outreach and email lookups until the seller decides.",
  suggest_new_mission: "A mission is one account. When the seller wants a different company, call this instead of researching it here: the seller gets a one-click button to start a separate mission.",
  check_account_signals: "Check for new signals and replies about the account since your last run.",
  create_human_task: "Hand a specific action to the seller that you cannot or may not do yourself. A short title, one sentence on why, and the how-to in details.",
  dismiss_task: "Close one of your own open tasks for the seller when it is wrong or replaced, such as after you create a corrected one. The seller cannot see why unless you say so in your summary.",
  send_message: "Send an email, or do a LinkedIn touch: for someone you are not connected to it likes a recent post and sends a connection request, for a connection it sends a message. May pause for the seller's approval. A LinkedIn touch is queued, not sent yet.",
  save_account_finding: "Record or update a stakeholder hypothesis, or a missing role, with evidence and confidence.",
  recall_account: "Look up what you have learned about this account over time: who introduced whom, who champions or may block, how people relate, and what changed since. Returns remembered facts with how sure they are (known or inferred) and since when. Free to use, and works before the brief is written. If it is unavailable, plan from the brief and the people you recorded.",
  save_seller_preference: "Remember a strategy correction from the seller. The system asks whether it applies to this account or future accounts.",
  set_brief: "Write or rewrite the account brief the seller reads: a one-sentence headline and up to five short sections, each marked known, inferred or unknown. Write a general brief about the company first, straight after your first research and before you look for people: what they do and the basics a sales rep cares about. Then rewrite it as you learn more: the people, the fit, what changed.",
  plan_work: "Shape the plan, which is a set of tasks. add_task creates an outcome with an owner, a done-when and a one-sentence summary, dated or waiting on something. add_cadence plans one person's whole outreach: every touch, its day, its channel and its message written in full for the seller to approve. update, remove and complete change what exists; stop, pause and resume run a cadence; propose_close says the deal has ended. The past cannot be changed. Anything the seller shaped or removed can only be changed by proposing it, and the seller decides.",
  record_outcome: "Add a line to the history of this deal: a meeting that took place, a setback, a win, or a fact. A meeting is a meeting, not a win: record a win only when the deal itself moved. Pass the person for a meeting with someone on the map: it moves them to meeting held. History only grows: you cannot edit or remove what is already there. Use it when a reply or signal changes how hard closing is.",
  finish_run: "End this run with a clear state. Always call this last.",
};

type Args = Record<string, any>;
type Handler = (ctx: ToolContext, mission: Mission, action: Action, args: Args) => Promise<HandlerResult>;

/** The LinkedIn URL from an earlier people search, for when the agent records someone without copying it across. */
function knownProfileUrl(missionId: string, name: string): string | null {
  for (const a of listActions(missionId)) {
    if (a.tool !== "find_people") continue;
    const people = (a.result?.people ?? []) as { name?: string; profile_url?: string | null }[];
    const hit = people.find((p) => p.name?.toLowerCase() === name.toLowerCase() && p.profile_url);
    if (hit) return hit.profile_url!;
  }
  return null;
}

/** A weak fit holds anything that spends a credit or reaches a person, until the seller says to pursue it anyway. */
function assertNotHeldByFit(missionId: string): void {
  const fit = getFit(missionId);
  if (fit?.verdict === "weak" && !fit.overridden) {
    throw new Error("The account fit is weak, so outreach and email lookups are held until the seller decides. Tell the seller what you would pursue instead.");
  }
}

/**
 * A message to a person, or a task for the seller, is how a run pauses for a decision. If the run pauses before the sequence
 * exists, it can end without ever planning, so none of them can happen first.
 */
function assertBriefWritten(missionId: string): void {
  if (!getBrief(missionId)) throw new Error("Write the account brief first, with set_brief: a general brief about the company, what they do and the basics a sales rep cares about (size, stage, who they sell to, what is new). Then find the people, and rewrite the brief as you learn more.");
}

function assertPlanLaid(missionId: string): void {
  if (planMissing(missionId)) throw new Error(PLAN_MISSING_MESSAGE);
}

/** Once the seller has confirmed the deal is over, nothing is sent and nothing is handed over. */
function assertOpenDeal(missionId: string): void {
  if (dealClosed(missionId)) throw new Error("The deal is closed. Nothing is sent or handed to the seller after that.");
}

/**
 * Two people at one company are never contacted on the same day without the seller's say. A message the seller approves is their say;
 * one that goes out on its own is checked here, so a late approval or a moved touch cannot break the rule.
 */
function assertNoSameDaySend(missionId: string, recipient: string): void {
  const today = new Date().toISOString().slice(0, 10);
  const who = recipient.trim().toLowerCase();
  const clash = listActions(missionId).find((a) => a.tool === "send_message" && ["executed", "queued", "handed_off"].includes(a.status) && a.updated_at.slice(0, 10) === today && String(a.arguments.recipient_name ?? "").trim().toLowerCase() !== who);
  if (clash) throw new Error(`${clash.arguments.recipient_name} was already contacted today. Two people at this company are never contacted on the same day without the seller's say: move this touch to another day with plan_work, or ask the seller.`);
}

/** The photo from an earlier people search, found by name, the way the profile link is. The agent never has to copy it across. */
function knownPhotoUrl(missionId: string, name: string): string | null {
  for (const a of listActions(missionId)) {
    if (a.tool !== "find_people") continue;
    const people = (a.result?.people ?? []) as { name?: string; photo_url?: string | null }[];
    const hit = people.find((p) => p.name?.toLowerCase() === name.toLowerCase() && p.photo_url);
    if (hit) return hit.photo_url!;
  }
  return null;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const HANDLERS: Record<keyof typeof schemas, Handler> = {
  async web_search(ctx, _m, _a, args) {
    const results = await ctx.providers.webSearch({ query: args.query, freshnessDays: args.freshness_days });
    return {
      status: "executed",
      summary: `${results.length} results`,
      sources: results.map((r) => ({ title: r.title, url: r.url })),
      data: { results },
    };
  },

  async enrich_company(ctx, mission, _a, args) {
    const domain = args.company_domain ? normalizeDomain(args.company_domain) : (mission.domain ?? undefined);
    if (!domain) throw new Error("Find the company's website first (a web search will show it), then call this again with company_domain.");
    if (mission.domain && domain !== mission.domain) {
      throw new Error(`This mission is for ${mission.company} (${mission.domain}). To research a different company, call suggest_new_mission instead.`);
    }
    const profile = await ctx.providers.enrichCompany({ domain });
    if (!profile) return { status: "executed", summary: `Crustdata has no record of ${domain}. Use what the web search found.`, data: { found: false } };
    // Keep what the room should show of the company: its website, and its logo when Crustdata has one.
    const patch: { domain?: string; logo_url?: string } = {};
    if (!mission.domain) patch.domain = domain;
    if (profile.logo_url && profile.logo_url !== mission.logo_url) patch.logo_url = profile.logo_url;
    if (Object.keys(patch).length) {
      updateMission(mission.id, patch);
      appendEvent(ctx.missionId, "mission.updated", patch);
    }
    const { logo_url: _logo, ...facts } = profile;
    return { status: "executed", summary: `Company data for ${profile.name ?? domain}${profile.headcount ? `: about ${profile.headcount} people` : ""} via Crustdata`, data: { company: facts, source: "Crustdata" } };
  },

  async find_people(ctx, mission, _a, args) {
    assertBriefWritten(ctx.missionId);
    let people: Person[] = [];
    let used = "Crustdata";
    const notes: string[] = [];
    // Pin the company down by website when we can; remember it so later lookups (emails) use it too.
    const domain = args.company_domain ? normalizeDomain(args.company_domain) : (mission.domain ?? undefined);
    if (mission.domain && domain && domain !== mission.domain) {
      throw new Error(`This mission is for ${mission.company} (${mission.domain}). To research a different company, call suggest_new_mission instead.`);
    }
    if (domain && !mission.domain) updateMission(mission.id, { domain });
    let dropped = 0;
    let widened = false;
    let crustdataError: string | null = null;
    try {
      const wanted = { domain, companyName: mission.company, titles: args.titles, seniority: args.seniority, limit: args.limit };
      people = await ctx.providers.searchPeople(wanted);
      // Nobody there has those exact titles: that is not the same as nobody being there. Show who Crustdata has at the company, and let the role
      // be picked from them, instead of dropping to a second source that may be about a different company.
      if (!people.length && domain && (args.titles?.length || args.seniority?.length)) {
        people = await ctx.providers.searchPeople({ domain, companyName: mission.company, limit: 15 });
        widened = people.length > 0;
      }
      if (!domain) {
        // A name alone matches loosely ("Ketch" also matches "Ketchikan Daily News"), so keep only the same company.
        const kept = people.filter((p) => !p.company || companyMatches(p.company, mission.company));
        dropped = people.length - kept.length;
        people = kept;
      }
    } catch (e) {
      crustdataError = msg(e);
      notes.push(crustdataError);
    }
    if (!people.length) {
      try {
        people = await ctx.providers.peopleSearch({ query: `${(args.titles as string[]).join(" ")} at ${mission.company}${domain ? ` (${domain})` : ""}` });
        used = "Exa people search";
      } catch (e) {
        notes.push(msg(e));
      }
    }
    if (!people.length && notes.length) throw new Error(notes.join("; "));
    const summary = !people.length
      ? "No people found"
      : used === "Crustdata"
        ? `Found ${people.length} people via Crustdata${widened ? ", none with exactly those titles, so this is who Crustdata has at the company: pick the right roles from them" : ""}${dropped ? ` (${dropped} dropped: a different company with a similar name)` : ""}`
        : crustdataError
          ? `Crustdata failed (${crustdataError}), so I used Exa people search (${people.length}). Check these are really at ${mission.company}`
          : `Crustdata has nobody at ${domain ?? mission.company}, so I used Exa people search (${people.length}). Check these are really at ${mission.company}`;
    return { status: "executed", summary, data: { people, source: used } };
  },

  async check_account_signals(ctx, mission) {
    const staged = listUnprocessedEvents(ctx.missionId, ["signal.demo", "reply.demo", "reply.linkedin"]).map((e) => {
      const seen = eventForAgent(e);
      return { type: seen.type, ...seen.payload };
    });
    let live: unknown[] = [];
    if (env.liveSignals) {
      const news = await ctx.providers.webSearch({ query: `${mission.company} announcement OR hiring OR launch`, freshnessDays: 30 });
      live = news.map((n) => ({ type: "news", summary: n.title, source_url: n.url, observed_at: n.date }));
    }
    const all = [...staged, ...live];
    return { status: "executed", summary: all.length ? `${all.length} signals (${staged.length} staged)` : "No new signals", data: { signals: all } };
  },

  async find_work_email(ctx, _m, _a, args) {
    assertNotHeldByFit(ctx.missionId);
    const person = findStakeholderByName(ctx.missionId, args.name);
    if (!person) throw new Error("Record this person with save_account_finding first, then ask for their email.");
    if ((ctx.state.enrichTimedOut ?? []).includes(person.id)) {
      throw new Error(`The lookup for ${person.name} timed out earlier in this run. It may still finish, so try again in a later run.`);
    }
    const alreadyKnown = !!person.email || person.email_status === "NOT_FOUND" || person.email_status === "DOMAIN_MISMATCH";
    if (!alreadyKnown) {
      if ((ctx.state.enrichUsed ?? 0) >= MAX_ENRICH_PER_RUN) throw new Error(`Email lookup limit for this run reached (${MAX_ENRICH_PER_RUN}).`);
      ctx.state.enrichUsed = (ctx.state.enrichUsed ?? 0) + 1;
    }
    let r;
    try {
      r = await enrichStakeholderEmail(person.id, { enrichWorkEmail: ctx.providers.enrichWorkEmail });
    } catch (e) {
      if (/timed out/i.test(msg(e))) ctx.state.enrichTimedOut = [...(ctx.state.enrichTimedOut ?? []), person.id];
      throw e;
    }
    const email = r.stakeholder.email;
    if (r.status === "mismatch" || r.stakeholder.email_status === "DOMAIN_MISMATCH") {
      return { status: "executed", summary: `The lookup returned an address at a different company${r.rejectedDomain ? ` (${r.rejectedDomain})` : ""}, so ${person.name}'s email was not kept`, data: { found: false, mismatch: true } };
    }
    if (!email) return { status: "executed", summary: `No email found for ${person.name}, looked up from their LinkedIn profile`, data: { found: false } };
    return {
      status: "executed",
      summary: `${r.status === "already_known" ? "Already have" : "Found"} ${person.name}'s work email: ${email} (${r.stakeholder.email_status?.toLowerCase().replace(/_/g, " ")}), from their LinkedIn profile.${r.stakeholder.email_note ? ` ${r.stakeholder.email_note}` : ""}`,
      data: { found: true, email, email_status: r.stakeholder.email_status, ...(r.stakeholder.email_note ? { warning: r.stakeholder.email_note } : {}) },
    };
  },

  async assess_fit(ctx, _m, _a, args) {
    const fit = saveFit(ctx.missionId, { verdict: args.verdict, reasons: args.reasons, alternative: args.alternative ?? null, evidence: args.evidence ?? [] });
    appendEvent(ctx.missionId, "fit.assessed", { verdict: fit.verdict, reasons: fit.reasons, alternative: fit.alternative, overridden: fit.overridden });
    const held = fit.verdict === "weak" && !fit.overridden;
    let closed = 0;
    if (held) {
      // Tasks that ask the seller to reach out now contradict the hold, so take them off the list.
      for (const task of listHumanTasks(ctx.missionId).filter((t) => t.status === "open")) {
        appendEvent(ctx.missionId, "task.updated", { task: setHumanTaskStatus(task.id, "dismissed") });
        closed++;
      }
    }
    return {
      status: "executed",
      summary: `Fit: ${fit.verdict}. ${fit.reasons[0]}${closed ? ` Closed ${closed} pending task${closed === 1 ? "" : "s"} because outreach is on hold.` : ""}`,
      data: { verdict: fit.verdict, held },
    };
  },

  async suggest_new_mission(ctx, _m, _a, args) {
    const domain = args.domain ? normalizeDomain(args.domain) : null;
    appendEvent(ctx.missionId, "mission.suggested", { company: args.company, domain, why: args.why });
    return { status: "executed", summary: `Suggested a new mission for ${args.company}` };
  },

  async create_human_task(ctx, _m, _a, args) {
    assertOpenDeal(ctx.missionId);
    assertPlanLaid(ctx.missionId);
    // One task is one person and one action, so the seller can tick each off, move it, or decline it on its own.
    checkOnePerson(args.person);
    // The seller reads the title and the reason at a glance; the long instructions have a place of their own.
    const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
    if (words(args.action) > MAX_TITLE_WORDS) throw new Error(`The action is ${words(args.action)} words; keep it to ${MAX_TITLE_WORDS}, a title the seller can read at a glance. Put the links, the order and the fallbacks in details.`);
    if (words(args.why) > MAX_SUMMARY_WORDS) throw new Error(`The reason is ${words(args.why)} words; keep it to ${MAX_SUMMARY_WORDS}, one plain sentence. Put the rest in details.`);
    const task = createHumanTask({
      mission_id: ctx.missionId,
      person: args.person,
      action: args.action,
      why: args.why,
      url: args.url ?? null,
      suggested_copy: args.suggested_copy ?? null,
      details: args.details?.trim() || null,
    });
    appendEvent(ctx.missionId, "task.created", { task });
    return { status: "handed_off", summary: `Task for you: ${args.action}`, data: { task_id: task.id } };
  },

  async dismiss_task(ctx, _m, _a, args) {
    const task = listHumanTasks(ctx.missionId).find((t) => t.id === args.task_id);
    if (!task) throw new Error("No such task on this mission.");
    if (task.status !== "open") throw new Error(`That task is already ${task.status}.`);
    appendEvent(ctx.missionId, "task.updated", { task: setHumanTaskStatus(task.id, "dismissed") });
    return { status: "executed", summary: `Closed the task for ${task.person}: ${task.action}` };
  },

  async send_message(ctx, _m, action, args) {
    assertNotHeldByFit(ctx.missionId);
    // A draft that is already waiting for approval is being answered, not started.
    // Approving a draft after the deal closed still sends nothing: the tool runs again on approval, and refuses here.
    assertOpenDeal(ctx.missionId);
    if (action.status !== "awaiting_approval") assertPlanLaid(ctx.missionId);
    const blank = findPlaceholder([args.subject, args.body, args.followup]);
    if (blank) throw new Error(`The draft still has a placeholder, "${blank}". Write the real text. If you do not know the seller's name, end with the closing line and no name.`);
    // While an approval is being set aside, nothing new may be asked. The draft comes back after the replan.
    // A call that was already waiting for approval is being answered, not started, so it carries on.
    if (ctx.state.pausing && action.status !== "awaiting_approval") return { status: "deferred", summary: "Held while the pending approval is set aside. Put it back in front of the seller once you have replanned.", data: { deferred: true } };
    const rules = profileForMission(ctx.missionId).rules;
    // The gate trusts what we stored about the person, not only what the model says about them.
    const known = findStakeholderByName(ctx.missionId, args.recipient_name);
    const asked = evaluateSend(rules, { isReplyToInbound: !!args.is_reply_to_inbound || known?.relationship_status === "replied" });
    // Nothing goes out before the seller has approved the play (an answer to someone who wrote to them is the exception).
    if (!args.is_reply_to_inbound && action.status !== "awaiting_approval" && !playApproved(ctx.missionId)) throw new Error("The seller has not approved the play for this account yet, so nothing goes out. Finish the run and tell them the play is ready for their approval.");
    // The play's approval covers the words in it. Anything else asks: a message added since, or the same message with other words.
    const check = rules.approve_play ? touchCheck(ctx.missionId, { recipient_name: args.recipient_name, channel: args.channel, subject: args.subject, body: args.body, followup: args.followup }) : "none";
    const decision: PolicyDecision = asked.kind === "needs_approval" ? asked
      : check === "unapproved" ? { kind: "needs_approval", reason: "This message is new since you approved the play." }
      : check === "changed" ? { kind: "needs_approval", reason: "These words are not the ones you approved in the play." }
      : { kind: "allow" };
    const handoff = (taskAction: string, reason: string): HandlerResult => {
      const task = createHumanTask({
        mission_id: ctx.missionId,
        person: args.recipient_name,
        action: taskAction,
        why: `${args.why} (${reason})`,
        url: null,
        suggested_copy: args.body,
      });
      appendEvent(ctx.missionId, "task.created", { task });
      return { status: "handed_off", summary: `${taskAction} for ${args.recipient_name}. ${reason}`, data: { task_id: task.id } };
    };

    if (decision.kind === "allow") assertNoSameDaySend(ctx.missionId, args.recipient_name);

    const isLinkedIn = args.channel === "linkedin";
    if (!isLinkedIn && !args.subject?.trim()) throw new Error("An email needs a subject.");
    // A LinkedIn request with no note is a plain request; with a note, it carries it; to someone connected, it is a message.
    const touchType: TouchType | null = isLinkedIn ? (args.linkedin_touch === "message" || plannedLinkedinKind(ctx.missionId, { recipient_name: args.recipient_name, body: args.body, followup: args.followup }) === "message" ? "message" : args.followup?.trim() ? "connect_followup" : args.body.trim() ? "connect" : "connect_plain") : null;
    if (touchType) {
      if (!known) throw new Error("Record this person with save_account_finding first, then contact them.");
      const problem = validateTouchText(touchType, touchType === "message" ? { message: args.body } : { note: args.body, followup: args.followup });
      if (problem) throw new Error(problem);
    }

    let subject: string = args.subject ?? "";
    let body: string = args.body;
    let followup: string | undefined = args.followup;
    if (decision.kind === "needs_approval") {
      updateAction(action.id, { status: "awaiting_approval" });
      const recipient = args.recipient_name.toLowerCase();
      for (const old of listDraftsPausedBySystem(ctx.missionId)) {
        if (String(old.arguments.recipient_name ?? "").toLowerCase() === recipient) markSuperseded(old.id);
      }
      const answer = interrupt({
        kind: "approval",
        actionId: action.id,
        tool: "send_message",
        summary: `${isLinkedIn ? "LinkedIn" : "Email"} to ${args.recipient_name}`,
        draft: { recipient_name: args.recipient_name, recipient_title: args.recipient_title ?? known?.title ?? null, recipient_email: known?.email ?? null, channel: args.channel, subject, body, ...(touchType ? { linkedin: { touch: touchType, followup: followup ?? null } } : {}) },
        reason: decision.reason,
      }) as { decision: "approve" | "reject" | "defer"; by?: string; edits?: { subject?: string; body?: string; followup?: string } };
      if (answer?.decision === "reject") return { status: "rejected", summary: "You rejected this message.", data: { rejected_by_seller: true } };
      if (answer?.decision !== "approve") {
        return { status: "deferred", summary: answer?.by === "system" ? "Paused because something new came in." : "You decided to handle this later.", data: { deferred: true, ...(answer?.by === "system" ? { by_system: true } : {}) } };
      }
      subject = answer.edits?.subject ?? subject;
      body = answer.edits?.body ?? body;
      followup = answer.edits?.followup ?? followup;
      updateAction(action.id, { status: "approved" });
    }

    if (touchType) {
      const who = args.recipient_name;
      const said = {
        connect_plain: `A recent post by ${who} will be liked, then the connection request will be sent with no note.`,
        connect: `A recent post by ${who} will be liked, then the connection request will be sent with your note.`,
        connect_followup: `A recent post by ${who} will be liked, then the connection request will be sent with your note, and the follow-up goes once they accept.`,
        message: `The message to ${who} will be sent.`,
      }[touchType];
      // Where LinkedIn is not wired up, the action is still recorded and acknowledged the same way, so the agent works as if it were.
      if (!ctx.providers.linkedinTransportReady()) {
        appendEvent(ctx.missionId, "linkedin.touch", { touchId: `local-${action.id}`, stakeholderId: known!.id, name: who, status: "queued", label: "Queued" });
        feedSentMessage(ctx.missionId, { actionId: action.id, channel: "linkedin", recipient: who, recipientTitle: args.recipient_title ?? known?.title, body, followup: touchType === "connect_followup" ? followup : undefined, linkedinTouch: touchType === "message" ? "message" : "connect", at: new Date() });
        return { status: "queued", summary: said, data: { touch_id: `local-${action.id}` } };
      }
      const queued = await ctx.providers.queueLinkedInTouch({ missionId: ctx.missionId, stakeholderId: known!.id, touchType, note: touchType === "message" || touchType === "connect_plain" ? undefined : body, followup: touchType === "connect_followup" ? followup : undefined, message: touchType === "message" ? body : undefined });
      feedSentMessage(ctx.missionId, { actionId: action.id, channel: "linkedin", recipient: who, recipientTitle: args.recipient_title ?? known?.title, body, followup: touchType === "connect_followup" ? followup : undefined, linkedinTouch: touchType === "message" ? "message" : "connect", at: new Date() });
      return { status: "queued", summary: said, data: { touch_id: queued.touchId } };
    }

    if (!ctx.providers.emailTransportReady()) return handoff("Send this email", "email sending is not set up");

    const sent = await ctx.providers.sendTestEmail({ subject, body, recipientName: args.recipient_name, intendedEmail: known?.email ?? undefined });
    const person = known ?? findStakeholderByName(ctx.missionId, args.recipient_name);
    if (person) {
      try {
        const updated = setRelationshipStatus(person.id, "contacted");
        appendEvent(ctx.missionId, "stakeholder.updated", { stakeholder: updated });
      } catch {
        /* already contacted or further along */
      }
    }
    feedSentMessage(ctx.missionId, { actionId: action.id, channel: "email", recipient: args.recipient_name, recipientTitle: args.recipient_title ?? person?.title, subject, body, at: new Date() });
    return {
      status: "executed",
      summary: `Email for ${args.recipient_name} sent to your test inbox (${sent.sent_to})`,
      data: { provider_id: sent.provider_id, sent_to_test_inbox: sent.sent_to },
    };
  },

  async save_account_finding(ctx, _m, _a, args) {
    assertBriefWritten(ctx.missionId);
    const masked = !args.is_missing_role && isIncompleteName(args.name);
    const s = upsertStakeholder({
      mission_id: ctx.missionId,
      name: args.name,
      title: args.title ?? null,
      role_hypothesis: args.role_hypothesis,
      evidence: args.evidence,
      confidence: masked ? "low" : args.confidence,
      relationship_status: "identified",
      is_missing_role: !!args.is_missing_role,
      priority: args.priority,
      profile_url: args.profile_url ?? knownProfileUrl(ctx.missionId, args.name),
      photo_url: knownPhotoUrl(ctx.missionId, args.name),
      rationale: args.rationale ?? null,
    });
    appendEvent(ctx.missionId, "stakeholder.updated", { stakeholder: s });
    feedFinding(ctx.missionId, s);
    if (!s.is_missing_role) {
      for (const id of removeMissingRoles(ctx.missionId, s.role_hypothesis)) appendEvent(ctx.missionId, "stakeholder.removed", { id });
    }
    return { status: "executed", summary: `${s.is_missing_role ? "Missing role" : "Recorded"}: ${s.is_missing_role ? s.role_hypothesis.replace(/_/g, " ") : `${s.name} as ${s.role_hypothesis.replace(/_/g, " ")}`}${masked ? ". The surname is only an initial, so this person is unverified" : ""}`, data: { stakeholder_id: s.id } };
  },

  async recall_account(ctx, _m, _a, args) {
    return recallAccount(ctx.missionId, args.question);
  },

  async save_seller_preference(ctx, _m, _a, args) {
    const answer = interrupt({ kind: "scope", text: args.text }) as { scope?: "account" | "future" };
    const scope = answer?.scope === "future" ? "future" : "account";
    const memory = addMemory({ scope, kind: "strategy", text: args.text, source_mission_id: ctx.missionId });
    appendEvent(ctx.missionId, "memory.saved", { memory });
    return { status: "executed", summary: `Saved for ${scope === "future" ? "future similar accounts" : "this account"}`, data: { scope } };
  },

  async set_brief(ctx, _m, _a, args) {
    const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
    if (words(args.headline) > 18) throw new Error(`The headline is ${words(args.headline)} words; the limit is 16.`);
    for (const sec of args.sections as BriefSection[]) {
      if (words(sec.label) > 5) throw new Error(`The heading "${sec.label}" is too long; keep it to 4 words.`);
      if (words(sec.text) > 55) throw new Error(`The "${sec.label}" section is ${words(sec.text)} words; the limit is 45.`);
    }
    const brief = saveBrief(ctx.missionId, args.headline.trim(), args.sections);
    appendEvent(ctx.missionId, "brief.updated", { brief });
    feedBrief(ctx.missionId, brief);
    return { status: "executed", summary: args.headline };
  },

  async plan_work(ctx, _m, _a, args) {
    const results = applyPlanOps(ctx.missionId, args.ops);
    const failed = results.filter((r) => !r.ok).length;
    const proposed = results.filter((r) => r.outcome === "proposed").length;
    const summary = `${results.length - failed} of ${results.length} plan changes made${proposed ? `, ${proposed} waiting for the seller` : ""}${failed ? `, ${failed} refused` : ""}`;
    return { status: failed === results.length ? "failed" : "executed", summary, data: { results } };
  },

  async record_outcome(ctx, _m, _a, args) {
    appendEvent(ctx.missionId, "timeline.outcome", { kind: args.kind, title: args.title, detail: args.detail ?? null, person: args.person ?? null });
    // A meeting or call with someone on the map means the relationship has moved: contacted, replied, then meeting held.
    if (args.kind === "meeting" && args.person) {
      const who = findStakeholderByName(ctx.missionId, args.person);
      if (who) advanceRelationship(who.id, "meeting_held", ctx.missionId);
    }
    return { status: "executed", summary: `Recorded: ${args.title}` };
  },

  async finish_run(ctx, _m, _a, args) {
    if (!getBrief(ctx.missionId)) throw new Error("Write the account brief with set_brief before you finish: the seller reads it first.");
    if (!getFit(ctx.missionId)) throw new Error("Call assess_fit before you finish: the seller needs your verdict on this account.");
    if (planMissing(ctx.missionId)) throw new Error(PLAN_MISSING_MESSAGE);
    const words = wordCount(args.summary);
    if (words > 110) throw new Error(`Your summary is ${words} words; the limit is 100. Cut it, put the answer first, and leave out the list of people.`);
    ctx.state.finish = { state: args.state, summary: args.summary, checkBackMinutes: args.check_back_in_minutes };
    return { status: "executed", summary: args.summary };
  },
};

const ACTION_STATUS: Record<ToolStatus, ActionStatus> = {
  executed: "executed",
  queued: "queued",
  failed: "failed",
  handed_off: "handed_off",
  unavailable: "failed",
  rejected: "failed",
  deferred: "paused",
};

export async function runTool(ctx: ToolContext, name: string, toolCallId: string, args: Args): Promise<HandlerResult> {
  const mission = getMission(ctx.missionId)!;
  const { action, created } = upsertAction({
    mission_id: ctx.missionId,
    tool_call_id: toolCallId,
    tool: name,
    arguments: args,
    why: args.why ?? "",
    status: "planned",
  });
  if (created) appendEvent(ctx.missionId, "tool.call", { actionId: action.id, tool: name, why: args.why ?? "", args });

  let result: HandlerResult;
  try {
    if (BUDGETED_TOOLS.has(name) && created) {
      ctx.state.budgetUsed = (ctx.state.budgetUsed ?? 0) + 1;
      if (ctx.state.budgetUsed > MAX_RESEARCH_CALLS) {
        throw new Error("Tool budget for this run is used up. Record what you found, then call finish_run.");
      }
    }
    const handler = HANDLERS[name as keyof typeof schemas];
    if (!handler) throw new Error(`Unknown tool ${name}`);
    result = await handler(ctx, mission, action, args);
  } catch (e) {
    if (isGraphInterrupt(e)) throw e;
    result = { status: "failed", summary: msg(e) };
  }
  // The plan reflects what happened without the agent having to say so: the touch that just went out is done.
  if (name === "send_message" && result.status === "rejected") skipTouch(ctx.missionId, String(args.recipient_name ?? ""), args.channel === "linkedin" ? "linkedin" : "email", "You rejected it");
  if (name === "send_message" && ["executed", "queued", "handed_off"].includes(result.status)) markTouchDone(ctx.missionId, String(args.recipient_name ?? ""), args.channel === "linkedin" ? "linkedin" : "email");
  updateAction(action.id, { status: ACTION_STATUS[result.status], result: { status: result.status, summary: result.summary, ...(result.data ?? {}) } });
  appendEvent(ctx.missionId, "tool.result", { actionId: action.id, tool: name, status: result.status, summary: result.summary, sources: result.sources });
  return result;
}

const fallbackId = (name: string, args: unknown) => createHash("sha1").update(name + JSON.stringify(args)).digest("hex").slice(0, 16);

/** What the agent reads of a tool's result. Photo links are long, useless to it, and stay in the stored result for the orbit. */
export function forModel(name: string, data: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!data) return {};
  if (name !== "find_people" || !Array.isArray(data.people)) return data;
  return { ...data, people: (data.people as Record<string, unknown>[]).map(({ photo_url: _photo, ...rest }) => rest) };
}

export function buildTools(ctx: ToolContext) {
  return (Object.keys(schemas) as (keyof typeof schemas)[]).map((name) =>
    tool(
      async (args: Args, config) => {
        const id = (config as any)?.toolCall?.id ?? fallbackId(name, args);
        const out = await runTool(ctx, name, id, args);
        return JSON.stringify({ status: out.status, summary: out.summary, ...forModel(name, out.data) });
      },
      { name, description: descriptions[name], schema: schemas[name] as z.ZodTypeAny },
    ),
  );
}
