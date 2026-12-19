import { currentUserId } from "@/lib/owner";
import { z } from "zod";
import { describeRules, extractRulesWithStatus, RulesSchema } from "@/agent/rules";
import { json, readBody } from "@/lib/http";
import { approvePlay } from "@/agent/path";
import { listMissions } from "@/store/missions";
import { DEFAULT_RULES, getProfile, saveProfile } from "@/store/seller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const p = getProfile(await currentUserId());
  return json({ ...p, chips: describeRules(p.rules) });
}

const Body = z.object({ products_text: z.string(), icp_text: z.string(), playbook_text: z.string(), seller_name: z.string().max(80).optional(), seller_company: z.string().max(120).optional(), seller_intro: z.string().max(300).optional(), rules: RulesSchema.optional() });

export async function PUT(req: Request) {
  const user = await currentUserId();
  const body = await readBody(req, Body);
  if (!body.ok) return body.res;
  const { rules: given, ...texts } = body.data;
  let rules = given;
  let fallback = false;
  if (!rules) {
    if (texts.playbook_text.trim()) ({ rules, fallback } = await extractRulesWithStatus(texts.playbook_text));
    else rules = DEFAULT_RULES;
  }
  const saved = saveProfile(user, { ...texts, rules: rules! });
  // Switching approval of plays off starts the plays that were waiting for it.
  if (!saved.rules.approve_play) {
    for (const m of listMissions(user).filter((x) => x.status !== "closed" && !x.play_approved_at)) {
      try { approvePlay(m.id); } catch { /* no play to approve yet */ }
    }
  }
  return json({ ...saved, chips: describeRules(saved.rules), fallback });
}
