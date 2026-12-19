"use client";

import { useMemo, useState } from "react";
import { ListBullets } from "@phosphor-icons/react";
import { BrandMark } from "@/components/ui/BrandLogo";
import { BRAND_NAME } from "@/lib/brand";
import { cn } from "@/lib/cn";
import type { FeedItem } from "@/lib/mission-state";
import type { MissionStatus } from "@/types";
import { ActivityStream } from "./ActivityStream";
import { Chat } from "./Chat";
import { RunStatus } from "./RunStatus";
import { currentStep } from "./WorkNote";

/**
 * Aberto's chat, pinned to the left of the room on every view. The whole conversation is here, with what Aberto is doing as it does it;
 * the toggle hides the work and leaves only the talk. The input sits at the bottom, always in reach.
 */
export function ChatSidebar({ feed, status, waiting, connected, liveFromSeq, onSend }: { feed: FeedItem[]; status: MissionStatus; waiting: string | null; connected: boolean; liveFromSeq: number | null; onSend: (text: string) => Promise<string | null> }) {
  const [activity, setActivity] = useState(true);
  const step = currentStep(feed, status);
  const shown = useMemo(() => (activity ? feed : feed.filter((f) => f.kind !== "tool" && f.kind !== "system")), [feed, activity]);
  return (
    <aside aria-label="Chat with Aberto" className="flex min-h-0 w-80 shrink-0 flex-col rounded-[1.75rem] bg-surface shadow-card ring-1 ring-fg/10 xl:w-[22rem]">
      <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-4">
        <div className="flex items-center gap-2.5">
          <BrandMark className={cn("size-6 shrink-0", step && "animate-pulse")} />
          <h2 className="text-[15px] font-medium">{BRAND_NAME}</h2>
        </div>
        <button type="button" onClick={() => setActivity((a) => !a)} aria-pressed={activity} title={activity ? "Hide what Aberto is doing" : "Show what Aberto is doing"} className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors duration-300", activity ? "bg-tile text-hypothesis" : "text-muted hover:bg-fg/[0.06] hover:text-fg")}>
          <ListBullets size={14} weight="light" />Activity
        </button>
      </div>
      <div className="mx-4 mt-1 border-b border-fg/[0.06] pb-2.5"><RunStatus status={status} step={step} waiting={waiting} connected={connected} /></div>
      <div className="min-h-0 flex-1 px-4 pb-2 pt-2">
        <ActivityStream feed={shown} liveFromSeq={liveFromSeq} working={status === "working"} />
      </div>
      <div className="px-3 pb-3">
        <Chat status={status} disabled={!connected} onSend={onSend} />
      </div>
    </aside>
  );
}
