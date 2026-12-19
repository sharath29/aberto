"use client";

import { motion } from "motion/react";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/status";
import { WorkNote } from "./WorkNote";
import type { Brief, BriefBasis } from "@/types";

const BASIS: Record<BriefBasis, { word: string; cls: string }> = {
  known: { word: "Known", cls: "bg-confirmed/12 text-confirmed" },
  inferred: { word: "Inferred", cls: "bg-signal/12 text-signal" },
  unknown: { word: "Unknown", cls: "bg-fg/[0.07] text-muted" },
};

/** What Aberto believes about the account, in its own words. Every statement says how sure Aberto is and why. */
export function AccountBrief({ brief, company, step }: { brief: Brief | null; company: string; step: string | null }) {
  const { reduce } = useReducedMotionSafe();
  if (!brief) {
    return (
      <section aria-label="Account brief" aria-busy={!!step}>
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Account brief</p>
        {step ? (
          <>
            <div className="mt-4 space-y-3" aria-hidden="true">
              <div className="shimmer h-7 w-4/5 rounded-full" />
              <div className="shimmer h-7 w-3/5 rounded-full" />
            </div>
            <div className="mt-6 space-y-5" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-2.5">
                  <div className="shimmer h-2.5 w-24 rounded-full" />
                  <div className="shimmer h-3 w-full rounded-full" />
                  <div className="shimmer h-3 w-11/12 rounded-full" />
                </div>
              ))}
            </div>
            <div className="mt-6 border-t border-fg/[0.07] pt-4">
              <WorkNote step={step} />
              <p className="mt-1.5 pl-6 text-xs text-muted/80">Aberto writes the brief for {company} once its research is in.</p>
            </div>
          </>
        ) : (
          <p className="mt-3 font-serif text-2xl leading-snug text-fg/70">No brief yet. Aberto writes one after its first research on {company}.</p>
        )}
      </section>
    );
  }
  return (
    <section aria-label="Account brief">
      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Account brief</p>
      <h2 className="mt-2 font-serif text-[2rem] leading-[1.15]">{brief.headline}</h2>
      <p className="mt-1.5 text-xs text-muted">Aberto&rsquo;s read, updated {timeAgo(brief.updated_at)}</p>
      <div className="mt-7 space-y-6">
        {brief.sections.map((s, i) => (
          <motion.div key={s.label} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE, delay: reduce ? 0 : 0.08 * i }}>
            <div className="flex items-center gap-2">
              <h3 className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">{s.label}</h3>
              <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide", BASIS[s.basis].cls)}>{BASIS[s.basis].word}</span>
            </div>
            <p className="mt-1.5 text-[15px] leading-7 text-fg/90">{s.text}</p>
            {s.sources?.length ? (
              <p className="mt-1 text-xs">
                {s.sources.slice(0, 3).map((src, j) => (
                  <span key={src.url}>{j ? ", " : ""}<a href={src.url} target="_blank" rel="noreferrer" className="text-hypothesis underline decoration-hypothesis/30 underline-offset-2">{src.title}</a></span>
                ))}
              </p>
            ) : null}
          </motion.div>
        ))}
      </div>
    </section>
  );
}
