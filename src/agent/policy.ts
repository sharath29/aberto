import type { Rules } from "@/types";

export type PolicyDecision =
  | { kind: "allow" }
  | { kind: "needs_approval"; reason: string };

/**
 * What the seller's rules say about one send. The only rule that reaches a single message is replies: a reply to someone who wrote in is drafted
 * for the seller. Everything else Aberto sends is part of a play, which the seller approves as a whole (see approvePlay in path.ts).
 */
export function evaluateSend(rules: Rules, i: { isReplyToInbound: boolean }): PolicyDecision {
  if (i.isReplyToInbound && rules.approve_replies) {
    return { kind: "needs_approval", reason: "Your playbook says to draft replies for you." };
  }
  return { kind: "allow" };
}
