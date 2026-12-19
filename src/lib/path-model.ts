import type { HistoryItem, MissionView } from "./mission-state";
import { fmtDay } from "./dates";
import { extractQuestion } from "./question";
import { linkedinKindOf } from "./touch-kind";
import type { PathStep, StepKind, StepState } from "@/types";

export type NodeKind = HistoryItem["kind"] | StepKind | "here" | "approval" | "scope" | "suggestion" | "question" | "earlier" | "planning";
export type NodeTone = "normal" | "signal" | "setback" | "win" | "needs" | "lost" | "proposal";

/** What a node opens in the panel beside the road. */
export type NodeRef =
  | { type: "approval" | "scope"; id: string }
  | { type: "task"; id: string }
  | { type: "suggestion"; id: string }
  | { type: "question" }
  | { type: "step"; id: string }
  | { type: "touch"; id: string }
  | { type: "past" }
  | { type: "earlier" };

export interface PathNode {
  key: string;
  phase: "past" | "now" | "ahead" | "close";
  kind: NodeKind;
  title: string;
  detail?: string | null;
  person?: string | null;
  at?: string | null;
  tone: NodeTone;
  /** Past nodes and a closed deal cannot be changed by anyone. */
  locked: boolean;
  isDemo?: boolean;
  stepId?: string;
  ref?: NodeRef;
  condition?: string | null;
  /** Who does it. A seller's task is theirs to do; everything else Aberto runs. */
  owner?: "agent" | "seller";
  /** A cadence: how many touches it has and how many have gone out. */
  touches?: { total: number; sent: number };
  /** The channels a sequence reaches the person on. */
  channels?: ("email" | "linkedin")[];
  /** A cadence with written messages the seller has not yet approved: how many wait, out of how many are written. The seller approves them all at once. */
  toApprove?: { waiting: number; total: number };
  /** A cadence's touches, one line each, shown when the timeline expands the sequence. */
  children?: PathNode[];
  /** A touch of a cadence: which one, how many there are, and where it stands. */
  touch?: { no: number; total: number; state: StepState; written: boolean; needsApproval: boolean; approved: boolean; parentKey: string };
  /** Why a paused cadence is paused. */
  note?: string | null;
  /** Aberto has a change to this step waiting for the seller. */
  proposalKind?: string;
  /** Carries the "You are here" marker. */
  here?: boolean;
  outcome?: "won" | "lost" | null;
  /** A placeholder while Aberto is still planning. */
  skeleton?: boolean;
}

const HERE_WORDS: Record<string, string> = {
  working: "Aberto is working",
  awaiting_seller: "Waiting for you",
  awaiting_signal: "Watching for signals",
  scheduled: "Waiting for the next step",
  paused: "Paused",
  milestone: "Milestone reached",
};

const FIT_WORDS: Record<string, string> = { strong: "strong fit", partial: "partial fit", weak: "weak fit", unclear: "fit unclear" };

/** Aberto's research is one moment on the road, not four: it found the account, the people, and judged the fit. */
const FOLDED_INTO_RESEARCH = new Set<string>(["start", "research", "fit"]);

const TITLE_WORDS = 8;

/**
 * A task for the seller as a short title and whatever is left over. New tasks arrive with a short title; one made before that
 * rule, whose title is a whole paragraph, is cut at a word boundary so every row stays readable and nothing is lost.
 */
export function splitTaskTitle(action: string): { title: string; rest: string | null } {
  const words = action.trim().split(/\s+/).filter(Boolean);
  if (words.length <= TITLE_WORDS) return { title: action.trim(), rest: null };
  return { title: `${words.slice(0, TITLE_WORDS).join(" ").replace(/[,:;.]+$/, "")}…`, rest: action.trim() };
}

/** A task the seller has not yet accepted shows on the road, in amber, where it would go. */
const isGhost = (s: PathStep) => s.kind !== "close" && !s.parent_id && !!s.proposal && (s.state === "proposed" || (s.state === "removed" && s.proposal.kind === "restore"));

/** How many of a cadence's written messages wait for the seller's approval, or undefined when none do. */
function approvalCount(touches: PathStep[]): { waiting: number; total: number } | undefined {
  const written = touches.filter((t) => t.state === "scheduled" && !!t.message);
  const waiting = written.filter((t) => t.approval === "needs_approval").length;
  return waiting ? { waiting, total: written.length } : undefined;
}

