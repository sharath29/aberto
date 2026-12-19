import { currentUserId, ownedMission } from "@/lib/owner";
import { z } from "zod";
import { isRunning, runMission } from "@/agent/runner";
import { json, readBody, type IdParams } from "@/lib/http";
import { messageContextSchema } from "@/lib/message-context";
import { appendEvent } from "@/store/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, z.object({ text: z.string(), context: messageContextSchema.optional() }));
  if (!body.ok) return body.res;
  const text = body.data.text.trim();
  if (!text) return json({ error: "text_required" }, 400);
  if (isRunning(id)) return json({ error: "mission_busy" }, 409);
  void runMission(id, { kind: "seller_message", text, context: body.data.context }).catch((e) => appendEvent(id, "run.failed", { message: String(e?.message ?? e) }));
  return json({ ok: true }, 202);
}
