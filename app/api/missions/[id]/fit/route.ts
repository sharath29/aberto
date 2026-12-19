import { currentUserId, ownedMission } from "@/lib/owner";
import { isRunning, runMission } from "@/agent/runner";
import { json, type IdParams } from "@/lib/http";
import { appendEvent } from "@/store/events";
import { getFit, overrideFit } from "@/store/missions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The seller decides to pursue an account Loki judged a weak fit. Lifts the hold and tells Loki to carry on. */
export async function POST(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  if (!getFit(id)) return json({ error: "nothing_to_override" }, 400);
  if (isRunning(id)) return json({ error: "mission_busy" }, 409);
  overrideFit(id);
  appendEvent(id, "fit.overridden", {});
  void runMission(id, { kind: "seller_message", text: "I want to pursue this account anyway. Carry on with the plan." }).catch((e) => appendEvent(id, "run.failed", { message: String(e?.message ?? e) }));
  return json({ ok: true }, 202);
}
