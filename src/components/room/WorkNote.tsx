"use client";

import type { FeedItem } from "@/lib/mission-state";
import type { MissionStatus } from "@/types";

/** The step Aberto is on right now, in its own words, or null when it is not working. */
export function currentStep(feed: FeedItem[], status: MissionStatus): string | null {
  if (status !== "working") return null;
  const item = [...feed].reverse().find((f) => f.kind === "tool" || f.kind === "system");
  if (!item) return "Getting started";
  return item.detail ? `${item.title}: ${item.detail}` : item.title;
}

/** A small spinner and the step Aberto is on, so a loading area says what it is waiting for. */
export function WorkNote({ step }: { step: string | null }) {
  if (!step) return null;
  return (
    <p role="status" className="flex items-start gap-2.5 text-[13px] leading-5 text-muted">
      <span aria-hidden="true" className="mt-[3px] size-3.5 shrink-0 animate-spin rounded-full border-2 border-hypothesis/25 border-t-hypothesis" />
      <span className="min-w-0">{step}</span>
    </p>
  );
}
