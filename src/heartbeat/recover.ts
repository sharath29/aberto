import { env } from "@/lib/env";
import { isRunning as runnerIsRunning } from "@/agent/runner";
import { appendEvent } from "@/store/events";
import { listAllMissions, updateMission } from "@/store/missions";

/** A crash or restart mid-run leaves a mission stuck in "working". Hand it back to the seller. */
export function reconcileInterruptedMissions(isRunning: (id: string) => boolean = runnerIsRunning): number {
  let n = 0;
  for (const m of listAllMissions()) {
    if (m.status !== "working" || isRunning(m.id)) continue;
    updateMission(m.id, { status: "awaiting_seller", next_check_at: new Date(Date.now() + env.heartbeatSeconds * 1000).toISOString() });
    appendEvent(m.id, "run.failed", { message: "The server restarted during a run. Press Wake now to continue." });
    n++;
  }
  return n;
}