/** The touches of a cadence as lines of their own. Skipped touches are gone from the plan, so they are not listed. */
function touchNodes(cadence: PathStep, touches: PathStep[]): PathNode[] {
  const live = touches.filter((t) => t.state !== "removed" && t.state !== "dismissed").sort((a, b) => (a.touch_no ?? 0) - (b.touch_no ?? 0));
  return live.map((t, i) => ({
    key: `x-${t.id}`,
    phase: t.state === "done" ? "past" : "ahead",
    kind: t.kind,
    title: `${t.kind === "linkedin" ? (linkedinKindOf(t, live) === "message" ? "LinkedIn message" : "LinkedIn request") : "Email"} ${t.touch_no ?? i + 1} of ${live.length}`,
    detail: t.draft,
    person: cadence.person,
    at: t.at,
    tone: "normal",
    locked: t.state === "done",
    stepId: t.id,
    ref: { type: "touch", id: t.id },
    touch: { no: t.touch_no ?? i + 1, total: live.length, state: t.state, written: !!t.message, needsApproval: !!t.message && t.approval === "needs_approval" && t.state === "scheduled", approved: t.approval === "approved", parentKey: `s-${cadence.id}` },
    // A paused sequence says why once, on the sequence; its touches only say they are paused.
    note: t.state === "stopped" ? t.stop_reason : null,
  }));
}

/** When a task next needs attention: a cadence by its next touch, anything else by its date. Tasks waiting on something go last. */
function nextAt(s: PathStep, steps: PathStep[]): string {
  if (s.kind === "outreach") {
    const next = steps.filter((t) => t.parent_id === s.id && (t.state === "scheduled" || t.state === "paused" || t.state === "proposed")).sort((a, b) => (a.touch_no ?? 0) - (b.touch_no ?? 0))[0];
    if (next?.at) return next.at;
  }
  return s.at ?? "9999";
}

/** Aberto's last message, if it ended with a question and the seller has not answered since. */
export function openQuestion(view: MissionView): ReturnType<typeof extractQuestion> {
  const lastAgent = [...view.feed].reverse().find((f) => f.kind === "agent");
  if (!lastAgent) return null;
  const answered = view.feed.some((f) => f.kind === "seller" && f.seq > lastAgent.seq);
  return answered ? null : extractQuestion(lastAgent.title);
}

/** What the resting marker says. When Aberto is waiting but nothing is open, it says why, from what Aberto last said or what went wrong. */
function restingWords(view: MissionView): string {
  if (view.status !== "awaiting_seller") return HERE_WORDS[view.status] ?? "Watching for signals";
  const failure = [...view.feed].reverse().find((f) => f.kind === "system" && f.status === "failed");
  const lastAgent = [...view.feed].reverse().find((f) => f.kind === "agent");
  if (failure && (!lastAgent || failure.seq > lastAgent.seq)) return "Aberto stopped: press Wake now to continue";
  return "Aberto finished and is waiting for your reply in the chat";
}

