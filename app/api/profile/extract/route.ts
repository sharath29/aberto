import { z } from "zod";
import { describeRules, extractRulesWithStatus } from "@/agent/rules";
import { json, readBody } from "@/lib/http";
import { DEFAULT_RULES } from "@/store/seller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await readBody(req, z.object({ playbook_text: z.string() }));
  if (!body.ok) return body.res;
  if (!body.data.playbook_text.trim()) return json({ rules: DEFAULT_RULES, chips: describeRules(DEFAULT_RULES), fallback: false });
  const { rules, fallback } = await extractRulesWithStatus(body.data.playbook_text);
  return json({ rules, chips: describeRules(rules), fallback });
}
