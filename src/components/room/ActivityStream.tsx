"use client";

import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { ArrowBendUpRight, Bookmark, Check, Clock, Hourglass, Minus, Prohibit, X } from "@phosphor-icons/react";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { cn } from "@/lib/cn";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import type { FeedItem } from "@/lib/mission-state";
import { WorkingRow } from "./RunStatus";

function StatusMark({ status }: { status: FeedItem["status"] }) {
  const base = "mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full";
  switch (status) {
    case "executed": return <span className={cn(base, "bg-confirmed/15 text-confirmed")}><Check size={11} weight="bold" /></span>;
    case "queued": return <span className={cn(base, "bg-signal/15 text-signal")}><Clock size={11} weight="bold" /></span>;
    case "awaiting": return <span className={cn(base, "bg-signal/15 text-signal")} title="Waiting for you"><Hourglass size={11} weight="bold" /></span>;
    case "failed": return <span className={cn(base, "bg-blocker/15 text-blocker")}><X size={11} weight="bold" /></span>;
    case "handed_off": return <span className={cn(base, "bg-signal/15 text-signal")}><ArrowBendUpRight size={11} weight="bold" /></span>;
    case "unavailable": return <span className={cn(base, "bg-fg/[0.06] text-muted")}><Prohibit size={11} weight="bold" /></span>;
    case "rejected":
    case "deferred": return <span className={cn(base, "bg-fg/[0.06] text-muted")}><Minus size={11} weight="bold" /></span>;
    default: return <span className={cn(base, "animate-spin border-2 border-hypothesis/25 border-t-hypothesis")} title="Working on it" />;
  }
}

const RESULT_COLOR: Record<string, string> = { awaiting: "text-signal", queued: "text-signal", failed: "text-blocker", handed_off: "text-signal", executed: "text-muted", unavailable: "text-muted", rejected: "text-muted", deferred: "text-muted" };

/** The agent is asked for plain text, but tolerate a little markdown: paragraphs and **bold**. */
function Prose({ text }: { text: string }) {
  const paras = text.split(/\n+/).map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);
  return (
    <>
      {paras.map((para, i) => (
        <p key={i} className={i ? "mt-2" : undefined}>
          {para.split("**").map((chunk, j) => (j % 2 ? <strong key={j} className="font-medium">{chunk}</strong> : chunk))}
        </p>
      ))}
    </>
  );
}

function Row({ item, live }: { item: FeedItem; live: boolean }) {
  const { reduce } = useReducedMotionSafe();
  const enter = live && !reduce;
  const motionProps = { initial: enter ? { opacity: 0, y: 6 } : false, animate: { opacity: 1, y: 0 }, transition: { duration: 0.35, ease: EASE } } as const;

  if (item.kind === "seller") {
    return (
      <motion.li {...motionProps} className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-fg/[0.07] px-4 py-2.5 text-[14px] leading-6">
        {item.about ? <p className="mb-0.5 truncate text-[11.5px] leading-4 text-muted" title={item.about}>About {item.about}</p> : null}
        {item.title}
      </motion.li>
    );
  }
  if (item.kind === "agent") {
    return <motion.li {...motionProps} className="border-l border-hypothesis/40 pl-4 text-[14px] leading-6 text-fg"><Prose text={item.title} /></motion.li>;
  }
  if (item.kind === "tool") {
    return (
      <motion.li {...motionProps} className="flex gap-3">
        <StatusMark status={item.status} />
        <div className="min-w-0 text-[13px] leading-5">
          <p className="font-medium text-fg">{item.title}</p>
          {item.detail ? <p className="text-muted">{item.detail}</p> : null}
          {item.result ? <p className={cn("mt-0.5", RESULT_COLOR[item.status ?? "executed"])}>{item.result}</p> : null}
          {item.sources?.length ? (
            <ul className="mt-1.5 space-y-0.5">
              {item.sources.slice(0, 3).map((s) => (
                <li key={s.url} className="truncate"><a href={s.url} target="_blank" rel="noreferrer" className="text-hypothesis/90 underline decoration-hypothesis/30 underline-offset-2 hover:decoration-hypothesis">{s.title}</a></li>
              ))}
            </ul>
          ) : null}
        </div>
      </motion.li>
    );
  }
  if (item.kind === "signal" || item.kind === "reply") {
    return (
      <motion.li {...motionProps} className="rounded-2xl border border-signal/30 bg-signal/[0.06] p-3.5 text-[13px] leading-5">
        <div className="flex items-center gap-2"><p className="font-medium text-fg">{item.title}</p>{item.isDemo ? <DemoBadge /> : null}</div>
        {item.detail ? <p className="mt-1 text-muted">{item.detail}</p> : null}
        {item.sources?.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-signal/90 underline decoration-signal/30 underline-offset-2">{s.title}</a>)}
      </motion.li>
    );
  }
  if (item.kind === "memory") {
    return <motion.li {...motionProps} className="flex items-start gap-2.5 text-[13px] leading-5 text-signal"><Bookmark size={15} weight="light" className="mt-0.5 shrink-0" />{item.title}</motion.li>;
  }
  return (
    <motion.li {...motionProps} className="flex items-baseline gap-2 text-[12.5px] leading-5 text-muted">
      <span className={cn("mt-1.5 size-1 shrink-0 rounded-full", item.status === "failed" ? "bg-blocker" : "bg-fg/25")} />
      <span><span className={item.status === "failed" ? "text-blocker" : undefined}>{item.title}</span>{item.detail ? <span className="text-muted/70">: {item.detail}</span> : null}</span>
    </motion.li>
  );
}

export function ActivityStream({ feed, liveFromSeq, working = false }: { feed: FeedItem[]; liveFromSeq: number | null; working?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [feed, working]);

  return (
    <div
      ref={ref}
      onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
      className="scroll-quiet h-full overflow-y-auto pr-2"
    >
      <div className="flex min-h-full flex-col justify-end">
        {feed.length ? (
          <ol className="space-y-3.5 pb-2">
            {feed.map((item) => <Row key={item.key} item={item} live={liveFromSeq !== null && item.seq > liveFromSeq} />)}
            {working ? <WorkingRow /> : null}
          </ol>
        ) : (
          <p className="text-sm text-muted">Nothing yet. Aberto is getting started.</p>
        )}
      </div>
    </div>
  );
}
