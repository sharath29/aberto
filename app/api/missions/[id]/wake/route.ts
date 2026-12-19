import { currentUserId, ownedMission } from "@/lib/owner";
import { json, type IdParams } from "@/lib/http";
import { tick } from "@/heartbeat/tick";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  return json(await tick({ missionId: id }));
}
