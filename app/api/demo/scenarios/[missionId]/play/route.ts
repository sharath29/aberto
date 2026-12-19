import { isRunning } from "@/agent/runner";
import { currentUserId, ownedMission } from "@/lib/owner";
import { json } from "@/lib/http";
import { loadPlayStory, loadStory } from "@/demo/story";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ missionId: string }> };

/**
 * The story with scenarios the model wrote from Aberto's play. While Aberto is working the play is about to change, so the
 * scripted scenarios stand in ("running") and the panel asks again once it pauses. "script" means the script stands in for good.
 */
export async function GET(_req: Request, { params }: Params) {
  const { missionId } = await params;
  const mission = ownedMission(await currentUserId(), missionId);
  if (!mission) return json({ error: "not_found" }, 404);
  if (isRunning(missionId)) return json({ status: "running", story: loadStory(missionId, mission.company) });
  return json(await loadPlayStory(missionId, mission.company));
}
