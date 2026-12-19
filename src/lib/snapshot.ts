import { latestPlans, getMission } from "@/store/missions";
import { listEventsAfter, latestSeq } from "@/store/events";
import { listStakeholders } from "@/store/people";
import { listHumanTasks } from "@/store/work";

export function pendingInterrupts(missionId: string): Record<string, unknown>[] {
  const events = listEventsAfter(missionId, 0);
  const resolved = new Set(events.filter((e) => e.type === "approval.resolved" || e.type === "scope.resolved").map((e) => e.payload.interruptId));
  return events
    .filter((e) => (e.type === "approval.requested" || e.type === "scope.requested") && !resolved.has(e.payload.interruptId))
    .map((e) => e.payload);
}

export function loadSnapshot(missionId: string) {
  const mission = getMission(missionId);
  if (!mission) return null;
  const [current = null, previous = null] = latestPlans(missionId, 2);
  return {
    mission,
    stakeholders: listStakeholders(missionId),
    tasks: listHumanTasks(missionId),
    pendingInterrupts: pendingInterrupts(missionId),
    plans: { current, previous },
    lastSeq: latestSeq(missionId),
  };
}
