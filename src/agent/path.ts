import { appendEvent } from "@/store/events";
import { getFit, getMission, updateMission } from "@/store/missions";
import { findStakeholderByName, listStakeholders } from "@/store/people";
import { profileForMission } from "@/store/seller";
import { getStep, insertStep, listSteps, listTouches, SELLER_ADDED, updateStep, type StepPatch } from "@/store/steps";
import { addBusinessDays, businessDaysBetween } from "@/lib/business-days";
import { findPlaceholder, wordCount } from "@/lib/plain";
import { linkedinKindOf } from "@/lib/touch-kind";
import { validateTouchText, type TouchType } from "@/linkedin/sequences";
import { evaluateSend } from "./policy";
import type { PathStep, StepKind, StepProposal, TouchMessage } from "@/types";

/*
 * The plan is a set of tasks. A task is an outcome with an owner, a done-when and a by-when (or what it waits for).
 * Aberto owns a task when it can do it; the seller owns it when it needs a human or a capability Aberto lacks.
 * Reaching a person is an "outreach" task whose cadence is the rows below it, one per touch.
 * The rules live here, in code, not in the prompt.
 */

/** Open tasks at once (a cadence counts as one). The seller reads this as a plan, so it stays reviewable. */
export const MAX_OPEN_STEPS = 24;
export const MAX_TOUCHES = 8;
/** A cadence is at least a touch and a follow-up. An executive may get just two or three. */
export const MIN_TOUCHES = 2;
/** After the last touch the agent is woken to decide what silence means, this many business days later. */
export const DECISION_GRACE_DAYS = 3;

/** A task's title is a short outcome and its summary is one plain sentence: what the seller reads at a glance. */
export const MAX_TITLE_WORDS = 8;
export const MAX_SUMMARY_WORDS = 25;

export const STEP_KINDS: StepKind[] = ["outreach", "email", "linkedin", "intro", "call", "meeting", "watch", "research", "task", "close"];
const TASK_KINDS: StepKind[] = ["intro", "call", "meeting", "watch", "task"];

export type PlanOp = {
  op: "add_task" | "add_cadence" | "update" | "remove" | "complete" | "stop" | "pause" | "resume" | "propose_close";
  id?: string;
  /** The outcome in a few words: "Get a first conversation with Priya", not "Send an email". */
  title?: string;
  /** One plain sentence the seller reads at a glance. */
  summary?: string;
  kind?: StepKind;
  owner?: "agent" | "seller";
  person?: string;
  done_when?: string;
  /** By when, as a date. */
  due?: string;
  /** What it waits for, when it has no date yet. */
  condition?: string;
  /** For a seller's task: who, why now, suggested wording, and the fallback. */
  prep?: string;
  /** add_cadence: the day of the first touch. resume: the day the cadence picks up. */
  start?: string;
  /** Every message is written in full: an email has a subject and a body, a LinkedIn touch a connection note (body) and optionally a follow-up. */
  /** add_cadence: the sequence's angle, for the seller to take in at a glance. */
  angle?: string;
  touches?: { day: number; channel: "email" | "linkedin"; subject?: string; body: string; followup?: string; linkedin?: "connect" | "message"; ask?: string }[];
  /** For a touch: its message, or any part of it to change. A change asks for the seller's approval again. */
  subject?: string;
  body?: string;
  followup?: string;
  /** For a touch: the one ask. */
  ask?: string;
  /** For a touch: a new date. */
  at?: string;
  reason?: string;
  until?: string;
  outcome?: "won" | "lost";
  ask_seller?: boolean;
  why?: string;
};

