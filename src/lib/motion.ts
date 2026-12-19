"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

export const EASE = [0.32, 0.72, 0, 1] as const;
export const SPRING_NODE = { type: "spring", stiffness: 260, damping: 24 } as const;
export const SPRING_SOFT = { type: "spring", stiffness: 180, damping: 26 } as const;

/** `reduce` is true when the person asked their system for less motion. */
export function useReducedMotionSafe(): { reduce: boolean } {
  return { reduce: !!useReducedMotion() };
}

/** False for `ms` after mount, then true. Lets an entrance delay apply once without delaying later moves. */
export function useAfter(ms: number): boolean {
  const [done, setDone] = useState(ms <= 0);
  useEffect(() => {
    if (ms <= 0) return;
    const timer = setTimeout(() => setDone(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return done;
}
