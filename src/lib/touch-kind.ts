import type { PathStep } from "@/types";

/**
 * What a LinkedIn touch is. A person gets one connection request ("connect": it likes a recent post and sends the request, with a note or
 * with none), and any later LinkedIn touch in the same sequence is a message to them once they have accepted ("message"). A touch says so
 * itself when it is written; one planned before that was recorded is read from its place: the first LinkedIn touch is the request, the rest are messages.
 */
export type LinkedinKind = "connect" | "message";

export function linkedinKindOf(touch: PathStep, siblings: PathStep[]): LinkedinKind {
  if (touch.message?.kind) return touch.message.kind;
  const earlier = siblings.some((s) => s.kind === "linkedin" && (s.touch_no ?? 0) < (touch.touch_no ?? 0));
  return earlier ? "message" : "connect";
}
