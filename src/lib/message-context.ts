import { z } from "zod";

/** Where the seller was when they wrote to Aberto: which view, and the one thing they were looking at. Carried with their message. */
export const MESSAGE_KINDS = ["brief", "orbit", "person", "play", "step", "touch", "task", "approval", "question", "other"] as const;

export const messageContextSchema = z.object({
  kind: z.enum(MESSAGE_KINDS),
  /** What they were looking at, in the words the screen uses: "Email 2 to Maya Chen", "The play for Ketch". */
  label: z.string().trim().min(1).max(160),
  /** The row's id when there is one, so Aberto can change that very thing without guessing. */
  id: z.string().trim().min(1).max(64).optional(),
});
export type MessageContext = z.infer<typeof messageContextSchema>;

/** The sentence Aberto reads after the seller's words. */
export function contextLine(c: MessageContext): string {
  return `They wrote this while looking at ${c.label}${c.id ? ` (id ${c.id})` : ""}. Take "this" and "it" to mean that.`;
}
