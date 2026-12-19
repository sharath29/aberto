import { currentUserId, ownedMission } from "@/lib/owner";
import { json } from "@/lib/http";
import { stagedReply } from "@/demo/fixtures";
import { appendEvent } from "@/store/events";
import { listStakeholders, setRelationshipStatus } from "@/store/people";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(_req: Request, { params }: { params: Promise<{ missionId: string }> }) {
  const { missionId } = await params;
  if (!ownedMission(await currentUserId(), missionId)) return json({ error: "not_found" }, 404);
  const contacted = listStakeholders(missionId)
    .filter((s) => s.relationship_status === "contacted")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  if (!contacted) return json({ error: "nobody_contacted" }, 400);
  const updated = setRelationshipStatus(contacted.id, "replied");
  appendEvent(missionId, "stakeholder.updated", { stakeholder: updated });
  return json(appendEvent(missionId, "reply.demo", stagedReply(contacted.name), { isDemo: true }));
}
