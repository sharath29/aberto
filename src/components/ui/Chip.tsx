"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { SPRING_NODE, useReducedMotionSafe } from "@/lib/motion";

/** A rule the seller can toggle. Settles into place when it first appears. */
export function Chip({ label, on, onToggle, index = 0 }: { label: string; on: boolean; onToggle?: () => void; index?: number }) {
  const { reduce } = useReducedMotionSafe();
  return (
    <motion.li
      layout={!reduce}
      initial={reduce ? false : { opacity: 0, scale: 0.9, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ ...SPRING_NODE, delay: reduce ? 0 : index * 0.07 }}
      className="list-none"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={on}
        className={cn(
          "flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm ring-1 transition-colors duration-300",
          on ? "bg-hypothesis/12 text-fg ring-hypothesis/35" : "bg-fg/[0.03] text-muted ring-fg/10 line-through decoration-fg/20",
        )}
      >
        <span className={cn("size-1.5 rounded-full transition-colors duration-300", on ? "bg-hypothesis" : "bg-fg/25")} />
        {label}
      </button>
    </motion.li>
  );
}
