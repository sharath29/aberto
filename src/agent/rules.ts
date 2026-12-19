import { z } from "zod";
import { ChatAnthropic } from "@langchain/anthropic";
import { env } from "@/lib/env";
import { DEFAULT_RULES } from "@/store/seller";
import type { Rules } from "@/types";

export const RulesSchema = z.object({
  approve_play: z.boolean(),
  approve_replies: z.boolean(),
});

export function normalizeRules(raw: unknown): Rules {
  const r = RulesSchema.safeParse(raw);
  if (r.success) return r.data;
  // Rules saved before the two controls existed: keep what still means something.
  const old = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { approve_play: true, approve_replies: typeof old.draft_inbound_replies === "boolean" ? old.draft_inbound_replies : true };
}

const PROMPT = (text: string) => `Read this seller's playbook and set two approval rules. Be conservative: if the playbook does not clearly allow something, require approval.
- approve_play: must the seller approve Aberto's whole play for an account (its sequences, messages and steps) before anything in it starts? True unless the playbook clearly says Aberto may start without asking.
- approve_replies: should replies to people who wrote in be drafted for the seller instead of sent? True unless the playbook clearly says Aberto may reply on its own.

Playbook:
"""
${text}
"""`;

async function defaultInvoke(prompt: string): Promise<unknown> {
  const model = new ChatAnthropic({ model: env.ruleModel }).withStructuredOutput(RulesSchema);
  return model.invoke(prompt);
}

export async function extractRulesWithStatus(
  playbookText: string,
  invoke: (p: string) => Promise<unknown> = defaultInvoke,
): Promise<{ rules: Rules; fallback: boolean }> {
  try {
    const parsed = RulesSchema.safeParse(await invoke(PROMPT(playbookText)));
    return parsed.success ? { rules: parsed.data, fallback: false } : { rules: DEFAULT_RULES, fallback: true };
  } catch {
    return { rules: DEFAULT_RULES, fallback: true };
  }
}

export async function extractRules(playbookText: string, invoke?: (p: string) => Promise<unknown>): Promise<Rules> {
  return (await extractRulesWithStatus(playbookText, invoke)).rules;
}

export function describeRules(r: Rules): { key: keyof Rules; label: string; on: boolean }[] {
  return [
    { key: "approve_play", label: "You approve the play", on: r.approve_play },
    { key: "approve_replies", label: "You approve replies", on: r.approve_replies },
  ];
}