/** The whole road: what happened (read-only), what needs the seller now, what is scheduled, and the close. */
export function buildPath(view: MissionView): PathNode[] {
  const nodes: PathNode[] = [];
  const company = view.mission?.company ?? "the account";

  const people = Object.values(view.stakeholders).filter((s) => !s.is_missing_role).length;
  if (people || view.fit) {
    const parts = [people ? `${people} ${people === 1 ? "person" : "people"} found` : null, view.fit ? FIT_WORDS[view.fit.verdict] ?? view.fit.verdict : null].filter(Boolean) as string[];
    const said = parts.join(" · ");
    nodes.push({ key: "researched", phase: "past", kind: "research", title: `Researched ${company}`, detail: said ? said.charAt(0).toUpperCase() + said.slice(1) : null, at: view.mission?.created_at ?? null, tone: "normal", locked: true, ref: { type: "past" } });
  }

  for (const h of [...view.history].sort((a, b) => a.seq - b.seq)) {
    if (FOLDED_INTO_RESEARCH.has(h.kind)) continue;
    nodes.push({ key: h.key, phase: "past", kind: h.kind, title: h.title, detail: h.detail, person: h.person, at: h.at, tone: h.tone, locked: true, isDemo: h.isDemo, ref: { type: "past" } });
  }

  const steps = Object.values(view.steps);
  const close = steps.find((s) => s.kind === "close") ?? null;
  const closed = view.status === "closed" || close?.state === "done";

  const now: PathNode[] = [];
  for (const p of Object.values(view.pending)) {
    const scope = p.payload?.kind === "scope";
    now.push({ key: `p-${p.interruptId}`, phase: "now", kind: scope ? "scope" : "approval", title: scope ? "Save your preference?" : `Approve: ${String(p.payload?.summary ?? "a message")}`, tone: "needs", locked: false, ref: { type: scope ? "scope" : "approval", id: p.interruptId } });
  }
  for (const t of Object.values(view.tasks).filter((x) => x.status === "open")) {
    now.push({ key: `t-${t.id}`, phase: "now", kind: "task", title: splitTaskTitle(t.action).title, person: t.person, tone: "needs", locked: false, ref: { type: "task", id: t.id } });
  }
  for (const s of view.suggestions) {
    now.push({ key: `m-${s.company}`, phase: "now", kind: "suggestion", title: `Start a mission for ${s.company}?`, tone: "needs", locked: false, ref: { type: "suggestion", id: s.company } });
  }
  // Aberto ended its last run by asking the seller something in chat. Say what, instead of only that it is waiting.
  const asked = !now.length && view.status === "awaiting_seller" ? openQuestion(view) : null;
  if (asked) now.push({ key: "question", phase: "now", kind: "question", title: "Aberto has a question for you", detail: asked.question, tone: "needs", locked: false, ref: { type: "question" } });
  if (!now.length && !closed) now.push({ key: "here", phase: "now", kind: "here", title: restingWords(view), tone: "normal", locked: false });
  if (now.length) now[0].here = true;
  nodes.push(...now);

  const ahead = steps
    .filter((x) => !x.parent_id && ((x.kind !== "close" && (x.state === "scheduled" || x.state === "paused")) || isGhost(x)))
    .sort((a, b) => nextAt(a, steps).localeCompare(nextAt(b, steps)) || a.created_at.localeCompare(b.created_at));
  for (const s of ahead) {
    const ghost = isGhost(s);
    const mine = steps.filter((t) => t.parent_id === s.id);
    const sent = mine.filter((t) => t.state === "done").length;
    const next = s.kind === "outreach" ? nextAt(s, steps) : null;
    nodes.push({
      key: `s-${s.id}`,
      phase: "ahead",
      kind: s.kind,
      title: s.title,
      detail: s.kind === "outreach" ? [`${mine.length} touches`, sent ? `${sent} sent` : null, s.state === "paused" ? null : next && next !== "9999" ? `next ${fmtDay(next)}` : null].filter(Boolean).join(" · ") : s.detail && s.owner !== "seller" ? s.detail : null,
      person: s.person,
      at: s.kind === "outreach" ? (next && next !== "9999" ? next : s.at) : s.at,
      tone: ghost ? "proposal" : s.kind === "watch" ? "signal" : "normal",
      locked: false,
      stepId: s.id,
      ref: { type: "step", id: s.id },
      condition: s.condition,
      owner: s.owner,
      touches: s.kind === "outreach" ? { total: mine.length, sent } : undefined,
      channels: s.kind === "outreach" ? ([...new Set(mine.map((t) => t.kind).filter((k): k is "email" | "linkedin" => k === "email" || k === "linkedin"))]) : undefined,
      toApprove: s.kind === "outreach" && !ghost && s.state === "scheduled" && view.mission?.play_approved_at ? approvalCount(mine) : undefined,
      note: s.state === "paused" ? s.stop_reason : null,
      proposalKind: s.proposal?.kind,
      children: s.kind === "outreach" ? touchNodes(s, mine) : undefined,
    });
  }
  // Aberto is still laying out the plan.
  if (view.status === "working" && !ahead.length && !closed) {
    for (let i = 0; i < 3; i++) nodes.push({ key: `plan-${i}`, phase: "ahead", kind: "planning", title: "", tone: "normal", locked: false, skeleton: true });
  }

  const outcome = close?.outcome ?? null;
  nodes.push({
    key: "close",
    phase: "close",
    kind: "close",
    title: outcome === "won" ? "Closed won" : outcome === "lost" ? "Closed lost" : "Close",
    detail: closed ? null : close?.at ? null : "Aberto calls it won or lost, you confirm",
    at: close?.at ?? null,
    tone: outcome === "won" ? "win" : outcome === "lost" ? "lost" : "normal",
    locked: closed,
    stepId: close?.id,
    ref: { type: "step", id: close?.id ?? "" },
    proposalKind: close?.proposal?.kind,
    outcome,
  });
  return nodes;
}

