import { currentUserId, ownedMission } from "@/lib/owner";
import { json, type IdParams } from "@/lib/http";
import { accountOf, loadGraph } from "@/graph/service";
import { getProfile } from "@/store/seller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What Aberto knows about the account, shaped to draw. Always 200 for the seller's own mission: a graph that is down reads as "unavailable". */
export async function GET(_req: Request, { params }: IdParams) {
  const { id } = await params;
  const userId = await currentUserId();
  if (!ownedMission(userId, id)) return json({ error: "not_found" }, 404);
  // The seller's own name, so a message they signed does not put them on the graph a second time beside "you". The deal's state
  // draws the line from "you" to the account's company.
  return json(await loadGraph(id, undefined, undefined, { sellerName: getProfile(userId).seller_name, account: accountOf(id) }));
}
