import { currentUserId, ownedMission } from "@/lib/owner";
import { z } from "zod";
import { json, readBody, type IdParams } from "@/lib/http";
import { sellerAddTask } from "@/agent/path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({
  title: z.string().trim().min(2).max(80),
  at: z.string().min(8),
  person: z.string().max(80).optional(),
  detail: z.string().max(200).optional(),
});

/** The seller adds a task of their own to the plan. */
export async function POST(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, Body);
  if (!body.ok) return body.res;
  try {
    return json(sellerAddTask(id, body.data));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid" }, 400);
  }
}
