import { ChatAnthropic } from "@langchain/anthropic";
import { Command } from "@langchain/langgraph";
import { env } from "@/lib/env";
import { appendEvent, listEventsAfter, listRecentHistory } from "@/store/events";
import { getFit, getMission, updateMission } from "@/store/missions";
import { listMemoriesFor, profileForMission } from "@/store/seller";
import { findStakeholderByName, listStakeholders } from "@/store/people";
import { listDraftsPausedBySystem, listHumanTasks } from "@/store/work";
import { getBrief, listSteps } from "@/store/steps";
import { dealClosed, ensureCloseStep, planMissing, rearmTouch } from "./path";
import { plainText } from "@/lib/plain";
import { createMissionAgent } from "./agent";
import { buildRunMessage, buildSystemPrompt, type RunInput } from "./prompt";
import { buildTools, realProviders, type Providers, type ToolContext } from "./tools";
import type { MissionStatus } from "@/types";

export interface RunDeps {
  model: () => any;
  providers: Providers;
}

export function defaultRunDeps(): RunDeps {
  return { model: () => new ChatAnthropic({ model: env.model, maxTokens: 4096, maxRetries: 1, clientOptions: { timeout: 120_000 } }), providers: realProviders };
}

export type PendingInterrupt = { id: string; value: any };
/** `finished` is whether the run ended by calling finish_run, as opposed to simply stopping. */
export type RunOutcome = { state: MissionStatus; pending: PendingInterrupt[]; skipped?: "already_running"; finished?: boolean };

const g = globalThis as unknown as { __lokiRunning?: Set<string> };
const running = (g.__lokiRunning ??= new Set<string>());
export const isRunning = (missionId: string) => running.has(missionId);

// A backstop on model steps: each tool call takes about two, and the writes (findings, brief, plan) do not count against MAX_RESEARCH_CALLS, so it sits well above twice that.
export const RECURSION_LIMIT = 500;

const isAi = (m: any) => (m?._getType?.() ?? m?.type) === "ai";
function textOf(m: any): string {
  if (typeof m.content === "string") return m.content.trim();
  if (Array.isArray(m.content)) return m.content.filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n").trim();
  return "";
}

function pendingFrom(state: any): PendingInterrupt[] {
  return (state?.tasks ?? []).flatMap((t: any) => t.interrupts ?? []).map((i: any) => ({ id: i.id, value: i.value }));
}

function alreadyRequested(missionId: string, interruptId: string): boolean {
  return listEventsAfter(missionId, 0).some((e) => (e.type === "approval.requested" || e.type === "scope.requested") && e.payload.interruptId === interruptId);
}

/** Hands a run that could not even start back to the seller, with the reason on the record. */
function failRun(missionId: string, e: unknown): RunOutcome {
  const message = e instanceof Error ? e.message : String(e);
  appendEvent(missionId, "run.failed", { message });
  updateMission(missionId, { status: "awaiting_seller", next_check_at: new Date(Date.now() + env.heartbeatSeconds * 1000).toISOString() });
  return { state: "awaiting_seller", pending: [] };
}

