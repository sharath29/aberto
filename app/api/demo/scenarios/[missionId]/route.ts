import { z } from "zod";
import { currentUserId, ownedMission } from "@/lib/owner";
import { json, readBody } from "@/lib/http";
import { loadStory, stageScenario } from "@/demo/story";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ missionId: string }> };

/** Where the demo story stands, and the scenarios that can happen next, written about the people in this mission. */
export async function GET(_req: Request, { params }: Params) {
  const { missionId } = await params;
  const mission = ownedMission(await currentUserId(), missionId);
  if (!mission) return json({ error: "not_found" }, 404);
  return json(loadStory(missionId, mission.company));
}

/** Stages one of those scenarios. "stale" means the story moved on since the panel was drawn. */
export async function POST(req: Request, { params }: Params) {
  const { missionId } = await params;
  const mission = ownedMission(await currentUserId(), missionId);
  if (!mission) return json({ error: "not_found" }, 404);
  const body = await readBody(req, z.object({ id: z.string().min(1), text: z.string().optional() }));
  if (!body.ok) return body.res;
  const result = stageScenario(missionId, mission.company, body.data.id, body.data.text);
  if (!result.ok) return json({ error: result.error, ...(result.error === "stale" ? { story: loadStory(missionId, mission.company) } : {}) }, result.error === "stale" ? 409 : 400);
  return json({ event: result.event, story: result.story });
}
