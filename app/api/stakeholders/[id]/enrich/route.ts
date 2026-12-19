import { currentUserId, ownedMissionOf } from "@/lib/owner";
import { enrichStakeholderEmail } from "@/agent/enrich";
import { json, type IdParams } from "@/lib/http";
import { appendEvent } from "@/store/events";
import { getStakeholder } from "@/store/people";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Seller-triggered work-email lookup. Answers at once; the result arrives as events (it takes about 30 seconds). */
export async function POST(_req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMissionOf(await currentUserId(), "stakeholder", id)) return json({ error: "not_found" }, 404);
  const s = getStakeholder(id);
  if (!s) return json({ error: "not_found" }, 404);
  if (s.is_missing_role) return json({ error: "no_person" }, 400);
  if (s.email) return json({ status: "already_known" });
  void enrichStakeholderEmail(id)
    .then((r) => {
      if (r.status === "found") appendEvent(s.mission_id, "enrich.found", { name: s.name, email: r.stakeholder.email, status: r.stakeholder.email_status, note: r.stakeholder.email_note });
      else appendEvent(s.mission_id, "enrich.not_found", { name: s.name, reason: r.status === "mismatch" ? "The lookup returned an address at a different company, so it was not kept." : undefined });
    })
    .catch((e) => appendEvent(s.mission_id, "enrich.failed", { name: s.name, message: e instanceof Error ? e.message : String(e) }));
  return json({ ok: true }, 202);
}
