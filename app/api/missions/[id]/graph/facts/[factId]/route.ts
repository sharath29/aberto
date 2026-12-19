import { z } from "zod";
import { currentUserId, ownedMission } from "@/lib/owner";
import { json, readBody } from "@/lib/http";
import { applyVerdict } from "@/graph/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The seller confirms a guessed fact, or says it is wrong. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; factId: string }> }) {
  const { id, factId } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, z.object({ verdict: z.enum(["confirm", "wrong"]) }));
  if (!body.ok) return body.res;
  const result = await applyVerdict(id, factId, body.data.verdict);
  if (result.ok) return json({ ok: true });
  return json({ error: result.error }, result.error === "not_found" ? 404 : 503);
}
