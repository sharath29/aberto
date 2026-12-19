import { currentUserId } from "@/lib/owner";
import { z } from "zod";
import { normalizeDomain } from "@/lib/company";
import { runMission } from "@/agent/runner";
import { json, readBody } from "@/lib/http";
import { appendEvent } from "@/store/events";
import { createMission, listMissions } from "@/store/missions";
import { getProfile, profileIsEmpty } from "@/store/seller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return json(listMissions(await currentUserId()));
}

export async function POST(req: Request) {
  const user = await currentUserId();
  const body = await readBody(req, z.object({ company: z.string(), domain: z.string().optional() }));
  if (!body.ok) return body.res;
  const company = body.data.company.trim();
  if (!company) return json({ error: "company_required" }, 400);
  if (profileIsEmpty(getProfile(user))) return json({ error: "profile_empty" }, 409);
  const typed = body.data.domain?.trim() || (/^[^\s/]+\.[a-z]{2,}$/i.test(company) ? company : "");
  const mission = createMission({ company, goal: `Break into ${company}`, domain: typed ? normalizeDomain(typed) : null, user_id: user });
  void runMission(mission.id, { kind: "start" }).catch((e) => appendEvent(mission.id, "run.failed", { message: String(e?.message ?? e) }));
  return json(mission);
}
