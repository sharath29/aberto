import { currentUserId, ownedMissionOf } from "@/lib/owner";
import { json, type IdParams } from "@/lib/http";
import { sellerApprove } from "@/agent/path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The seller approves what Aberto wrote: a whole sequence at once, or a single message. It goes out exactly as it reads when its day comes. */
export async function POST(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMissionOf(await currentUserId(), "path_step", id)) return json({ error: "not_found" }, 404);
  try {
    return json(sellerApprove(id));
  } catch (e) {
    const message = e instanceof Error ? e.message : "invalid";
    return json({ error: message }, message === "not_found" ? 404 : 400);
  }
}
