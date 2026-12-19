import { currentUserId, ownedMissionOf } from "@/lib/owner";
import { z } from "zod";
import { json, readBody, type IdParams } from "@/lib/http";
import { sellerEditStep, sellerRemoveStep } from "@/agent/path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Patch = z.object({
  title: z.string().trim().min(2).max(80).optional(),
  at: z.string().min(8).optional(),
  detail: z.string().max(200).nullable().optional(),
  person: z.string().max(80).nullable().optional(),
  condition: z.string().max(120).nullable().optional(),
  message: z.object({ subject: z.string().trim().max(200).optional(), body: z.string().trim().max(2500).optional(), followup: z.string().trim().max(2000).optional() }).optional(),
});

const fail = (e: unknown) => {
  const message = e instanceof Error ? e.message : "invalid";
  return json({ error: message }, message === "not_found" ? 404 : 400);
};

/** The seller reschedules or edits a step on the path. Steps that are done cannot change. */
export async function PATCH(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMissionOf(await currentUserId(), "path_step", id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, Patch);
  if (!body.ok) return body.res;
  try {
    return json(sellerEditStep(id, body.data));
  } catch (e) {
    return fail(e);
  }
}

/** The seller takes a step off the path. */
export async function DELETE(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMissionOf(await currentUserId(), "path_step", id)) return json({ error: "not_found" }, 404);
  try {
    return json(sellerRemoveStep(id));
  } catch (e) {
    return fail(e);
  }
}
