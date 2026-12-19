import { auth } from "@clerk/nextjs/server";
import { getDb } from "@/store/db";
import { getMission } from "@/store/missions";
import type { Mission } from "@/types";

/** The signed-in user. With no Clerk keys (local runs, scripts) everyone is "demo", as before accounts existed. */
export async function currentUserId(): Promise<string> {
  if (!process.env.CLERK_SECRET_KEY) return "demo";
  const { userId } = await auth();
  if (!userId) throw new Response("Unauthorized", { status: 401 });
  return userId;
}

/** The mission if this user owns it. Someone else's looks exactly like one that does not exist. */
export function ownedMission(userId: string, missionId: string): Mission | null {
  const m = getMission(missionId);
  return m && m.user_id === userId ? m : null;
}

export function ownedMissionOf(userId: string, table: "path_step" | "stakeholder" | "human_task", id: string): Mission | null {
  const row = getDb().prepare(`SELECT mission_id FROM ${table} WHERE id=?`).get(id) as { mission_id: string } | undefined;
  return row ? ownedMission(userId, row.mission_id) : null;
}
