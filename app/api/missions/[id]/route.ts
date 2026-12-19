import { currentUserId, ownedMission } from "@/lib/owner";
import { isRunning } from "@/agent/runner";
import { json, type IdParams } from "@/lib/http";
import { loadSnapshot } from "@/lib/snapshot";
import { deleteMission } from "@/store/reset";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  const snap = loadSnapshot(id);
  return snap ? json(snap) : json({ error: "not_found" }, 404);
}

/** The seller removes a mission for good. Not while Aberto is in the middle of a run on it. */
export async function DELETE(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  if (isRunning(id)) return json({ error: "running" }, 409);
  await deleteMission(id);
  return json({ ok: true });
}