/** Every node a seller can pick on the timeline, a cadence's touches included. */
export const withTouches = (nodes: PathNode[]): PathNode[] => nodes.flatMap((n) => [n, ...(n.children ?? [])]);

/** The first thing waiting on the seller: what the panel opens to by default. */
export function firstAttentionKey(nodes: PathNode[]): string | null {
  const now = nodes.find((n) => n.phase === "now" && n.kind !== "here");
  if (now) return now.key;
  const proposal = nodes.find((n) => !!n.proposalKind);
  if (proposal) return proposal.key;
  // A sequence with written messages waiting for the seller's approval.
  return nodes.find((n) => !!n.toApprove && !!n.toApprove.waiting)?.key ?? null;
}

/**
 * The task that is selected when the seller has not picked one. There is always one: what is waiting on them, else what comes next,
 * else the last thing that happened, else the close. The resting "You are here" marker and loading placeholders are never selected.
 */
export function defaultSelectedKey(nodes: PathNode[]): string | null {
  const real = nodes.filter((n) => !n.skeleton && n.kind !== "here" && n.kind !== "earlier");
  const close = real.find((n) => n.phase === "close");
  return (
    firstAttentionKey(nodes) ??
    real.find((n) => n.phase === "ahead")?.key ??
    // A deal that has closed ends on its outcome, not on the last thing before it.
    (close?.locked ? close.key : null) ??
    [...real].reverse().find((n) => n.phase === "past")?.key ??
    close?.key ??
    null
  );
}

