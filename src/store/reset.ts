import { getCheckpointer } from "@/agent/agent";
import { getDb } from "./db";
import { getMission, listMissions } from "./missions";
import { replaceWithClear } from "@/graph/outbox";

/** Every table that holds a mission's own records, keyed by mission_id. */
const MISSION_TABLES = ["stakeholder", "event", "action", "human_task", "plan", "mission_fit", "linkedin_touch", "path_step", "mission_brief", "demo_suggestion"] as const;

/**
 * Removes one mission and everything Aberto found and did in it, including what it learned about that account alone.
 * Lessons the seller kept for every future account stay. The rows go synchronously, before anything is awaited, so a run
 * cannot start on the mission halfway through: the caller checks that none is running first.
 */
export async function deleteMission(missionId: string): Promise<void> {
  const mission = getMission(missionId);
  if (!mission) return;
  const db = getDb();
  db.transaction(() => {
    // What was waiting for the graph is dropped, and one job is left to empty this mission's group there.
    replaceWithClear(missionId);
    for (const t of MISSION_TABLES) db.prepare(`DELETE FROM ${t} WHERE mission_id=?`).run(missionId);
    db.prepare("DELETE FROM seller_memory WHERE scope='account' AND source_mission_id=?").run(missionId);
    db.prepare("DELETE FROM mission WHERE id=?").run(missionId);
  })();
  const saver = getCheckpointer() as unknown as { deleteThread?: (id: string) => Promise<void> };
  try {
    await saver.deleteThread?.(mission.thread_id);
  } catch {
    /* a missing thread is fine */
  }
}

/** Clears one user's missions and their history. Keeps the seller profile and saved preferences, and every other user's work. */
export async function resetDemo(userId: string): Promise<void> {
  for (const m of listMissions(userId)) await deleteMission(m.id);
}