export interface OpResult {
  op: string;
  ok: boolean;
  /** "applied" changed the plan now. "proposed" is waiting for the seller. */
  outcome?: "applied" | "proposed";
  message: string;
  id?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const wordsOf = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/** An ISO time from a date or date-time the agent wrote, or null when it is not one. */
export function parseWhen(at: string | undefined | null): string | null {
  if (!at) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T09:00:00.000Z` : at);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const slot = (date: string) => `${date}T09:00:00.000Z`;
const dayOf = (iso: string) => iso.slice(0, 10);
const todayOf = (nowMs: number) => new Date(nowMs).toISOString().slice(0, 10);

const emit = (step: PathStep): PathStep => {
  appendEvent(step.mission_id, "step.updated", { step });
  return step;
};

function propose(step: PathStep, proposal: StepProposal): PathStep {
  return emit(updateStep(step.id, { proposal }));
}

/** Every mission has one Close step, where its path ends. */
export function ensureCloseStep(missionId: string): PathStep {
  const existing = listSteps(missionId).find((s) => s.kind === "close");
  if (existing) return existing;
  return emit(insertStep({ mission_id: missionId, kind: "close", title: "Close", why: "Where this deal ends, won or lost.", state: "scheduled", edited_by: "agent" }));
}

const isTouch = (s: PathStep) => !!s.parent_id;
const isTask = (s: PathStep) => !s.parent_id && s.kind !== "close";
const live = (s: PathStep) => s.state === "scheduled" || s.state === "proposed" || s.state === "paused";

/**
 * True while a mission that has people to work, and is free to work them, has no plan yet: no cadence for anyone and no task for the seller.
 * Everything that would let a run claim it is done, or ask the seller for a decision, checks this one rule.
 * Once a plan has been laid, later runs change it freely, even if every task is now done or removed.
 */
export function planMissing(missionId: string): boolean {
  const fit = getFit(missionId);
  if (fit?.verdict === "weak" && !fit.overridden) return false; // outreach is on hold, so there is nothing to plan
  if (listStakeholders(missionId).every((s) => s.is_missing_role)) return false; // nobody found yet
  const steps = listSteps(missionId);
  if (steps.some((s) => s.kind === "close" && s.state === "done")) return false; // the deal is over
  const hasCadence = steps.some((s) => s.kind === "outreach" && listTouches(s.id).length >= MIN_TOUCHES);
  const hasSellerTask = steps.some((s) => isTask(s) && s.owner === "seller");
  return !hasCadence && !hasSellerTask;
}

export const PLAN_MISSING_MESSAGE = `Lay out the play first: a cadence for each person you will work (add_cadence, at least ${MIN_TOUCHES} touches each, with timing, every message written out in full, and the LinkedIn steps you will do yourself) and, only where no tool of yours can do the work, a task for the seller. The seller reviews the play once and approves it once, and then it runs. Nothing is sent, handed off or finished until it exists.`;

/**
 * Every message in a play waits for the seller's approval (unless the seller switched approval of plays off), and one approval of the play covers all of them. A message added to a play that
 * is already approved is new, so it asks on its own. The seller's rules about what needs approval still apply to anything sent without one.
 */
function approvalFor(missionId: string, _person: string | null | undefined, _channel: "email" | "linkedin", _touchNo: number): "needs_approval" | "approved" {
  // With "Approve the play" switched off, plays start as soon as they are laid out, and nothing in them waits.
  return profileForMission(missionId).rules.approve_play ? "needs_approval" : "approved";
}

/** True once the seller has approved this account's play. Nothing in a play runs before that. */
export function playApproved(missionId: string): boolean {
  return !!getMission(missionId)?.play_approved_at;
}

/**
 * The seller approves the play for an account, once: the whole plan, and every message in it, as it reads now. From then on the plan runs.
 * Days that went by while it waited are not all due at once: a sequence whose first day has passed starts afresh, keeping its spacing.
 * Only what Aberto adds later asks again.
 */
export function approvePlay(missionId: string, nowMs: number = Date.now()): { approvedMessages: number } {
  const mission = getMission(missionId);
  if (!mission) throw new Error("not_found");
  if (mission.play_approved_at) return { approvedMessages: 0 };
  if (dealClosed(missionId)) throw new Error("The deal is closed, so there is no play to approve.");
  const steps = listSteps(missionId);
  const cadences = steps.filter((s) => s.kind === "outreach" && !s.parent_id && s.state === "scheduled");
  const tasks = steps.filter((s) => isTask(s) && s.state === "scheduled");
  if (!cadences.length && !tasks.length) throw new Error("There is no play to approve yet. Aberto is still working on it.");
  let approved = 0;
  for (const cadence of cadences) {
    const touches = listTouches(cadence.id).filter((t) => t.state === "scheduled");
    for (const t of touches.filter((x) => !!x.message && x.approval === "needs_approval")) { emit(updateStep(t.id, { approval: "approved" })); approved++; }
    const first = touches.find((t) => !!t.at);
    if (first && dayOf(first.at!) < todayOf(nowMs)) rebaseCadence(cadence, listTouches(cadence.id).filter((t) => t.state === "scheduled"), freshStart(cadence, touches, nowMs));
  }
  const at = new Date(nowMs).toISOString();
  updateMission(missionId, { play_approved_at: at });
  appendEvent(missionId, "play.approved", { at });
  return { approvedMessages: approved };
}

// ---- Planning -----------------------------------------------------------------------------------------------

function openTaskCount(missionId: string): number {
  return listSteps(missionId).filter((s) => isTask(s) && (s.state === "scheduled" || s.state === "proposed" || s.state === "paused")).length;
}

/** A task is for one person: the seller does, moves or declines each on its own. */
export function checkOnePerson(person: string | null | undefined): void {
  if (person && /\s(and|&|\+)\s|[,;/]/i.test(person)) throw new Error(`A task is for one person, and "${person}" names more than one. Make a separate task for each, each with its own date or condition.`);
}

function checkTitle(title: string): string {
  const words = wordsOf(title);
  if (words > MAX_TITLE_WORDS) throw new Error(`The title is ${words} words; keep it to ${MAX_TITLE_WORDS}. Put the detail in the summary.`);
  return title;
}

/** A sequence's angle: who this person is to the deal, what the sequence leads with and why it should land. The seller approves the play from it. */
const MAX_ANGLE_WORDS = 60;
function checkAngle(angle: string | undefined): string {
  const text = angle?.trim();
  if (!text) throw new Error("Give the sequence its angle: two or three plain sentences saying who this person is to the deal, what you lead with, and why it should land with them. The seller reads it to approve the play at a glance.");
  const words = wordsOf(text);
  if (words > MAX_ANGLE_WORDS) throw new Error(`The angle is ${words} words; keep it to ${MAX_ANGLE_WORDS}, two or three sentences the seller can take in at a glance.`);
  return text;
}

function checkSummary(summary: string | undefined): string {
  const text = summary?.trim();
  if (!text) throw new Error("Give it a summary: one plain sentence the seller can read at a glance, without jargon.");
  const words = wordsOf(text);
  if (words > MAX_SUMMARY_WORDS) throw new Error(`The summary is ${words} words; keep it to ${MAX_SUMMARY_WORDS}. One plain sentence.`);
  return text;
}

/** Words in one written email. A cold email is short; a long one is a pitch deck. */
const MAX_BODY_WORDS = 220;

/** What a touch will send, checked before the seller is asked to read it: whole, with no blank left in it, and within what the channel allows. */
function checkMessage(channel: "email" | "linkedin", m: { subject?: string; body?: string; followup?: string; kind?: "connect" | "message" }, label: string): TouchMessage {
  // A LinkedIn connection request may go with no note: say so with an empty body. Anything else needs its words.
  if (m.body === undefined || m.body === null) throw new Error(`${label} needs its message written out in full (body), not a summary of it.${channel === "linkedin" ? " For a LinkedIn request with no note, give an empty body." : ""} The seller reads and approves exactly this text.`);
  const body = m.body.trim();
  if (!body && channel === "email") throw new Error(`${label} needs its message written out in full (body), not a summary of it. The seller reads and approves exactly this text.`);
  const subject = m.subject?.trim();
  const followup = m.followup?.trim();
  if (channel === "email" && !subject) throw new Error(`${label} is an email, so it needs a subject.`);
  const blank = findPlaceholder([subject, body, followup]);
  if (blank) throw new Error(`${label} still has a placeholder, "${blank}". Write the real text. If you do not know the seller's name, end with the closing line and no name.`);
  if (wordsOf(body) > MAX_BODY_WORDS) throw new Error(`${label}'s message is ${wordsOf(body)} words; keep it to ${MAX_BODY_WORDS}. Shorter gets read.`);
  if (channel === "linkedin") {
    // A message to someone who has accepted is just the message. A connection request has a note of at most 300 characters, or none.
    if (m.kind === "message") {
      if (!body) throw new Error(`${label} is a LinkedIn message to someone who has accepted, so it needs its words. For the connection request itself, use the first LinkedIn touch.`);
      if (followup) throw new Error(`${label}: a LinkedIn message has no follow-up; make the next one its own touch.`);
      return { body, kind: "message" };
    }
    if (!body && followup) throw new Error(`${label}: a follow-up after a request with no note is not supported. Add a connection note, or drop the follow-up.`);
    const type: TouchType = followup ? "connect_followup" : body ? "connect" : "connect_plain";
    const problem = validateTouchText(type, { note: body, followup });
    if (problem) throw new Error(`${label}: ${problem}`);
    return { body, ...(followup ? { followup } : {}), kind: "connect" };
  }
  return { subject, body };
}

/** The line the timeline shows for a written touch: how the message begins. */
function leadOf(m: TouchMessage): string {
  if (!m.subject && !m.body) return "Like a recent post, then connect with no note";
  const words = (m.subject ? `${m.subject}. ${m.body}` : m.body).trim().split(/\s+/);
  return words.length > 18 ? `${words.slice(0, 18).join(" ")}…` : words.join(" ");
}

function futureDate(at: string | undefined, nowMs: number, label: string): string {
  const iso = parseWhen(at);
  if (!iso) throw new Error(`${label}: "${at}" is not a date. Use a date like 2026-11-06.`);
  const day = dayOf(iso);
  if (day < todayOf(nowMs)) throw new Error(`${label}: that date has passed. Today is ${todayOf(nowMs)}, and the plan only holds the future; what already happened is recorded for you. Count from today, or leave the date out to start on the next business day.`);
  return day;
}

/** Apply the agent's edits to the plan. Each result says what happened, so the agent learns why something was refused. */
export function applyPlanOps(missionId: string, ops: PlanOp[], nowMs: number = Date.now()): OpResult[] {
  const results = applyEach(missionId, ops, nowMs);
  // With "Approve the play" off, a play is approved the moment it exists.
  if (!profileForMission(missionId).rules.approve_play) {
    try { approvePlay(missionId, nowMs); } catch { /* nothing to approve yet */ }
  }
  return results;
}

function applyEach(missionId: string, ops: PlanOp[], nowMs: number): OpResult[] {
  return ops.map((op): OpResult => {
    try {
      return applyOne(missionId, op, nowMs);
    } catch (e) {
      return { op: op.op, ok: false, message: e instanceof Error ? e.message : String(e), id: op.id };
    }
  });
}

/** The reason the seller reads beside a change. A new sequence or task already carries its own one-sentence summary, so a missing reason falls back to that instead of refusing the whole sequence. */
function needWhy(op: PlanOp, fallback?: string): string {
  const given = op.why?.trim() ?? "";
  const why = given.length >= 3 ? given : (fallback?.trim() ?? "");
  if (why.length < 3) throw new Error("Say why, in a sentence the seller can read.");
  return why;
}

/** Another person's touch on one of these days: planned, proposed, or already sent. Two people at one company are never contacted on the same day without the seller's say. */
function sameDayClash(missionId: string, person: string, dates: string[], ignoreParent?: string): PathStep | undefined {
  return listSteps(missionId).find((s) => isTouch(s) && s.parent_id !== ignoreParent && (s.state === "scheduled" || s.state === "proposed" || s.state === "done") && s.person && norm(s.person) !== norm(person) && !!s.at && dates.includes(dayOf(s.at)));
}

function assertNoSameDayContact(missionId: string, person: string, dates: string[], ignoreParent?: string): void {
  const clash = sameDayClash(missionId, person, dates, ignoreParent);
  if (clash) throw new Error(`${clash.person} is already being contacted on ${dayOf(clash.at!)}. Do not contact two people at this company on the same day: use a different day for ${person}, or set ask_seller to true to propose it and let the seller decide.`);
}

/** Move a cadence so its first touch is on `start`, keeping the spacing it was designed with. The decision date follows the last touch. */
function rebaseCadence(parent: PathStep, touches: PathStep[], start: string): void {
  const ordered = touches.filter((t) => !!t.at).sort((a, b) => (a.touch_no ?? 0) - (b.touch_no ?? 0));
  if (!ordered.length) return;
  const first = dayOf(ordered[0].at!);
  const dates = ordered.map((t) => addBusinessDays(start, businessDaysBetween(first, dayOf(t.at!))));
  ordered.forEach((t, i) => emit(updateStep(t.id, { at: slot(dates[i]), woken_at: null })));
  emit(updateStep(parent.id, { at: slot(addBusinessDays(dates[dates.length - 1], DECISION_GRACE_DAYS)), woken_at: null }));
}

/** The first business day from tomorrow that no other person is contacted on, for a cadence whose planned days have gone. */
function freshStart(parent: PathStep, touches: PathStep[], nowMs: number): string {
  const ordered = touches.filter((t) => !!t.at).sort((a, b) => (a.touch_no ?? 0) - (b.touch_no ?? 0));
  const first = dayOf(ordered[0].at!);
  for (let k = 1; k <= 15; k++) {
    const start = addBusinessDays(todayOf(nowMs), k);
    const dates = ordered.map((t) => addBusinessDays(start, businessDaysBetween(first, dayOf(t.at!))));
    if (!sameDayClash(parent.mission_id, parent.person ?? "", dates, parent.id)) return start;
  }
  return addBusinessDays(todayOf(nowMs), 16);
}

/** After a touch moves, the day the agent decides what silence means moves with the last touch. */
function syncDecision(parentId: string | null): void {
  if (!parentId) return;
  const parent = getStep(parentId);
  // A paused cadence keeps the day its pause ends in `at`; resuming recomputes the decision day.
  if (!parent || parent.kind !== "outreach" || parent.state === "paused") return;
  const last = listTouches(parentId).filter((t) => t.state === "scheduled" || t.state === "paused" || t.state === "proposed").map((t) => dayOf(t.at ?? "")).filter(Boolean).sort().pop();
  if (!last) return;
  const decision = slot(addBusinessDays(last, DECISION_GRACE_DAYS));
  if (decision !== parent.at) emit(updateStep(parent.id, { at: decision, woken_at: null }));
}

/** True once the seller has confirmed the deal is over. Nothing is sent or handed over after that. */
export function dealClosed(missionId: string): boolean {
  return listSteps(missionId).some((s) => s.kind === "close" && s.state === "done");
}

function applyOne(missionId: string, op: PlanOp, nowMs: number): OpResult {
  switch (op.op) {
    case "propose_close":
      return proposeClose(missionId, op);
    case "add_task":
      return addTask(missionId, op, nowMs);
    case "add_cadence":
      return addCadence(missionId, op, nowMs);
    default:
      return changeExisting(missionId, op, nowMs);
  }
}

function proposeClose(missionId: string, op: PlanOp): OpResult {
  if (!op.outcome) throw new Error("Say whether you think the deal is won or lost.");
  const why = needWhy(op);
  const close = ensureCloseStep(missionId);
  if (close.state === "done") throw new Error("This deal is already closed.");
  propose(close, { kind: "close", why, outcome: op.outcome });
  return { op: op.op, ok: true, outcome: "proposed", message: `Asked the seller to confirm the deal as ${op.outcome}.`, id: close.id };
}

function addTask(missionId: string, op: PlanOp, nowMs: number): OpResult {
  const title = op.title?.trim();
  if (!title) throw new Error('A task needs an outcome as its title, such as "Get a warm introduction to the CFO".');
  checkTitle(title);
  const summary = checkSummary(op.summary);
  const why = needWhy(op, op.summary);
  if (op.kind === "research") throw new Error("Research is not scheduled for later: do it now, in this run, with your search tools, and record what you find. If something genuinely cannot be known yet, wait for a signal with a watch task.");
  if (op.kind === "outreach" || op.kind === "close" || op.kind === "email" || op.kind === "linkedin") throw new Error("Use add_cadence to reach a person. A task is an outcome: an introduction, a call, a meeting, a watch, research, or something else.");
  const kind = op.kind && TASK_KINDS.includes(op.kind) ? op.kind : "task";
  const owner = op.owner ?? "agent";
  if (owner === "seller") checkOnePerson(op.person);
  const done_when = op.done_when?.trim();
  if (!done_when) throw new Error("Say what done looks like (done_when) so the task can be checked off.");
  const prep = op.prep?.trim() ?? "";
  if (owner === "seller" && prep.length < 20) throw new Error("This is the seller's task, so prepare it for them (prep): who, why now, suggested wording, and what you will do if they cannot.");
  const condition = op.condition?.trim() || null;
  if (!op.due && !condition) throw new Error("Give the task a by-when (due), or say what it waits for (condition). A date you cannot yet know would be made up; but if what it waits for has a known day, such as a meeting on Wednesday, give that day as due too.");
  const at = op.due ? slot(futureDate(op.due, nowMs, title)) : null;

  const same = listSteps(missionId).filter((s) => isTask(s) && norm(s.title) === norm(title));
  const dup = same.find((s) => live(s));
  if (dup) throw new Error(`"${dup.title}" is already in the plan (id ${dup.id}). Use update to change it.`);
  const fields = { kind, title, summary, detail: owner === "seller" ? prep : op.prep?.trim() || null, person: op.person ?? null, at, condition, owner, done_when };
  // The seller took this out of the plan. It comes back only if they say so.
  const removed = same.find((s) => s.state === "removed" && s.edited_by === "seller");
  if (removed) {
    propose(removed, { kind: "restore", why, patch: fields });
    return { op: op.op, ok: true, outcome: "proposed", message: `The seller removed "${removed.title}" earlier, so I asked them whether to bring it back.`, id: removed.id };
  }
  if (openTaskCount(missionId) >= MAX_OPEN_STEPS) throw new Error(`The plan already has ${MAX_OPEN_STEPS} open tasks. Finish or remove one first.`);
  // The play is approved, so a task added now is new: the seller decides on it on its own.
  if (op.ask_seller || (profileForMission(missionId).rules.approve_play && playApproved(missionId) && owner !== "seller")) {
    const step = emit(insertStep({ mission_id: missionId, ...fields, why, state: "proposed", edited_by: "agent", proposal: { kind: "add", why } }));
    return { op: op.op, ok: true, outcome: "proposed", message: `Proposed "${title}" to the seller.`, id: step.id };
  }
  const step = emit(insertStep({ mission_id: missionId, ...fields, why, state: "scheduled", edited_by: "agent" }));
  return { op: op.op, ok: true, outcome: "applied", message: `Added the task "${title}".`, id: step.id };
}

function addCadence(missionId: string, op: PlanOp, nowMs: number): OpResult {
  const person = op.person?.trim();
  if (!person) throw new Error("A cadence is for one person. Say who.");
  const known = findStakeholderByName(missionId, person);
  if (!known || known.is_missing_role) throw new Error(`Record ${person} with save_account_finding first, then plan their cadence.`);
  const why = needWhy(op, op.summary);
  const touches = op.touches ?? [];
  if (touches.length < MIN_TOUCHES) throw new Error(`A cadence is at least ${MIN_TOUCHES} touches: a first touch and a follow-up, each with its own day and its message written in full.`);
  if (touches.length > MAX_TOUCHES) throw new Error(`A cadence is at most ${MAX_TOUCHES} touches. More is a blast, not a cadence.`);
  const rules = profileForMission(missionId).rules;
  // Days count from the first touch, however the agent numbered them: day 0 or day 1.
  const origin = Number.isInteger(touches[0]?.day) ? touches[0].day : 0;
  const offsets = touches.map((t) => t.day - origin);
  let last = -1;
  // A person gets one connection request. Any later LinkedIn touch is a message to them once they accept, unless the plan says otherwise.
  let connects = 0;
  const kinds: (("connect" | "message") | undefined)[] = touches.map((t) => {
    if (t.channel !== "linkedin") return undefined;
    const kind = t.linkedin ?? (connects ? "message" : "connect");
    if (kind === "connect") connects++;
    return kind;
  });
  touches.forEach((t, i) => {
    const label = `Touch ${i + 1}`;
    if (!Number.isInteger(t.day) || t.day < 0) throw new Error(`${label}: day is the number of business days since the first touch.`);
    if (offsets[i] <= last) throw new Error(`${label}: touches go in order, at least one business day apart.`);
    last = offsets[i];
    if (t.channel !== "email" && t.channel !== "linkedin") throw new Error(`${label}: the channel is email or linkedin.`);
    if (kinds[i] === "connect" && kinds.slice(0, i).includes("connect")) throw new Error(`${label}: ${op.person} already gets a connection request earlier in this sequence. A second LinkedIn touch is a message to them once they have accepted: give it the words of that message.`);
    if (kinds[i] === "message" && !kinds.slice(0, i).includes("connect")) throw new Error(`${label}: a LinkedIn message needs the connection request before it in this sequence.`);
    checkMessage(t.channel, { ...t, kind: kinds[i] }, label);
  });

  const startRaw = op.start ? futureDate(op.start, nowMs, "The cadence start") : addBusinessDays(todayOf(nowMs), 1);
  const dates = offsets.map((o) => addBusinessDays(startRaw, o));
  if (!op.ask_seller) assertNoSameDayContact(missionId, person, dates);

  const title = op.title?.trim() ? checkTitle(op.title.trim()) : `Get a first conversation with ${known.name}`;
  const summary = checkSummary(op.summary);
  const angle = checkAngle(op.angle);
  const open = listSteps(missionId).find((s) => s.kind === "outreach" && norm(s.person ?? "") === norm(known.name) && live(s));
  if (open) throw new Error(`${known.name} already has a cadence in the plan (id ${open.id}). Stop or change that one instead.`);
  // The seller took this person's cadence out. A new one for them goes to the seller as a proposal, never straight into the plan.
  const removedBySeller = listSteps(missionId).some((s) => s.kind === "outreach" && norm(s.person ?? "") === norm(known.name) && s.state === "removed" && s.edited_by === "seller");
  if (openTaskCount(missionId) >= MAX_OPEN_STEPS) throw new Error(`The plan already has ${MAX_OPEN_STEPS} open tasks. Finish or remove one first.`);

  const asked = !!op.ask_seller || removedBySeller;
  const state = asked ? "proposed" : "scheduled";
  const decision = addBusinessDays(dates[dates.length - 1], DECISION_GRACE_DAYS);
  const parent = emit(
    insertStep({
      mission_id: missionId,
      kind: "outreach",
      title,
      summary,
      angle,
      person: known.name,
      at: slot(decision),
      condition: op.condition?.trim() || null,
      owner: "agent",
      done_when: op.done_when?.trim() || "A meeting is booked, or they say no.",
      why,
      state,
      edited_by: "agent",
      proposal: asked ? { kind: "add", why } : null,
    }),
  );
  touches.forEach((t, i) => {
    const message = checkMessage(t.channel, { ...t, kind: kinds[i] }, `Touch ${i + 1}`);
    emit(
      insertStep({
        mission_id: missionId,
        kind: t.channel,
        title: `${t.channel === "email" ? "Email" : "LinkedIn"} to ${known.name}`,
        person: known.name,
        at: slot(dates[i]),
        message,
        draft: leadOf(message),
        detail: t.ask?.trim() || null,
        owner: "agent",
        parent_id: parent.id,
        touch_no: i + 1,
        approval: approvalFor(missionId, known.name, t.channel, i + 1),
        why,
        state,
        edited_by: "agent",
      }),
    );
  });
  return { op: op.op, ok: true, outcome: asked ? "proposed" : "applied", message: `${removedBySeller ? "The seller removed this cadence earlier, so I proposed a new one: " : asked ? "Proposed: " : "Planned: "}a ${touches.length}-touch cadence for ${known.name}, ${dates[0]} to ${dates[dates.length - 1]}. If they do not reply, you decide on ${decision}.`, id: parent.id };
}

/** A cadence's touches and the cadence itself move together. */
function withTouches(step: PathStep): PathStep[] {
  return step.kind === "outreach" ? listTouches(step.id) : [];
}

function changeExisting(missionId: string, op: PlanOp, nowMs: number): OpResult {
  const step = op.id ? getStep(op.id) : null;
  if (!step || step.mission_id !== missionId) throw new Error("No such task on this mission. Use an id from the plan listed in your instructions.");
  if (step.kind === "close" && op.op !== "update") throw new Error("The Close step cannot be removed, completed or stopped. Use propose_close.");
  if (step.state === "done") throw new Error(`"${step.title}" is already done. The past is locked.`);
  const touches = withTouches(step);

  switch (op.op) {
    case "complete": {
      if (step.state !== "scheduled") throw new Error(`"${step.title}" is ${step.state}, so it cannot be completed.`);
      emit(updateStep(step.id, { state: "done", proposal: null }));
      // Finishing the task ends its cadence: no touch goes out for a task that is done.
      for (const t of touches.filter((x) => live(x))) emit(updateStep(t.id, { state: "stopped", stop_reason: "The task is done" }));
      return { op: op.op, ok: true, outcome: "applied", message: `Marked "${step.title}" as done.`, id: step.id };
    }
    case "stop":
    case "pause": {
      if (step.kind !== "outreach") throw new Error("Only a cadence can be stopped or paused.");
      // A paused cadence can still be stopped: a request to stop arrives whenever it arrives.
      if (!(step.state === "scheduled" || (op.op === "stop" && step.state === "paused"))) throw new Error(`The cadence is ${step.state}, so it cannot be ${op.op === "stop" ? "stopped" : "paused"}.`);
      const reason = op.reason?.trim();
      if (!reason) throw new Error("Say why (reason), so the seller can see it.");
      let until: string | undefined;
      if (op.op === "pause") {
        if (!op.until) throw new Error("A pause has an end: say when to resume (until), or stop the cadence.");
        until = futureDate(op.until, nowMs, "The pause end");
      }
      const note = op.op === "pause" ? `${reason} (until ${until})` : reason;
      stopCadence(step, op.op === "stop" ? "stopped" : "paused", note, until);
      return { op: op.op, ok: true, outcome: "applied", message: `${op.op === "stop" ? "Stopped" : "Paused"} the cadence for ${step.person}: ${note}.`, id: step.id };
    }
    case "resume": {
      if (step.kind !== "outreach" || step.state !== "paused") throw new Error("Only a paused cadence can resume.");
      const start = op.start ? futureDate(op.start, nowMs, "The restart") : addBusinessDays(todayOf(nowMs), 1);
      const paused = touches.filter((t) => t.state === "paused");
      if (!paused.length) throw new Error("There is nothing left to send in this cadence. Complete it, or add a new one.");
      // Keep the spacing the cadence was designed with, from the new start, and check every day it will use.
      const first = dayOf(paused[0].at ?? start);
      const dates = paused.map((t) => addBusinessDays(start, businessDaysBetween(first, dayOf(t.at ?? first))));
      assertNoSameDayContact(missionId, step.person ?? "", dates, step.id);
      emit(updateStep(step.id, { state: "scheduled", stop_reason: null, at: slot(addBusinessDays(dates[dates.length - 1], DECISION_GRACE_DAYS)), woken_at: null }));
      paused.forEach((t, i) => emit(updateStep(t.id, { state: "scheduled", stop_reason: null, at: slot(dates[i]), woken_at: null })));
      return { op: op.op, ok: true, outcome: "applied", message: `Resumed ${step.person}'s cadence on ${dates[0]}.`, id: step.id };
    }
    case "remove": {
      const why = needWhy(op);
      if (step.state === "removed" || step.state === "dismissed") throw new Error(`"${step.title}" is already out of the plan.`);
      if (step.state === "proposed") {
        emit(updateStep(step.id, { state: "dismissed", proposal: null }));
        for (const t of touches) emit(updateStep(t.id, { state: "dismissed", proposal: null }));
        return { op: op.op, ok: true, outcome: "applied", message: `Withdrew the proposal "${step.title}".`, id: step.id };
      }
      // What the seller shaped is theirs, and so is a cadence with a touch they reworded or moved.
      if (step.edited_by === "seller" || op.ask_seller || touches.some((t) => live(t) && t.edited_by === "seller")) {
        propose(step, { kind: "remove", why });
        return { op: op.op, ok: true, outcome: "proposed", message: `Asked the seller whether to remove "${step.title}".`, id: step.id };
      }
      emit(updateStep(step.id, { state: "removed", proposal: null }));
      for (const t of touches.filter((x) => live(x))) emit(updateStep(t.id, { state: "removed" }));
      return { op: op.op, ok: true, outcome: "applied", message: `Removed "${step.title}" from the plan.`, id: step.id };
    }
    default:
      return updateOne(step, op, nowMs);
  }
}

function updateOne(step: PathStep, op: PlanOp, nowMs: number): OpResult {
  const why = needWhy(op);
  const patch: NonNullable<StepProposal["patch"]> = {};
  if (op.title?.trim()) patch.title = checkTitle(op.title.trim());
  if (op.summary !== undefined && !isTouch(step)) patch.summary = checkSummary(op.summary);
  if (op.angle !== undefined && step.kind === "outreach") patch.angle = checkAngle(op.angle);
  if (op.person !== undefined && step.kind === "outreach" && norm(op.person) !== norm(step.person ?? "")) throw new Error("A cadence belongs to one person. Stop this one and plan a new cadence for someone else.");
  if (op.person !== undefined && !isTouch(step) && step.kind !== "outreach") patch.person = op.person || null;
  if (op.condition !== undefined) patch.condition = op.condition || null;
  if (op.done_when !== undefined && !isTouch(step)) patch.done_when = op.done_when.trim() || null;
  if (op.prep !== undefined && !isTouch(step)) patch.detail = op.prep.trim() || null;
  if (isTouch(step)) {
    if (op.subject !== undefined || op.body !== undefined || op.followup !== undefined) {
      const channel = step.kind === "linkedin" ? "linkedin" : "email";
      patch.message = checkMessage(channel, { ...step.message, kind: channel === "linkedin" ? linkedinKindOf(step, listTouches(step.parent_id!)) : undefined, ...(op.subject !== undefined ? { subject: op.subject } : {}), ...(op.body !== undefined ? { body: op.body } : {}), ...(op.followup !== undefined ? { followup: op.followup } : {}) }, `Touch ${step.touch_no}`);
      patch.draft = leadOf(patch.message);
      // New words are new for the seller to read: any earlier approval was for the old ones.
      patch.approval = approvalFor(step.mission_id, step.person, channel, step.touch_no ?? 1);
    }
    if (op.ask !== undefined) patch.detail = op.ask.trim() || null;
    if (op.at) patch.at = slot(futureDate(op.at, nowMs, `Touch ${step.touch_no}`));
  } else if (op.due) {
    patch.at = slot(futureDate(op.due, nowMs, step.title));
  }
  if (!Object.keys(patch).length) throw new Error("Nothing to change. Give a new title, summary, angle, date, person, message or condition.");

  if (step.state === "removed" || step.state === "dismissed") {
    propose(step, { kind: "restore", why, patch });
    return { op: op.op, ok: true, outcome: "proposed", message: `"${step.title}" is out of the plan, so I asked the seller whether to bring it back with these changes.`, id: step.id };
  }
  if (step.kind === "close") {
    if (!patch.at) throw new Error("Only the target date of Close can change.");
    emit(updateStep(step.id, { at: patch.at }));
    return { op: op.op, ok: true, outcome: "applied", message: "Moved the target close date.", id: step.id };
  }
  if ((step.state === "scheduled" || step.state === "paused") && (step.edited_by === "seller" || op.ask_seller)) {
    propose(step, { kind: "change", why, patch });
    return { op: op.op, ok: true, outcome: "proposed", message: `${step.edited_by === "seller" ? "The seller shaped this" : "You asked to check"}, so I proposed the change to "${step.title}".`, id: step.id };
  }
  if (isTouch(step) && patch.at && step.person) assertNoSameDayContact(step.mission_id, step.person, [dayOf(patch.at)], step.parent_id ?? undefined);
  const next: StepPatch = { ...patch, why };
  if (patch.at) next.woken_at = null;
  emit(updateStep(step.id, next));
  if (patch.at) syncDecision(step.parent_id);
  return { op: op.op, ok: true, outcome: "applied", message: `Updated "${patch.title ?? step.title}".`, id: step.id };
}

// ---- Exit rules -----------------------------------------------------------------------------------------------

/**
 * End or pause a cadence: the touches that have not gone out go no further. A paused cadence carries the day to look at it again,
 * so the agent is woken when the pause ends instead of leaving the cadence dead.
 */
export function stopCadence(parent: PathStep, as: "stopped" | "paused", reason: string, until?: string): void {
  const patch: StepPatch = { state: as, stop_reason: reason, proposal: null };
  if (as === "paused" && until) {
    patch.at = slot(until);
    patch.woken_at = null;
  }
  emit(updateStep(parent.id, patch));
  const going = listTouches(parent.id).filter((x) => (as === "paused" ? x.state === "scheduled" : live(x)));
  for (const t of going) emit(updateStep(t.id, { state: as, stop_reason: reason, proposal: null }));
}

/**
 * A person wrote back. Their cadence ends, whatever state it was in (running, paused, or still waiting for the seller to accept it),
 * because it is a conversation now, not a sequence. This is decided here, not by the agent,
 * so a reply can never be followed by a scheduled follow-up written before anyone read it.
 */
export function stopCadencesForReply(missionId: string, from: string): number {
  const name = norm(from);
  if (!name) return 0;
  const hit = listSteps(missionId).filter((s) => s.kind === "outreach" && live(s) && !!s.person && (norm(s.person) === name || norm(s.person).startsWith(`${name} `) || name.startsWith(`${norm(s.person)} `)));
  for (const parent of hit) stopCadence(parent, "stopped", "They replied");
  return hit.length;
}

/** The touch a message to this person belongs to: one the agent was woken for first, then the earliest, preferring the channel it went out on. */
function pickTouch(missionId: string, person: string, channel: "email" | "linkedin"): PathStep | null {
  const name = norm(person);
  for (const parent of listSteps(missionId).filter((s) => s.kind === "outreach" && s.state === "scheduled" && !!s.person && norm(s.person) === name)) {
    const open = listTouches(parent.id).filter((t) => t.state === "scheduled");
    const pool = open.some((t) => !!t.woken_at) ? open.filter((t) => !!t.woken_at) : open;
    const touch = pool.find((t) => t.kind === channel) ?? pool[0];
    if (touch) return touch;
  }
  return null;
}

/**
 * A message to this person went out (or was handed to the seller). The touch it belongs to is done.
 * Done in code, so the plan reflects what happened without the agent having to say so.
 */
export function markTouchDone(missionId: string, person: string, channel: "email" | "linkedin"): PathStep | null {
  const touch = pickTouch(missionId, person, channel);
  return touch ? emit(updateStep(touch.id, { state: "done", woken_at: touch.woken_at ?? new Date().toISOString() })) : null;
}

/** The seller said no to this message. That touch is skipped and the cadence carries on. */
export function skipTouch(missionId: string, person: string, channel: "email" | "linkedin", reason: string): PathStep | null {
  const touch = pickTouch(missionId, person, channel);
  return touch ? emit(updateStep(touch.id, { state: "stopped", stop_reason: reason })) : null;
}

/** A draft was set aside because something new arrived. Its touch is offered to the agent again, so the cadence does not silently skip it. */
export function rearmTouch(missionId: string, person: string, channel: "email" | "linkedin"): void {
  const name = norm(person);
  for (const parent of listSteps(missionId).filter((s) => s.kind === "outreach" && s.state === "scheduled" && !!s.person && norm(s.person) === name)) {
    const woken = listTouches(parent.id).filter((t) => t.state === "scheduled" && !!t.woken_at);
    const touch = woken.find((t) => t.kind === channel) ?? woken[0];
    if (touch) {
      emit(updateStep(touch.id, { woken_at: null }));
      return;
    }
  }
}

// ---- The seller's side ---------------------------------------------------------------------------------------

function mustBeOpen(id: string, missionId?: string): PathStep {
  const step = getStep(id);
  if (!step || (missionId && step.mission_id !== missionId)) throw new Error("not_found");
  if (step.state === "done") throw new Error("That is done. The past cannot be changed.");
  return step;
}

/** A date picked in any timezone. Yesterday is allowed through so a seller far from UTC is not refused for today. */
function notPast(iso: string): string {
  if (Date.parse(iso) < Date.now() - 36 * 3_600_000) throw new Error("That date has passed. The plan only holds the future.");
  return iso;
}

/** The seller adds something they will do themselves. */
export function sellerAddTask(missionId: string, i: { title: string; at: string; person?: string; detail?: string }): PathStep {
  const at = parseWhen(i.at);
  if (!at) throw new Error("That is not a date.");
  notPast(at);
  return emit(insertStep({ mission_id: missionId, kind: "task", title: i.title.trim(), detail: i.detail ?? null, person: i.person ?? null, at, owner: "seller", done_when: null, why: SELLER_ADDED, state: "scheduled", edited_by: "seller" }));
}

export function sellerEditStep(id: string, patch: { title?: string; at?: string; detail?: string | null; person?: string | null; condition?: string | null; message?: { subject?: string; body?: string; followup?: string } }): PathStep {
  const step = mustBeOpen(id);
  if (step.state !== "scheduled" && step.state !== "paused") throw new Error("Only something in the plan can be edited.");
  const next: StepPatch = { edited_by: "seller" };
  if (patch.title?.trim()) next.title = patch.title.trim();
  if (patch.detail !== undefined) next.detail = patch.detail;
  // A cadence belongs to one person, and so do its touches.
  if (patch.person !== undefined && step.kind !== "outreach" && !isTouch(step)) next.person = patch.person;
  if (patch.condition !== undefined) next.condition = patch.condition;
  if (patch.message) {
    if (!isTouch(step)) throw new Error("Only a message in a sequence has text to edit.");
    // The seller wrote or changed this text, so whatever state their approval was in stays: they have read exactly these words.
    const channel = step.kind === "linkedin" ? "linkedin" : "email";
    next.message = checkMessage(channel, { ...step.message, kind: channel === "linkedin" ? linkedinKindOf(step, listTouches(step.parent_id!)) : undefined, ...patch.message }, `Touch ${step.touch_no}`);
    next.draft = leadOf(next.message);
  }
  if (patch.at) {
    const at = parseWhen(patch.at);
    if (!at) throw new Error("That is not a date.");
    next.at = notPast(at);
    next.woken_at = null;
  }
  const saved = emit(updateStep(id, next));
  if (patch.at) syncDecision(step.parent_id);
  return saved;
}

/**
 * How a send compares with what the seller approved. Looks at the person's planned messages on that channel: a send that is exactly one of them
 * is "approved" or still "unapproved" (added since the play was approved); a send that is none of them, when messages are planned, is "changed"
 * (new words need approval again); with no planned message at all it is "none", outside the play.
 */
export function touchCheck(missionId: string, send: { recipient_name: string; channel: "email" | "linkedin"; subject?: string; body: string; followup?: string }): "approved" | "unapproved" | "changed" | "none" {
  const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim() === (b ?? "").trim();
  const planned = listSteps(missionId).filter((s) => isTouch(s) && s.state === "scheduled" && s.kind === send.channel && !!s.message && norm(s.person ?? "") === norm(send.recipient_name));
  if (!planned.length) return "none";
  const exact = planned.find((s) => same(s.message!.body, send.body) && (send.channel === "linkedin" ? same(s.message!.followup, send.followup) : same(s.message!.subject, send.subject)));
  if (!exact) return "changed";
  return exact.approval === "approved" ? "approved" : "unapproved";
}

/** For a send on LinkedIn that is exactly one of the person's planned touches: whether that touch is the connection request or a message to someone who has accepted. */
export function plannedLinkedinKind(missionId: string, send: { recipient_name: string; body: string; followup?: string }): "connect" | "message" | null {
  const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim() === (b ?? "").trim();
  const touches = listSteps(missionId).filter((s) => isTouch(s) && s.kind === "linkedin" && s.state === "scheduled" && !!s.message && norm(s.person ?? "") === norm(send.recipient_name));
  const exact = touches.find((s) => same(s.message!.body, send.body) && same(s.message!.followup, send.followup));
  return exact ? linkedinKindOf(exact, listTouches(exact.parent_id!)) : null;
}

/** The seller approves a written message. It goes out exactly as it reads now; any later change asks again. */
export function sellerApproveTouch(id: string): PathStep {
  const step = mustBeOpen(id);
  if (!isTouch(step)) throw new Error("Only a message in a sequence can be approved here.");
  if (step.state !== "scheduled") throw new Error("Only a message that is still planned can be approved.");
  if (!step.message) throw new Error("This message has not been written yet. It is written, and shown to you, on the day it comes due.");
  if (step.approval === "approved") return step;
  if (step.approval !== "needs_approval") throw new Error("This message goes out on its own under your rules, so there is nothing to approve.");
  return emit(updateStep(id, { approval: "approved" }));
}

/**
 * The seller approves a whole sequence once: every written message in it that needs their approval is approved as it reads now.
 * Each goes out exactly as written; any message Aberto later rewrites asks again.
 */
export function sellerApproveSequence(id: string): PathStep {
  const cadence = mustBeOpen(id);
  if (cadence.kind !== "outreach") throw new Error("Only a sequence can be approved as a whole.");
  if (cadence.state !== "scheduled") throw new Error("Accept the sequence into the plan first, then approve its messages.");
  const waiting = listTouches(id).filter((t) => t.state === "scheduled" && !!t.message && t.approval === "needs_approval");
  if (!waiting.length) throw new Error("There is nothing in this sequence waiting for your approval.");
  for (const t of waiting) emit(updateStep(t.id, { approval: "approved" }));
  return getStep(id)!;
}

/** The approve button's target: a sequence approves all its messages at once, a single touch approves just itself. */
export function sellerApprove(id: string): PathStep {
  const step = mustBeOpen(id);
  return step.kind === "outreach" ? sellerApproveSequence(id) : sellerApproveTouch(id);
}

export function sellerRemoveStep(id: string): PathStep {
  const step = mustBeOpen(id);
  if (step.kind === "close") throw new Error("The path always ends at Close.");
  const touches = withTouches(step);
  if (step.state === "proposed") {
    for (const t of touches) emit(updateStep(t.id, { state: "dismissed", proposal: null }));
    return emit(updateStep(id, { state: "dismissed", proposal: null }));
  }
  for (const t of touches.filter((x) => live(x))) emit(updateStep(t.id, { state: "removed", edited_by: "seller" }));
  return emit(updateStep(id, { state: "removed", edited_by: "seller", proposal: null }));
}

/** The seller's answer to something Aberto proposed. Nothing changes until they accept. */
export function resolveProposal(id: string, decision: "accept" | "reject"): PathStep {
  const step = mustBeOpen(id);
  const p = step.proposal;
  if (!p) throw new Error("Nothing is waiting on that step.");
  const touches = withTouches(step);

  if (decision === "reject") {
    if (p.kind === "add") {
      for (const t of touches) emit(updateStep(t.id, { state: "dismissed", proposal: null }));
      return emit(updateStep(id, { state: "dismissed", proposal: null }));
    }
    return emit(updateStep(id, { proposal: null }));
  }

  switch (p.kind) {
    case "add": {
      for (const t of touches) emit(updateStep(t.id, { state: "scheduled" }));
      const now = Date.now();
      // Accepted late: touches whose days have gone would all be due at once. Start the cadence afresh, with its spacing.
      const fresh = step.kind === "outreach" ? listTouches(id) : [];
      if (fresh.length && dayOf(fresh[0].at ?? "9999") < todayOf(now)) rebaseCadence(step, fresh, freshStart(step, fresh, now));
      return emit(updateStep(id, { state: "scheduled", proposal: null }));
    }
    case "change": {
      const changed = emit(updateStep(id, { ...(p.patch ?? {}), proposal: null, woken_at: p.patch?.at ? null : step.woken_at }));
      if (p.patch?.at) syncDecision(step.parent_id);
      return changed;
    }
    case "remove":
      for (const t of touches.filter((x) => live(x))) emit(updateStep(t.id, { state: "removed", edited_by: "seller" }));
      return emit(updateStep(id, { state: "removed", edited_by: "seller", proposal: null }));
    case "restore": {
      // A cadence comes back with the touches that were removed with it, started afresh if their days have gone.
      const removed = touches.filter((x) => x.state === "removed" || x.state === "dismissed");
      if (step.kind === "outreach" && !removed.length) throw new Error("There is nothing left to send in this sequence. Ask Aberto to plan a new one.");
      for (const t of removed) emit(updateStep(t.id, { state: "scheduled", edited_by: "seller", woken_at: null }));
      const now = Date.now();
      const revived = step.kind === "outreach" ? listTouches(id).filter((t) => t.state === "scheduled") : [];
      if (revived.length && revived.some((t) => dayOf(t.at ?? "9999") < todayOf(now))) rebaseCadence(step, revived, freshStart(step, revived, now));
      return emit(updateStep(id, { ...(p.patch ?? {}), state: "scheduled", edited_by: "seller", proposal: null, woken_at: null }));
    }
    case "close": {
      const closed = emit(updateStep(id, { state: "done", outcome: p.outcome ?? "lost", proposal: null }));
      for (const open of listSteps(step.mission_id).filter((s) => s.id !== id && live(s))) emit(updateStep(open.id, { state: "stopped", stop_reason: "The deal is closed" }));
      updateMission(step.mission_id, { status: "closed", next_check_at: null, follow_up_at: null, follow_up_note: null });
      appendEvent(step.mission_id, "mission.closed", { outcome: closed.outcome });
      return closed;
    }
  }
}

// ---- What the agent reads ------------------------------------------------------------------------------------

const when = (s: PathStep) => (s.at ? dayOf(s.at) : "no date");

/** The start of a written message, so a rewrite can begin from what is there: the subject and the first words. */
function previewTouch(t: PathStep): string {
  if (!t.message || (t.state !== "scheduled" && t.state !== "paused")) return "";
  const body = t.message.body.trim();
  if (!body) return t.kind === "linkedin" ? " | connection request with no note" : "";
  const words = body.split(/\s+/);
  return ` | ${t.message.subject ? `"${t.message.subject}": ` : ""}${words.slice(0, 22).join(" ")}${words.length > 22 ? "…" : ""}`;
}

function describeTouch(t: PathStep): string {
  const state = t.state === "done" ? "sent" : t.state;
  return `${t.touch_no} ${t.kind} ${when(t)} [${state}${t.state === "scheduled" ? `; ${t.message ? "written" : "not written yet"}, ${t.approval === "approved" ? "the seller approved it" : t.approval === "needs_approval" ? "needs the seller's approval" : "goes out on its own"}` : ""}]${previewTouch(t)}`;
}

/** The plan as the agent reads it at the start of every run: tasks with ids, each cadence with its touches, and who owns what. */
export function describePlan(steps: PathStep[]): string {
  const rows = steps.filter((s) => !isTouch(s) && (s.state !== "done" || s.kind === "close") && s.state !== "stopped");
  if (!rows.length) return "- nothing yet";
  return rows
    .map((s) => {
      const tags: string[] = [s.state];
      if (s.state === "scheduled" && s.edited_by === "seller") tags.push("the seller shaped this: propose changes, do not apply them");
      if (s.state === "removed" && s.edited_by === "seller") tags.push("the seller removed this: propose restoring it only if something new justifies it");
      if (s.state === "dismissed") tags.push("the seller declined this proposal");
      if (s.state === "paused" && s.stop_reason) tags.push(s.stop_reason);
      if (s.proposal) tags.push(`waiting on the seller: ${s.proposal.kind}`);
      if (s.kind === "close") return `- ${s.id}: Close | ${s.state === "done" ? `closed ${s.outcome}` : `target ${when(s)}`} [${tags.join("; ")}]`;
      const head = `${s.id}: ${s.title}${s.person ? ` (${s.person})` : ""} | owner ${s.owner}`;
      const bits = [head, s.kind === "outreach" ? `decide on ${when(s)}` : s.at ? `by ${when(s)}` : s.condition ? `waits for: ${s.condition}` : "no date"];
      if (s.angle) bits.push(`angle: ${s.angle}`);
      if (s.done_when) bits.push(`done when: ${s.done_when}`);
      if (s.condition && s.at) bits.push(`only if: ${s.condition}`);
      const touches = s.kind === "outreach" ? listTouches(s.id) : [];
      const line = `- ${bits.join(" | ")} [${tags.join("; ")}]`;
      return touches.length ? `${line}\n${touches.map((t) => `    ${t.id}: touch ${describeTouch(t)}`).join("\n")}` : line;
    })
    .join("\n");
}

/** What wakes the agent when something in the plan comes due: the work itself, with what it needs to do it. */
export function describeDue(due: PathStep[]): string {
  return due
    .map((s) => {
      if (s.parent_id) {
        const parent = getStep(s.parent_id);
        const total = parent ? listTouches(parent.id).length : 0;
        const head = `${s.id}: touch ${s.touch_no} of ${total} to ${s.person} by ${s.kind}.`;
        if (!s.message) return `${head} Gist: ${s.draft ?? "none"}.${s.detail ? ` Ask: ${s.detail}.` : ""} This one was planned before messages were written ahead, so write it now from what you know; if the facts have changed materially, say so before sending.`;
        const state = s.approval === "approved" ? "The seller approved exactly this text: send it with send_message, word for word." : s.approval === "needs_approval" ? "The seller has not approved it yet: send it with send_message as written and the approval card will ask them." : "It goes out on its own under the seller's rules: send it with send_message as written.";
        const text = [s.message.subject ? `Subject: ${s.message.subject}` : null, `Message: ${s.message.body}`, s.message.followup ? `Follow-up after they accept: ${s.message.followup}` : null].filter(Boolean).join("\n  ");
        return `${head} ${state} If the facts have changed since it was written, change the message first with plan_work (update this touch), which asks the seller to approve the new words, then send.\n  ${text}`;
      }
      if (s.kind === "outreach" && s.state === "paused") return `${s.id}: the pause on the cadence for ${s.person} has ended (${s.stop_reason ?? "paused"}). Resume it with resume, or stop it.`;
      if (s.kind === "outreach") return `${s.id}: the cadence for ${s.person} has reached its end with no reply. Decide: another person, another angle later, or wait for a signal. Then complete it, or plan what comes next.`;
      return `${s.id}: ${s.title}${s.person ? ` (${s.person})` : ""}${s.condition ? `, only if ${s.condition}` : ""}.${s.owner === "seller" ? " This is the seller's task: hand it to them now with what they need." : ""}`;
    })
    .join("\n- ");
}
