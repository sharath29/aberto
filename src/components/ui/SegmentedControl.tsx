"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { SPRING_NODE, useReducedMotionSafe } from "@/lib/motion";

export interface Segment {
  id: string;
  label: string;
  /** A shorter label for narrow screens. */
  short?: string;
  icon?: React.ReactNode;
  badge?: number;
  href?: string;
}

/** The page's one segmented control. It switches pages on the start screens and views inside a mission. */
export function SegmentedControl({ segments, value, onChange, label, idPrefix }: { segments: Segment[]; value: string; onChange?: (id: string) => void; label: string; idPrefix: string }) {
  const { reduce } = useReducedMotionSafe();
  const tabs = !!onChange;
  const move = (e: React.KeyboardEvent) => {
    if (!tabs || !["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = segments.findIndex((s) => s.id === value);
    const next = e.key === "Home" ? 0 : e.key === "End" ? segments.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + segments.length) % segments.length;
    onChange!(segments[next].id);
    requestAnimationFrame(() => document.getElementById(`${idPrefix}-${segments[next].id}`)?.focus());
  };
  return (
    <div role={tabs ? "tablist" : undefined} aria-label={label} onKeyDown={move} className="flex gap-0.5 rounded-full bg-surface p-1 ring-1 ring-fg/10 shadow-card">
      {segments.map((s) => {
        const active = value === s.id;
        const cls = cn("relative flex items-center gap-2 rounded-full px-4 py-1.5 text-sm transition-colors duration-300", active ? "text-hypothesis" : "text-muted hover:text-fg");
        const inner = (
          <>
            {active ? <motion.span layoutId={`${idPrefix}-active`} className="absolute inset-0 rounded-full bg-tile" transition={reduce ? { duration: 0 } : SPRING_NODE} /> : null}
            {s.icon ? <span className="relative">{s.icon}</span> : null}
            <span className="relative">{s.short ? <><span className="sm:hidden">{s.short}</span><span className="max-sm:hidden">{s.label}</span></> : s.label}</span>
            {s.badge ? <span aria-label={`${s.badge} need you`} className="relative grid min-w-[1.25rem] place-items-center rounded-full bg-brand px-1.5 text-[11px] font-medium leading-5 text-white">{s.badge}</span> : null}
          </>
        );
        return s.href ? (
          <Link key={s.id} href={s.href} aria-current={active ? "page" : undefined} className={cls}>{inner}</Link>
        ) : (
          <button key={s.id} id={`${idPrefix}-${s.id}`} type="button" role="tab" aria-selected={active} aria-controls="room-panel" tabIndex={active ? 0 : -1} onClick={() => onChange?.(s.id)} className={cls}>{inner}</button>
        );
      })}
    </div>
  );
}