/** One agent cycle. The caller holds the mission lock. */
async function cycle(
  missionId: string,
  kind: string,
  makeInput: () => unknown,
  triggerEventId: number | null,
  deps: RunDeps,
  opts: { announceMemories?: boolean; pausing?: boolean; silent?: boolean } = {},
): Promise<RunOutcome> {
  try {
    const profile = profileForMission(missionId);
    const memories = listMemoriesFor(missionId);
    if (opts.announceMemories) {
      for (const m of memories.filter((x) => x.scope === "future")) appendEvent(missionId, "memory.loaded", { text: m.text });
    }
    // A seller can still talk to Aberto after a deal closes. That never reopens it.
    const wasClosed = getMission(missionId)?.status === "closed";
    const mission = updateMission(missionId, { status: "working" });
    ensureCloseStep(missionId);
    appendEvent(missionId, "run.started", { kind });

    const ctx: ToolContext = { missionId, triggerEventId, providers: deps.providers, state: opts.pausing ? { pausing: true } : {} };
    const agent = createMissionAgent({
      model: deps.model(),
      tools: buildTools(ctx),
      systemPrompt: buildSystemPrompt({ mission, profile, memories, fit: getFit(missionId), tasks: listHumanTasks(missionId).filter((t) => t.status === "open"), steps: listSteps(missionId), people: listStakeholders(missionId), brief: getBrief(missionId), history: listRecentHistory(missionId) }),
    });
    const config = { configurable: { thread_id: mission.thread_id }, recursionLimit: RECURSION_LIMIT, streamMode: "values" as const };

    const before: any = await agent.getState({ configurable: config.configurable });
    const seen = new Set<string>((before?.values?.messages ?? []).map((m: any) => m.id));
    let stepLimit = false;
    let failure: string | null = null;
    let lastWords = "";
    try {
      for await (const chunk of (await agent.stream(makeInput() as any, config)) as AsyncIterable<any>) {
        for (const m of chunk?.messages ?? []) {
          if (!isAi(m) || !m.id || seen.has(m.id)) continue;
          seen.add(m.id);
          // Text that accompanies an ordinary tool call is the agent thinking out loud. Keep what it says when it finishes.
          const calls: { name?: string }[] = m.tool_calls ?? [];
          if (calls.length && !calls.some((call) => call.name === "finish_run")) continue;
          const text = textOf(m);
          if (text) lastWords = text;
        }
      }
    } catch (e: any) {
      if (e?.name === "GraphRecursionError") stepLimit = true;
      else failure = e?.message ?? String(e);
    }

    const state: any = await agent.getState({ configurable: config.configurable });
    const pending = pendingFrom(state);
    for (const p of pending) {
      if (alreadyRequested(missionId, p.id)) continue;
      const type = p.value?.kind === "scope" ? "scope.requested" : "approval.requested";
      appendEvent(missionId, type, { interruptId: p.id, ...p.value });
    }

    // The seller reads one message per run: the summary the agent finished with, or its last words if it never finished.
    // The step that only sets an approval aside says nothing: the run that follows speaks for it.
    const message = opts.pausing || opts.silent ? "" : plainText(ctx.state.finish?.summary ?? lastWords);
    if (message) appendEvent(missionId, "agent.message", { text: message });

    const now = new Date();
    const patch: Parameters<typeof updateMission>[1] = {
      last_checked_at: now.toISOString(),
      next_check_at: new Date(now.getTime() + env.heartbeatSeconds * 1000).toISOString(),
    };
    let final: MissionStatus;
    let note: string | undefined;
    if (failure) {
      final = "awaiting_seller";
      appendEvent(missionId, "run.failed", { message: failure });
    } else if (pending.length) {
      final = "awaiting_seller";
    } else if (ctx.state.finish) {
      const f = ctx.state.finish;
      final = f.state as MissionStatus;
      patch.summary = f.summary;
      if (f.state === "scheduled" && f.checkBackMinutes) {
        patch.follow_up_at = new Date(now.getTime() + f.checkBackMinutes * 60_000).toISOString();
        patch.follow_up_note = f.summary;
      }
    } else {
      final = "awaiting_signal";
      if (stepLimit) note = "Step limit reached for this run.";
    }
    // Closing can be confirmed while a run is in progress; either way a closed deal stays closed.
    if (wasClosed || dealClosed(missionId)) {
      final = "closed";
      patch.next_check_at = null;
      patch.follow_up_at = null;
      patch.follow_up_note = null;
    }
    patch.status = final;
    updateMission(missionId, patch);
    appendEvent(missionId, "run.ended", { state: final, summary: patch.summary ?? null, ...(note ? { note } : {}) });
    return { state: final, pending, finished: !!ctx.state.finish };
  } catch (e) {
    return failRun(missionId, e);
  }
}

/** Records the seller's (or the system's) answers to pending interrupts. */
function emitResolved(missionId: string, resolutions: Record<string, unknown>): void {
  const requested = listEventsAfter(missionId, 0).filter((e) => e.type === "approval.requested" || e.type === "scope.requested");
  for (const [interruptId, value] of Object.entries(resolutions)) {
    const req = requested.find((e) => e.payload.interruptId === interruptId);
    const v = value as any;
    const by = v?.by ? { by: v.by } : {};
    if (req?.type === "scope.requested") appendEvent(missionId, "scope.resolved", { interruptId, scope: v?.scope, ...by });
    else appendEvent(missionId, "approval.resolved", { interruptId, decision: v?.decision, ...by });
  }
}

/**
 * New input arrived while something waits for the seller. Starting a fresh turn on the paused thread would
 * silently discard the pending question while its card stayed on screen, so set it aside explicitly first.
 */
async function setPendingAside(missionId: string, deps: RunDeps): Promise<void> {
  const pending = await getPendingInterrupts(missionId, deps);
  if (!pending.length) return;
  const resolutions = Object.fromEntries(
    pending.map((p) => [p.id, p.value?.kind === "scope" ? { scope: "account", by: "system" } : { decision: "defer", by: "system" }]),
  );
  emitResolved(missionId, resolutions);
  // A draft set aside for something new is not forgotten: its touch is offered to the agent again, so the cadence does not skip it.
  for (const p of pending) {
    const d = p.value?.draft;
    if (p.value?.tool === "send_message" && d?.recipient_name) rearmTouch(missionId, String(d.recipient_name), d.channel === "linkedin" ? "linkedin" : "email");
  }
  await cycle(missionId, "pause_pending", () => new Command({ resume: resolutions }), null, deps, { pausing: true });
}

/**
 * A new event paused a draft the seller never decided on. Once the run that read the event has answered,
 * put the draft back in front of the seller. Doing it afterwards keeps it from ending that run before the answer is given.
 */
async function restorePausedDraft(missionId: string, outcome: RunOutcome, deps: RunDeps): Promise<RunOutcome> {
  if (outcome.pending.length || outcome.state === "working") return outcome;
  const owed = listDraftsPausedBySystem(missionId).find((a) => {
    const who = findStakeholderByName(missionId, String(a.arguments.recipient_name ?? ""));
    return !who || who.relationship_status === "identified";
  });
  if (!owed) return outcome;
  const { why: _why, ...draft } = owed.arguments;
  const input = `The seller never decided on this draft; a new event paused it. Put it back in front of the seller now: call send_message once with exactly this draft, and do nothing else.\n${JSON.stringify({ ...draft, why: "Putting your earlier draft back for your decision." })}`;
  return cycle(missionId, "restore_draft", () => ({ messages: [{ role: "user", content: input }] }), null, deps, { silent: true });
}

