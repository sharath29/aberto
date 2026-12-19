import { getDb } from "@/store/db";
import { listAllMissions } from "@/store/missions";
import { listStakeholders } from "@/store/people";
import { getBrief } from "@/store/steps";
import { listActions } from "@/store/work";
import type { LokiEvent, Mission } from "@/types";
import { briefJobs, GRAPH_EVENT_TYPES, eventJob, findingJobs, queueJobs, sentJob, type PlannedJob } from "./feed";

/**
 * What the graph would have been given if it had been on from the start, for one mission that already exists: each recorded person,
 * the current brief, the messages that went out (Aberto's, and those the seller sent from a task), the replies and the seller's chat,
 * the outcomes on the timeline, and the deal closing. The keys are the ones the live feed uses,
 * so running this again, or running it over a mission that was partly fed, never queues the same thing twice.
 * The words of a sent message are the ones the agent drafted: edits made at approval were not kept anywhere to read back.
 */
export function backfillJobs(mission: Mission): PlannedJob[] {
  const jobs: PlannedJob[] = [];
  for (const s of listStakeholders(mission.id)) jobs.push(...findingJobs(mission, s, new Date(s.updated_at)));
  const brief = getBrief(mission.id);
  if (brief) jobs.push(...briefJobs(mission, brief, new Date(brief.updated_at)));
  for (const a of listActions(mission.id)) {
    if (a.tool !== "send_message" || !["executed", "queued"].includes(a.status)) continue;
    const args = a.arguments as Record<string, string | undefined>;
    jobs.push(
      sentJob({
        actionId: a.id,
        channel: args.channel === "linkedin" ? "linkedin" : "email",
        recipient: String(args.recipient_name ?? "someone"),
        recipientTitle: args.recipient_title,
        subject: args.subject,
        body: String(args.body ?? ""),
        followup: args.followup,
        linkedinTouch: args.linkedin_touch === "message" ? "message" : "connect",
        at: new Date(a.updated_at),
      }),
    );
  }
  const rows = getDb()
    .prepare(`SELECT * FROM event WHERE mission_id=? AND type IN (${GRAPH_EVENT_TYPES.map(() => "?").join(",")}) ORDER BY seq`)
    .all(mission.id, ...GRAPH_EVENT_TYPES) as (Omit<LokiEvent, "payload" | "is_demo"> & { payload: string })[];
  for (const r of rows) {
    const job = eventJob({ ...r, payload: JSON.parse(r.payload) }, mission);
    if (job) jobs.push(job);
  }
  return jobs;
}

/** Queues the backfill for one mission, or for every mission. Returns how many jobs were new. */
export function backfillMissions(missionId?: string): { missions: number; queued: number } {
  const missions = listAllMissions().filter((m) => !missionId || m.id === missionId);
  let queued = 0;
  for (const m of missions) queued += queueJobs(m.id, backfillJobs(m));
  return { missions: missions.length, queued };
}
