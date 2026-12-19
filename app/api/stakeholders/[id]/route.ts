import { currentUserId, ownedMissionOf } from "@/lib/owner";
import { z } from "zod";
import { json, readBody, type IdParams } from "@/lib/http";
import { appendEvent } from "@/store/events";
import { setRelationshipStatus } from "@/store/people";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({ relationship_status: z.enum(["identified", "contacted", "replied", "meeting_held", "confirmed_advocate"]) });

export async function PATCH(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMissionOf(await currentUserId(), "stakeholder", id)) return json({ error: "not_found" }, 404);
  const body = await readBody(req, Body);
  if (!body.ok) return body.res;
  try {
    const s = setRelationshipStatus(id, body.data.relationship_status);
    appendEvent(s.mission_id, "stakeholder.updated", { stakeholder: s });
    return json(s);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "invalid_transition" }, 400);
  }
}
