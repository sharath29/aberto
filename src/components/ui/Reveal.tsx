"use client";

import { motion } from "motion/react";
import { EASE, useReducedMotionSafe } from "@/lib/motion";

/** One piece of a page's entrance: lifts in and fades up once on load. Staggered by `delay`. Skipped for reduced motion. */
export function Reveal({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }) {
  const { reduce } = useReducedMotionSafe();
  return (
    <motion.div className={className} initial={reduce ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.75, ease: EASE, delay }}>
      {children}
    </motion.div>
  );
}
