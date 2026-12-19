"use client";

import { AnimatePresence, motion } from "motion/react";
import { CaretDown, ListBullets } from "@phosphor-icons/react";
import { BrandMark } from "@/components/ui/BrandLogo";
import { cn } from "@/lib/cn";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import type { FeedItem } from "@/lib/mission-state";
import type { MissionStatus } from "@/types";
import { ActivityStream } from "./ActivityStream";
import { Chat } from "./Chat";
import { RunStatus } from "./RunStatus";
import { currentStep } from "./WorkNote";

/**
 * Aberto's chat, docked at the bottom of the room and centred, outside the two columns. It takes its own row, so it never covers anything.
 * Aberto's last word sits above the input; the toggle opens everything Aberto has done.
 */
export function ChatFooter({ feed, status, waiting, connected, liveFromSeq, open, onToggle, onSend }: { feed: FeedItem[]; status: MissionStatus; waiting: string | null; connected: boolean; liveFromSeq: number | null; open: boolean; onToggle: () => void; onSend: (text: string) => Promise<string | null> }) {
  const { reduce } = useReducedMotionSafe();
  const step = currentStep(feed, status);
  const said = [...feed].reverse().find((f) => f.kind === "agent");
  const line = step ? null : said?.title.replace(/\*\*/g, "") ?? null;
  return (
    <section aria-label="Chat with Aberto" className="relative z-20 mx-auto w-full max-w-[40rem] shrink-0 pt-3 max-lg:sticky max-lg:bottom-0 max-lg:bg-page max-lg:pb-1">
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div key="feed" id="agent-activity" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.3, ease: EASE }} className="absolute inset-x-0 bottom-full z-30 mb-2 rounded-[1.75rem] bg-surface p-4 pb-3 shadow-card ring-1 ring-fg/10">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-[13px] font-medium">What Aberto has done</h2>
              <button type="button" onClick={onToggle} aria-label="Hide what Aberto has done" className="grid size-7 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/10 hover:text-fg"><CaretDown size={15} weight="light" /></button>
            </div>
            <div className="h-[min(22rem,45dvh)]"><ActivityStream feed={feed} liveFromSeq={liveFromSeq} working={status === "working"} /></div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <div className="mb-1.5 px-1"><RunStatus status={status} step={step} waiting={waiting} connected={connected} /></div>
      {line ? (
        <button type="button" onClick={onToggle} aria-label="Show what Aberto has done" className="mb-2 flex w-full items-start gap-2.5 rounded-2xl px-1 text-left">
          <BrandMark className={cn("mt-px size-5 shrink-0", step && "animate-pulse")} />
          <span className="line-clamp-2 min-w-0 text-[13px] leading-5 text-fg/85">{line}</span>
        </button>
      ) : null}
      <Chat
        status={status}
        disabled={!connected}
        onSend={onSend}
        compact
        leading={
          <button type="button" onClick={onToggle} aria-expanded={open} aria-controls="agent-activity" aria-label="What Aberto has done" title="What Aberto has done" className={cn("grid size-9 shrink-0 place-items-center self-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/[0.07] hover:text-fg", open && "bg-tile text-hypothesis")}>
            <ListBullets size={18} weight="light" />
          </button>
        }
      />
    </section>
  );
}
