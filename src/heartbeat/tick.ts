import { env } from "@/lib/env";
import { isRunning as runnerIsRunning, runMission } from "@/agent/runner";
import { appendEvent, lastRunFailed, latestEventType, listUnprocessedEvents, markEventsProcessed } from "@/store/events";
import { getFit, getMission, listDueMissions, updateMission } from "@/store/missions";
import { pauseOpenActions } from "@/store/work";
import { listDueSteps, updateStep } from "@/store/steps";
import { describeDue, planMissing, stopCadencesForReply } from "@/agent/path";
import { pendingInterrupts } from "@/lib/snapshot";

export interface TickDeps {
  run: typeof runMission;
  now: () => Date;
  isRunning: (missionId: string) => boolean;
}

export interface TickReport {
  missionId: string;
  outcome: "checked_nothing_new" | "resumed" | "skipped_running";
  eventSeqs: number[];
}

const g = globalThis as unknown as { __lokiInTick?: Set<string> };
const inTick = (g.__lokiInTick ??= new Set<string>());

const defaultDeps = (): TickDeps => ({ run: runMission, now: () => new Date(), isRunning: runnerIsRunning });

export async function tick(opts: { missionId?: string } = {}, deps: TickDeps = defaultDeps()): Promise<TickReport[]> {
  const now = deps.now();
  const nowIso = now.toISOString();
  const targets = opts.missionId ? [opts.missionId] : listDueMissions(nowIso).map((m) => m.id);
  const reports: TickReport[] = [];

  for (const id of targets) {
    const mission = getMission(id);
    if (!mission || mission.status === "closed") continue;
    if (deps.isRunning(id) || inTick.has(id) || mission.status === "working") {
      reports.push({ missionId: id, outcome: "skipped_running", eventSeqs: [] });
      continue;
    }
    inTick.add(id);
    try {
      // Everything up to the run call is synchronous so two racing ticks cannot both claim the same events.
      const events = listUnprocessedEvents(id, ["signal.demo", "reply.demo", "reply.linkedin"]);
      const followUpDue = !!mission.follow_up_at && mission.follow_up_at <= nowIso;
      // What has come due in the plan. Aberto is woken once for each. News goes first, and a decision the seller has not yet made
      // is never set aside just because something came due, so in both cases it waits. "Awaiting the seller" alone does not hold it:
      // that is also how a run that finished with a question ends. Wake now offers again what Aberto was woken for and did not handle.
      // Nothing in a play comes due before the seller has approved it.
      const dueSteps = events.length || pendingInterrupts(id).length || !mission.play_approved_at ? [] : listDueSteps(id, nowIso, !!opts.missionId);

      // Wake now after a run that did not finish means "carry on", not "check for news".
      const interrupted = !!opts.missionId && !events.length && !followUpDue && lastRunFailed(id);

      // Wake now on a mission that has people but no path: plan it. Never while a decision is waiting, which a new run would set aside.
      // Wake now also picks up a first run that stopped before it was done: no fit verdict, so the seller has nothing from it yet.
      const unfinishedStart = !!opts.missionId && !getFit(id) && !!mission.last_checked_at;
      const needsSequence = !!opts.missionId && !events.length && !followUpDue && !dueSteps.length && (planMissing(id) || unfinishedStart) && pendingInterrupts(id).length === 0;

      if (!events.length && !followUpDue && !interrupted && !dueSteps.length && !needsSequence) {
        updateMission(id, { last_checked_at: nowIso, next_check_at: new Date(now.getTime() + env.heartbeatSeconds * 1000).toISOString() });
        // One line is proof enough; do not flood the feed while nothing happens.
        if (latestEventType(id) !== "heartbeat.checked") appendEvent(id, "heartbeat.checked", { note: "Checked. Nothing new." });
        reports.push({ missionId: id, outcome: "checked_nothing_new", eventSeqs: [] });
        continue;
      }

      // A reply ends that person's cadence before the agent reads it, so nothing written earlier goes out after it.
      for (const e of events.filter((x) => x.type === "reply.demo" || x.type === "reply.linkedin")) stopCadencesForReply(id, String(e.payload.from ?? ""));
      if (events.some((e) => e.type === "reply.demo" || e.type === "reply.linkedin")) {
        const paused = pauseOpenActions(id);
        if (paused) appendEvent(id, "actions.paused", { count: paused });
      }
      markEventsProcessed(events.map((e) => e.seq));
      if (followUpDue) updateMission(id, { follow_up_at: null, follow_up_note: null });
      for (const s of dueSteps) updateStep(s.id, { woken_at: nowIso });
      const dueNote = dueSteps.length ? `These are due in your plan now:\n- ${describeDue(dueSteps)}\nDo each one if it still makes sense (the approval rules still apply), then complete it, move it or remove it.` : null;

      reports.push({ missionId: id, outcome: "resumed", eventSeqs: events.map((e) => e.seq) });
      try {
        await deps.run(
          id,
          events.length
            ? { kind: "heartbeat", events }
            : { kind: "follow_up", note: [needsSequence ? `${unfinishedStart && !planMissing(id) ? "Your first run stopped before it finished: record the people you found, give your fit verdict, and then " : "You have not laid out the play yet. "}Lay it out now: a cadence for each person you will work, every touch written out in full with its day, including the LinkedIn steps you will do yourself, and a task for the seller only where no tool of yours can do the work. Then tell the seller it is ready for their approval.` : null, interrupted ? "Your last run was interrupted before it finished. Pick up where you left off, and tell the seller briefly what you did." : followUpDue ? mission.follow_up_note : null, dueNote].filter(Boolean).join(" ") || null },
        );
      } catch (e) {
        appendEvent(id, "run.failed", { message: e instanceof Error ? e.message : String(e) });
        updateMission(id, { status: "awaiting_seller" });
      }
    } finally {
      inTick.delete(id);
    }
  }
  return reports;
}
