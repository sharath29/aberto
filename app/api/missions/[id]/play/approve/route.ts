import { currentUserId, ownedMission } from "@/lib/owner";
import { approvePlay } from "@/agent/path";
import { json, type IdParams } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The seller approves the play for this account, once. Everything in it, and every message, runs on its days from then on. */
export async function POST(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  try {
    return json(approvePlay(id));
  } catch (e) {
    const message = e instanceof Error ? e.message : "invalid";
    return json({ error: message }, message === "not_found" ? 404 : 400);
  }
}
