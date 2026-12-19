"use client";

import { motion } from "motion/react";
import { X } from "@phosphor-icons/react";
import { Bezel } from "@/components/ui/Bezel";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import { PRIORITY_WORDS } from "@/lib/roles";
import type { Plan, Stakeholder } from "@/types";

function Column({ title, plan, tone }: { title: string; plan: Plan; tone: "before" | "after" }) {
  return (
    <div className={tone === "after" ? "rounded-2xl bg-hypothesis/[0.08] p-3.5 ring-1 ring-hypothesis/25" : "p-3.5"}>
      <p className={tone === "after" ? "text-xs font-medium text-hypothesis" : "text-xs font-medium text-muted"}>{title}</p>
      <p className="mt-1 font-serif text-[1.05rem] leading-snug">{plan.headline}</p>
      <ul className="mt-2 space-y-1 text-[12.5px] leading-5 text-muted">
        {plan.steps.slice(0, tone === "after" ? 3 : 2).map((s) => <li key={s.text} className={s.status === "next" ? "text-fg" : undefined}>{s.text}</li>)}
      </ul>
    </div>
  );
}

export function ReplanPanel({ before, after, moved, isDemo, onClose }: { before: Plan; after: Plan; moved: Stakeholder | null; isDemo: boolean; onClose: () => void }) {
  const { reduce } = useReducedMotionSafe();
  const change = moved && moved.prev_priority !== null && moved.prev_priority !== moved.priority
    ? `${moved.name} moved from ${PRIORITY_WORDS[moved.prev_priority]} to ${PRIORITY_WORDS[moved.priority]}.`
    : null;
  return (
    <motion.aside
      initial={reduce ? false : { opacity: 0, x: 28 }}
      animate={{ opacity: 1, x: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, x: 20 }}
      transition={{ duration: 0.45, ease: EASE }}
      aria-label="What changed"
      className="mb-5"
    >
      <Bezel>
        <div className="relative space-y-2.5 p-4">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid size-8 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/10 hover:text-fg"><X size={16} weight="light" /></button>
          <div className="flex items-center gap-2 pr-8"><h3 className="font-serif text-xl">What changed</h3>{isDemo ? <DemoBadge /> : null}</div>
          {change ? <p className="text-[13.5px] text-signal">{change}</p> : null}
          <div className="grid gap-2">
            <Column title="Before" plan={before} tone="before" />
            <Column title="After" plan={after} tone="after" />
          </div>
          <p className="text-[12.5px] leading-5 text-muted">{after.reason}</p>
        </div>
      </Bezel>
    </motion.aside>
  );
}