/**
 * The backstop. A run can end without finishing: it pauses, fails, runs out of steps, or the model simply stops after a tool result with
 * nothing more to say. Two things must never be left that way, and one more run is started for either:
 *  - a mission with people found and no play, whose only job is then to lay the play out;
 *  - a first run that stopped before the work was done (no fit verdict yet), which must record the people, judge the fit, lay out the play
 *    and tell the seller. Left alone it sits quiet as "awaiting a signal" with nothing to show for it.
 * If it still is not done afterwards, the seller is told so, and Wake now picks it up.
 */
async function ensureSequence(missionId: string, outcome: RunOutcome, deps: RunDeps): Promise<RunOutcome> {
  if (outcome.pending.length || outcome.state === "working" || outcome.state === "closed") return outcome;
  const stoppedEarly = outcome.finished === false && !getFit(missionId) && !dealClosed(missionId);
  const noPlay = planMissing(missionId);
  if (!noPlay && !stoppedEarly) return outcome;
  const input = noPlay
    ? "You have not laid out the play yet, and the seller cannot review what you will do until you have. Do only that now: lay it out with plan_work, a cadence for each person you will work (every touch written out in full, with its day, including the LinkedIn steps you will do yourself) and a task for the seller only where no tool of yours can do the work. Then call finish_run and tell them the play is ready for their approval."
    : "You stopped before you finished, and the seller has nothing from this run yet. Carry on from where you are: record the people you found with save_account_finding, give your fit verdict with assess_fit, lay out the whole play with plan_work (every sequence with its messages written out in full, and the LinkedIn steps you will do yourself), and then call finish_run and tell the seller the play is ready for their approval.";
  const next = await cycle(missionId, "plan_path", () => ({ messages: [{ role: "user", content: input }] }), null, deps, { silent: true });
  if (planMissing(missionId)) appendEvent(missionId, "path.missing", { note: "Aberto could not lay out the plan. Ask it to try again." });
  else if (stoppedEarly && next.finished === false && !getFit(missionId)) {
    appendEvent(missionId, "path.missing", { note: "Aberto stopped before it finished. Press Wake now to continue." });
    updateMission(missionId, { status: "awaiting_seller" });
    return { ...next, state: "awaiting_seller" };
  }
  return next;
}

export function runMission(missionId: string, input: RunInput, deps: RunDeps = defaultRunDeps()): Promise<RunOutcome> {
  const mission = getMission(missionId);
  if (!mission) return Promise.reject(new Error(`mission ${missionId} not found`));
  // The lock is taken synchronously so two callers can never both start.
  if (running.has(missionId)) return Promise.resolve({ state: mission.status, pending: [], skipped: "already_running" });
  running.add(missionId);
  return (async () => {
    try {
      await setPendingAside(missionId, deps);
      if (input.kind === "seller_message") appendEvent(missionId, "seller.message", { text: input.text, ...(input.context ? { context: input.context } : {}) });
      const trigger = input.kind === "heartbeat" ? (input.events[0]?.seq ?? null) : null;
      const outcome = await cycle(missionId, input.kind, () => ({ messages: [{ role: "user", content: buildRunMessage(mission, input) }] }), trigger, deps, {
        announceMemories: input.kind === "start",
      });
      return await ensureSequence(missionId, await restorePausedDraft(missionId, outcome, deps), deps);
    } catch (e) {
      return failRun(missionId, e);
    } finally {
      running.delete(missionId);
    }
  })();
}

export async function getPendingInterrupts(missionId: string, deps: RunDeps = defaultRunDeps()): Promise<PendingInterrupt[]> {
  const mission = getMission(missionId);
  if (!mission) return [];
  const agent = createMissionAgent({ model: deps.model(), tools: [], systemPrompt: "" });
  return pendingFrom(await agent.getState({ configurable: { thread_id: mission.thread_id } }));
}

export function resolveInterrupts(missionId: string, resolutions: Record<string, unknown>, deps: RunDeps = defaultRunDeps()): Promise<RunOutcome> {
  const mission = getMission(missionId);
  if (!mission) return Promise.reject(new Error(`mission ${missionId} not found`));
  // Take the lock before recording anything, so a decision is never written down and then dropped.
  if (running.has(missionId)) return Promise.resolve({ state: mission.status, pending: [], skipped: "already_running" });
  running.add(missionId);
  return (async () => {
    try {
      emitResolved(missionId, resolutions);
      const outcome = await cycle(missionId, "resume", () => new Command({ resume: resolutions }), null, deps);
      return await ensureSequence(missionId, await restorePausedDraft(missionId, outcome, deps), deps);
    } catch (e) {
      return failRun(missionId, e);
    } finally {
      running.delete(missionId);
    }
  })();
}
