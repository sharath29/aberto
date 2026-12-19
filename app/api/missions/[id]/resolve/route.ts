import { currentUserId, ownedMission } from "@/lib/owner";
import { z } from "zod";
import { isRunning, resolveInterrupts } from "@/agent/runner";
import { json, readBody, type IdParams } from "@/lib/http";
import { pendingInterrupts } from "@/lib/snapshot";
import { appendEvent } from "@/store/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, z.object({ resolutions: z.record(z.string(), z.unknown()) }));
  if (!body.ok) return body.res;
  const pending = new Set(pendingInterrupts(id).map((p) => p.interruptId));
  if (Object.keys(body.data.resolutions).some((k) => !pending.has(k))) return json({ error: "unknown_interrupt" }, 404);
  if (isRunning(id)) return json({ error: "mission_busy" }, 409);
  void resolveInterrupts(id, body.data.resolutions).catch((e) => appendEvent(id, "run.failed", { message: String(e?.message ?? e) }));
  return json({ ok: true }, 202);
}
