import type { Brief, HumanTask, LokiEvent, Mission, MissionStatus, PathStep, Plan, Stakeholder } from "@/types";

export interface FeedItem {
  key: string;
  seq: number;
  kind: "agent" | "tool" | "signal" | "reply" | "system" | "seller" | "memory" | "task";
  title: string;
  detail?: string;
  result?: string;
  /** running: under way. awaiting: done as far as Aberto can go, and waiting on the seller's approval or answer. */
  status?: "running" | "awaiting" | "executed" | "queued" | "failed" | "handed_off" | "unavailable" | "rejected" | "deferred";
  isDemo?: boolean;
  /** For the seller's own messages: what they were looking at when they wrote it. */
  about?: string;
  sources?: { title: string; url: string }[];
  at?: string;
}

/** One thing that already happened on the deal. Built from the event log, which only grows, so it can never be edited. */
export interface HistoryItem {
  key: string;
  seq: number;
  at: string;
  kind: "start" | "research" | "fit" | "email" | "linkedin" | "signal" | "reply" | "meeting" | "task" | "setback" | "win" | "info";
  title: string;
  detail?: string;
  person?: string;
  tone: "normal" | "signal" | "setback" | "win";
  isDemo?: boolean;
}

export interface MissionView {
  mission: Mission | null;
  stakeholders: Record<string, Stakeholder>;
  feed: FeedItem[];
  tasks: Record<string, HumanTask>;
  pending: Record<string, { interruptId: string; payload: any }>;
  plans: { current: Plan | null; previous: Plan | null };
  status: MissionStatus;
  lastSeq: number;
  lastMoved: string | null;
  replan: { stakeholderId: string | null; at: number } | null;
  demoTriggers: number[];
  linkedin: Record<string, { status: string; label: string }>;
  fit: { verdict: string; reasons: string[]; alternative: string | null; overridden: boolean } | null;
  suggestions: { company: string; domain: string | null; why: string }[];
  brief: Brief | null;
  steps: Record<string, PathStep>;
  history: HistoryItem[];
  /** What each tool call was asked to do, so its result can be named in the history. */
  calls: Record<string, { tool: string; args: Record<string, any> }>;
  /**
   * Counts graph.updated events (a write landed) and graph.sync events (writes were queued, or one failed). The knowledge graph
   * refetches when it changes, which also tells it how many writes are under way; the events never reach the feed or the history.
   */
  graphVersion: number;
}

export const TOOL_TITLES: Record<string, string> = {
  web_search: "Searching the web",
  find_people: "Looking for people",
  check_account_signals: "Checking for signals",
  assess_fit: "Judging the fit",
  suggest_new_mission: "Suggesting a new mission",
  find_work_email: "Finding a work email",
  create_human_task: "Creating a task for you",
  send_message: "Preparing a message",
  save_account_finding: "Recording a finding",
  recall_account: "Remembering the account",
  save_seller_preference: "Saving your preference",
  set_plan: "Updating the plan",
  set_brief: "Writing the account brief",
  plan_work: "Planning the work",
  record_outcome: "Noting what happened",
  finish_run: "Wrapping up",
  get_account_context: "Looking at account context",
  create_outreach: "Starting a sequence",
};

const RUN_TITLES: Record<string, string> = {
  start: "Starting the mission",
  seller_message: "Reading your message",
  heartbeat: "Woke up for something new",
  follow_up: "Waking for a follow-up",
  resume: "Back to work after your decision",
  pause_pending: "Setting the pending approval aside",
  plan_path: "Laying out the plan",
};

