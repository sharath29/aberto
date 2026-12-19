import { currentUserId, ownedMissionOf } from "@/lib/owner";
import { z } from "zod";
import { json, readBody, type IdParams } from "@/lib/http";
import { resolveProposal } from "@/agent/path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The seller's answer to something Aberto proposed for the path. */
export async function POST(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMissionOf(await currentUserId(), "path_step", id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, z.object({ decision: z.enum(["accept", "reject"]) }));
  if (!body.ok) return body.res;
  try {
    return json(resolveProposal(id, body.data.decision));
  } catch (e) {
    const message = e instanceof Error ? e.message : "invalid";
    return json({ error: message }, message === "not_found" ? 404 : 400);
  }
}