/** Steps and proposals waiting for the seller, newest first. */
export function proposals(view: MissionView): PathStep[] {
  return Object.values(view.steps)
    .filter((s) => !!s.proposal && s.state !== "done" && s.state !== "dismissed")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/** What Aberto's play for an account holds, for the one approval that covers it. */
export interface PlaySummary {
  people: number;
  sequences: number;
  messages: number;
  linkedinActions: number;
  tasksForYou: number;
  tasksForAgent: number;
  firstDay: string | null;
  /** Each sequence's angle, in order, for the seller to take in at a glance. */
  angles: { person: string | null; title: string; angle: string | null }[];
}

/**
 * The play, when it is waiting for the seller's one approval: Aberto has laid it out (and is not still at it), it holds something to run,
 * and it has not been approved yet. Null before that, and for good once it is approved.
 */
export function playToApprove(view: MissionView): PlaySummary | null {
  if (view.status === "closed" || view.status === "working") return null;
  if (view.mission?.play_approved_at) return null;
  const steps = Object.values(view.steps);
  const cadences = steps.filter((s) => s.kind === "outreach" && !s.parent_id && s.state === "scheduled");
  const tasks = steps.filter((s) => !s.parent_id && s.kind !== "close" && s.kind !== "outreach" && s.state === "scheduled");
  if (!cadences.length && !tasks.length) return null;
  const touches = steps.filter((t) => !!t.parent_id && t.state === "scheduled" && cadences.some((c) => c.id === t.parent_id));
  const days = touches.map((t) => t.at).filter((a): a is string => !!a).sort();
  return {
    people: new Set(cadences.map((c) => c.person ?? c.id)).size,
    sequences: cadences.length,
    messages: touches.length,
    linkedinActions: touches.filter((t) => t.kind === "linkedin").length,
    tasksForYou: tasks.filter((t) => t.owner === "seller").length,
    tasksForAgent: tasks.filter((t) => t.owner !== "seller").length,
    firstDay: days[0] ?? null,
    angles: cadences.map((c) => ({ person: c.person, title: c.title, angle: c.angle })),
  };
}

/** Sequences with written messages the seller has not yet approved. One approval covers a whole sequence, so each counts once. */
export function sequencesToApprove(view: MissionView): { cadence: PathStep; waiting: number; total: number; first: PathStep }[] {
  // Until the play is approved, its one approval covers every sequence in it.
  if (!view.mission?.play_approved_at) return [];
  const steps = Object.values(view.steps);
  return steps
    .filter((s) => s.kind === "outreach" && !s.parent_id && s.state === "scheduled")
    .flatMap((cadence) => {
      const touches = steps.filter((t) => t.parent_id === cadence.id).sort((a, b) => (a.touch_no ?? 0) - (b.touch_no ?? 0));
      const count = approvalCount(touches);
      const first = touches.find((t) => t.state === "scheduled" && !!t.message && t.approval === "needs_approval");
      return count && first ? [{ cadence, ...count, first }] : [];
    });
}

export function needsYouCount(view: MissionView): number {
  const open = Object.keys(view.pending).length + Object.values(view.tasks).filter((t) => t.status === "open").length + view.suggestions.length;
  // The question is on the path only when nothing else is waiting, so it is counted only then.
  const question = !open && view.status === "awaiting_seller" && openQuestion(view) ? 1 : 0;
  return open + proposals(view).length + sequencesToApprove(view).length + (playToApprove(view) ? 1 : 0) + question;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
// "Email to Mira" reads "the email to Mira"; a name such as LinkedIn keeps its capitals.
const lowerFirst = (s: string) => (/^[A-Z][a-z]*\b/.test(s) && !/^[A-Z][a-z]*[A-Z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** What Aberto is waiting on the seller for, the most pressing first, in a few words. Null when nothing is. */
export function waitingOn(view: MissionView): string | null {
  const asked = Object.values(view.pending)[0]?.payload as Record<string, unknown> | undefined;
  if (asked) return asked.kind === "scope" ? "answer Aberto's question" : typeof asked.summary === "string" && asked.summary ? `approve the ${lowerFirst(asked.summary)}` : "approve what Aberto drafted";
  if (playToApprove(view)) return "approve the play";
  const sequences = sequencesToApprove(view).length;
  if (sequences) return `approve ${plural(sequences, "sequence")}`;
  const changes = proposals(view).length;
  if (changes) return `review ${plural(changes, "change")} to the play`;
  const tasks = Object.values(view.tasks).filter((t) => t.status === "open").length;
  if (tasks) return `${plural(tasks, "task")} for you`;
  if (view.suggestions.length) return `${plural(view.suggestions.length, "account")} to consider`;
  if (view.status === "awaiting_seller" && openQuestion(view)) return "answer Aberto's question";
  return null;
}

/** Old moments fold into one row so the road opens near where the seller is. The last few stay in view. */
export const KEEP_RECENT = 3;

export function collapseHistory(nodes: PathNode[], expanded: boolean): PathNode[] {
  // The research moment is the road's first node and is never folded.
  const past = nodes.filter((n) => n.phase === "past" && n.key !== "researched");
  if (expanded || past.length <= KEEP_RECENT + 1) return nodes;
  const hidden = past.length - KEEP_RECENT;
  const hiddenKeys = new Set(past.slice(0, hidden).map((n) => n.key));
  const fold: PathNode = { key: "earlier", phase: "past", kind: "earlier", title: `${hidden} earlier moments`, detail: "Show them", tone: "normal", locked: true, ref: { type: "earlier" } };
  const rest = nodes.filter((n) => !hiddenKeys.has(n.key));
  const at = rest.findIndex((n) => n.phase === "past" && n.key !== "researched");
  return [...rest.slice(0, at), fold, ...rest.slice(at)];
}

/**
 * The path laid on a calendar: every row that has a day, by day, and the rows that have none yet.
 * A sequence appears as its touches, not as itself (its day is only the next touch again). What waits on the seller now is
 * put on today. Folded and loading rows are left out.
 */
export function calendarItems(nodes: PathNode[], today: string): { byDay: Record<string, PathNode[]>; undated: PathNode[] } {
  const byDay: Record<string, PathNode[]> = {};
  const undated: PathNode[] = [];
  const put = (day: string, n: PathNode) => (byDay[day] ??= []).push(n);
  for (const n of withTouches(nodes)) {
    if (n.skeleton || n.kind === "here" || n.kind === "earlier") continue;
    if (n.children?.length) continue;
    if (n.phase === "now") put(today, n);
    else if (n.at) put(n.at.slice(0, 10), n);
    else undated.push(n);
  }
  for (const day of Object.keys(byDay)) byDay[day].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  return { byDay, undated };
}