export function initialView(snapshot: { mission: Mission }): MissionView {
  return {
    mission: snapshot.mission,
    stakeholders: {},
    feed: [],
    tasks: {},
    pending: {},
    plans: { current: null, previous: null },
    status: snapshot.mission.status,
    lastSeq: 0,
    lastMoved: null,
    replan: null,
    demoTriggers: [],
    linkedin: {},
    fit: null,
    suggestions: [],
    brief: null,
    steps: {},
    history: [{ key: "start", seq: 0, at: snapshot.mission.created_at, kind: "start", title: "Mission started", detail: snapshot.mission.goal, tone: "normal" }],
    calls: {},
    graphVersion: 0,
  };
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

function pushFeed(feed: FeedItem[], item: FeedItem): FeedItem[] {
  return [...feed, item];
}

/** Names the tool results worth a place in the history of the deal. */
function historyFromResult(ev: LokiEvent, call: { tool: string; args: Record<string, any> } | undefined): HistoryItem | null {
  const p = ev.payload as Record<string, any>;
  const tool = str(p.tool);
  const status = str(p.status);
  const base = { key: `e-${ev.seq}`, seq: ev.seq, at: ev.created_at, tone: "normal" as const };
  if (tool === "find_people" && status === "executed" && !/^No people/.test(str(p.summary))) return { ...base, kind: "research", title: "Mapped the buying group", detail: str(p.summary) };
  if (tool === "assess_fit" && status === "executed") return { ...base, kind: "fit", title: `Judged the fit: ${str(call?.args.verdict) || "assessed"}`, detail: str(call?.args.reasons?.[0]) || undefined };
  if (tool === "send_message") {
    const who = str(call?.args.recipient_name) || "them";
    const linkedin = call?.args.channel === "linkedin";
    if (status === "executed") return { ...base, kind: "email", title: `Emailed ${who}`, person: who, detail: str(call?.args.subject) || undefined };
    if (status === "queued") return { ...base, kind: "linkedin", title: `LinkedIn ${linkedin ? "note" : "message"} queued for ${who}`, person: who };
    if (status === "rejected") return { ...base, kind: "info", title: `You rejected the message to ${who}`, person: who };
  }
  return null;
}

/** Updates the row for one of Aberto's steps, if the feed has it. */
function patchStep(feed: FeedItem[], actionId: string, patch: Pick<FeedItem, "status" | "result">): FeedItem[] {
  const key = `a-${actionId}`;
  return feed.some((f) => f.key === key) ? feed.map((f) => (f.key === key ? { ...f, ...patch } : f)) : feed;
}

/** Steps still marked as under way when a run stops: none of them is still being worked on. */
function settleOpenSteps(feed: FeedItem[], to: "awaiting" | "deferred" | "failed"): FeedItem[] {
  if (!feed.some((f) => f.kind === "tool" && f.status === "running")) return feed;
  const result = to === "awaiting" ? "Waiting for you" : to === "failed" ? "Stopped when the run failed" : undefined;
  return feed.map((f) => (f.kind === "tool" && f.status === "running" ? { ...f, status: to, ...(result && !f.result ? { result } : {}) } : f));
}

export function applyEvent(view: MissionView, ev: LokiEvent): MissionView {
  if (ev.seq <= view.lastSeq) return view;
  const p = ev.payload as Record<string, any>;
  const next: MissionView = { ...view, lastSeq: ev.seq };
  const row = (item: Omit<FeedItem, "key" | "seq"> & { key?: string }): FeedItem => ({ key: item.key ?? `e-${ev.seq}`, seq: ev.seq, at: ev.created_at, ...item });

  switch (ev.type) {
    case "run.started":
      next.status = "working";
      next.lastMoved = null;
      next.feed = pushFeed(view.feed, row({ kind: "system", title: RUN_TITLES[str(p.kind)] ?? "Working" }));
      break;
    case "run.ended":
      next.status = (p.state as MissionStatus) ?? "awaiting_signal";
      // Nothing is under way once a run ends: a step it left open is waiting on the seller, or was left for later.
      next.feed = settleOpenSteps(view.feed, Object.keys(view.pending).length ? "awaiting" : "deferred");
      if (p.note) next.feed = pushFeed(next.feed, row({ kind: "system", title: str(p.note) }));
      break;
    case "run.failed":
      next.status = "awaiting_seller";
      next.feed = pushFeed(settleOpenSteps(view.feed, "failed"), row({ kind: "system", title: "Something went wrong", detail: str(p.message), status: "failed" }));
      break;
    case "agent.message":
      next.feed = pushFeed(view.feed, row({ kind: "agent", title: str(p.text) }));
      break;
    case "seller.message":
      next.feed = pushFeed(view.feed, row({ kind: "seller", title: str(p.text), about: str((p.context as { label?: unknown } | undefined)?.label) || undefined }));
      break;
    case "tool.call": {
      if (str(p.tool) === "finish_run") break;
      const key = `a-${str(p.actionId)}`;
      next.calls = { ...view.calls, [str(p.actionId)]: { tool: str(p.tool), args: (p.args ?? {}) as Record<string, any> } };
      if (view.feed.some((f) => f.key === key)) break;
      next.feed = pushFeed(view.feed, row({ key, kind: "tool", title: TOOL_TITLES[str(p.tool)] ?? str(p.tool), detail: str(p.why) || undefined, status: "running" }));
      break;
    }
    case "tool.result": {
      if (str(p.tool) === "finish_run") break;
      const key = `a-${str(p.actionId)}`;
      const patch = { status: p.status as FeedItem["status"], result: str(p.summary) || undefined, sources: Array.isArray(p.sources) ? p.sources : undefined };
      if (view.feed.some((f) => f.key === key)) next.feed = view.feed.map((f) => (f.key === key ? { ...f, ...patch } : f));
      else next.feed = pushFeed(view.feed, row({ key, kind: "tool", title: TOOL_TITLES[str(p.tool)] ?? str(p.tool), ...patch }));
      const h = historyFromResult(ev, view.calls[str(p.actionId)]);
      if (h) next.history = [...view.history, h];
      break;
    }
    case "stakeholder.updated": {
      const s = p.stakeholder as Stakeholder;
      next.stakeholders = { ...view.stakeholders, [s.id]: s };
      if (s.prev_priority !== null && s.prev_priority !== s.priority) next.lastMoved = s.id;
      break;
    }
    case "stakeholder.removed": {
      const { [str(p.id)]: _removed, ...rest } = view.stakeholders;
      next.stakeholders = rest;
      break;
    }
    case "plan.updated": {
      const plan = p.plan as Plan;
      next.plans = { current: plan, previous: view.plans.current };
      if (plan.trigger_event_id !== null && view.plans.current) next.replan = { stakeholderId: view.lastMoved, at: ev.seq };
      next.feed = pushFeed(view.feed, row({ kind: "system", title: "Updated the plan", detail: plan.headline }));
      break;
    }
    case "approval.requested":
    case "scope.requested":
      next.pending = { ...view.pending, [str(p.interruptId)]: { interruptId: str(p.interruptId), payload: p } };
      // The step that asked stops at the seller: it is not still being worked on.
      if (p.actionId) next.feed = patchStep(view.feed, str(p.actionId), { status: "awaiting", result: "Waiting for your approval" });
      break;
    case "approval.resolved":
    case "scope.resolved": {
      const { [str(p.interruptId)]: asked, ...rest } = view.pending;
      next.pending = rest;
      const actionId = str(asked?.payload?.actionId);
      if (actionId && ev.type === "approval.resolved") {
        next.feed = patchStep(view.feed, actionId,
          p.decision === "approve" ? { status: "running", result: "Approved, sending" }
          : p.decision === "reject" ? { status: "rejected", result: "You rejected it" }
          : { status: "deferred", result: p.by === "system" ? "Set aside because something new came in" : "Left for later" });
      }
      const title =
        ev.type === "scope.resolved"
          ? p.by === "system" ? "Saved your preference for this account while something new came in" : p.scope === "future" ? "Saved for future similar accounts" : "Saved for this account only"
          : p.decision === "approve" ? "You approved it"
          : p.decision === "reject" ? "You rejected it"
          : p.by === "system" ? "Paused your pending approval because something new came in"
          : "You decided to handle it later";
      next.feed = pushFeed(next.feed, row({ kind: "system", title }));
      break;
    }
    case "signal.demo":
      next.demoTriggers = [...view.demoTriggers, ev.seq];
      next.history = [...view.history, { key: `e-${ev.seq}`, seq: ev.seq, at: ev.created_at, kind: "signal", title: "New signal", detail: str(p.summary), tone: "signal", isDemo: true }];
      next.feed = pushFeed(view.feed, row({ kind: "signal", title: "New signal", detail: str(p.summary), isDemo: true, sources: p.source_url ? [{ title: "Source (staged)", url: str(p.source_url) }] : undefined }));
      break;
    case "reply.demo":
      next.demoTriggers = [...view.demoTriggers, ev.seq];
      next.history = [...view.history, { key: `e-${ev.seq}`, seq: ev.seq, at: ev.created_at, kind: "reply", title: `Reply from ${str(p.from)}`, detail: str(p.text), person: str(p.from), tone: "normal", isDemo: true }];
      next.feed = pushFeed(view.feed, row({ kind: "reply", title: `Reply from ${str(p.from)}`, detail: str(p.text), isDemo: true }));
      break;
    case "path.missing":
      next.feed = pushFeed(view.feed, row({ kind: "system", title: str(p.note) || "Aberto could not lay out the plan.", status: "failed" }));
      break;
    case "heartbeat.checked":
      next.feed = pushFeed(view.feed, row({ kind: "system", title: str(p.note) || "Checked. Nothing new." }));
      break;
    case "actions.paused":
      next.feed = pushFeed(view.feed, row({ kind: "system", title: `Paused ${p.count} pending action${p.count === 1 ? "" : "s"} after the reply` }));
      break;
    case "mission.suggested": {
      const company = str(p.company);
      if (!view.suggestions.some((s) => s.company === company)) {
        next.suggestions = [...view.suggestions, { company, domain: typeof p.domain === "string" ? p.domain : null, why: str(p.why) }];
      }
      break;
    }
    case "fit.assessed": {
      const reasons = Array.isArray(p.reasons) ? (p.reasons as string[]) : [];
      next.fit = { verdict: str(p.verdict), reasons, alternative: typeof p.alternative === "string" ? p.alternative : null, overridden: !!p.overridden };
      next.feed = pushFeed(view.feed, row({ kind: "system", title: `Fit: ${str(p.verdict)}`, detail: reasons.join(". ") || undefined }));
      break;
    }
    case "fit.overridden":
      if (view.fit) next.fit = { ...view.fit, overridden: true };
      next.feed = pushFeed(view.feed, row({ kind: "system", title: "You chose to pursue this account anyway" }));
      break;
    case "linkedin.touch": {
      const status = str(p.status);
      next.linkedin = { ...view.linkedin, [str(p.stakeholderId)]: { status, label: str(p.label) } };
      if (status !== "queued" && status !== "failed") next.history = [...view.history, { key: `e-${ev.seq}`, seq: ev.seq, at: ev.created_at, kind: "linkedin", title: `LinkedIn: ${str(p.label)}`, person: str(p.name), tone: "normal" }];
      next.feed = pushFeed(view.feed, row({ kind: "system", title: `LinkedIn: ${str(p.label)}, ${str(p.name)}`, status: status === "queued" ? "queued" : status === "failed" ? "failed" : "executed" }));
      break;
    }
    case "reply.linkedin":
      next.history = [...view.history, { key: `e-${ev.seq}`, seq: ev.seq, at: ev.created_at, kind: "reply", title: `Reply from ${str(p.from)} on LinkedIn`, detail: str(p.text), person: str(p.from), tone: "normal" }];
      next.feed = pushFeed(view.feed, row({ kind: "reply", title: `Reply from ${str(p.from)} on LinkedIn`, detail: `${str(p.text)}${p.via ? ` (via ${str(p.via)})` : ""}` }));
      break;
    case "enrich.found":
      next.feed = pushFeed(view.feed, row({ kind: "system", title: `Found a work email for ${str(p.name)}`, detail: `${str(p.email)} (${str(p.status).toLowerCase().replace(/_/g, " ")})${p.note ? `. ${str(p.note)}` : ""}` }));
      break;
    case "enrich.not_found":
      next.feed = pushFeed(view.feed, row({ kind: "system", title: `No email found for ${str(p.name)}`, detail: str(p.reason) || undefined }));
      break;
    case "enrich.failed":
      next.feed = pushFeed(view.feed, row({ kind: "system", title: `Could not look up ${str(p.name)}'s email`, detail: str(p.message), status: "failed" }));
      break;
    case "memory.loaded":
      next.feed = pushFeed(view.feed, row({ kind: "memory", title: `Applying your preference: ${str(p.text)}` }));
      break;
    case "memory.saved":
      break;
    case "task.created": {
      const t = p.task as HumanTask;
      next.tasks = { ...view.tasks, [t.id]: t };
      break;
    }
    case "task.updated": {
      const t = p.task as HumanTask;
      next.tasks = { ...view.tasks, [t.id]: t };
      if (t.status === "done" && !view.history.some((h) => h.key === `t-${t.id}`)) {
        next.history = [...view.history, { key: `t-${t.id}`, seq: ev.seq, at: ev.created_at, kind: "task", title: `You: ${t.action}`, person: t.person, tone: "normal" }];
      }
      break;
    }
    case "brief.updated":
      next.brief = p.brief as Brief;
      break;
    case "step.updated": {
      const step = p.step as PathStep;
      next.steps = { ...view.steps, [step.id]: step };
      break;
    }
    case "timeline.outcome": {
      const kind = str(p.kind) === "setback" ? "setback" : str(p.kind) === "win" ? "win" : str(p.kind) === "meeting" ? "meeting" : "info";
      next.history = [...view.history, { key: `e-${ev.seq}`, seq: ev.seq, at: ev.created_at, kind, title: str(p.title), detail: str(p.detail) || undefined, person: str(p.person) || undefined, tone: kind === "setback" ? "setback" : kind === "win" ? "win" : "normal" }];
      break;
    }
    case "play.approved":
      if (view.mission) next.mission = { ...view.mission, play_approved_at: str(p.at) || ev.created_at };
      break;
    case "mission.updated":
      // What was learned about the company itself, such as its logo, reaches an open room as it is found.
      if (view.mission) next.mission = { ...view.mission, ...(p.logo_url ? { logo_url: str(p.logo_url) } : {}), ...(p.domain ? { domain: str(p.domain) } : {}) };
      break;
    case "graph.updated":
    case "graph.sync":
      next.graphVersion = view.graphVersion + 1;
      break;
    case "mission.closed":
      next.status = "closed";
      break;
    default:
      break;
  }
  return next;
}
