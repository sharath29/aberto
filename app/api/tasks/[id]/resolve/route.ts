import { currentUserId, ownedMissionOf } from "@/lib/owner";
import { z } from "zod";
import { json, readBody, type IdParams } from "@/lib/http";
import { appendEvent } from "@/store/events";
import { setHumanTaskStatus } from "@/store/work";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMissionOf(await currentUserId(), "human_task", id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, z.object({ status: z.enum(["done", "dismissed", "deferred"]) }));
  if (!body.ok) return body.res;
  const task = setHumanTaskStatus(id, body.data.status);
  if (!task) return json({ error: "not_found" }, 404);
  appendEvent(task.mission_id, "task.updated", { task });
  return json(task);
}
