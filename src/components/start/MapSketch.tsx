"use client";

import { motion } from "motion/react";
import { EASE, SPRING_NODE, useReducedMotionSafe } from "@/lib/motion";

const DOTS = [
  { x: 300, y: 118, r: 7, c: "#5752CA", dashed: true },
  { x: 410, y: 214, r: 6, c: "#3F39A8", dashed: false },
  { x: 384, y: 372, r: 6, c: "#5752CA", dashed: true },
  { x: 214, y: 396, r: 5, c: "#5752CA", dashed: true },
  { x: 118, y: 268, r: 6, c: "#9A5C00", dashed: true },
  { x: 196, y: 150, r: 5, c: "#5752CA", dashed: true },
  { x: 330, y: 280, r: 5, c: "#5752CA", dashed: false },
];

/** A sketch of what a mission becomes. On load it draws itself once: rings, then the account, then people reaching out. */
export function MapSketch({ className }: { className?: string }) {
  const { reduce } = useReducedMotionSafe();
  const still = reduce ? false : undefined;
  return (
    <svg viewBox="0 0 520 520" className={className} aria-hidden="true">
      {[70, 130, 190, 250].map((r, i) => (
        <motion.circle key={r} cx="260" cy="260" r={r} fill="none" stroke="#15171A" strokeOpacity="0.1" initial={still ?? { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.3, ease: EASE, delay: 0.25 + i * 0.14 }} />
      ))}
      <motion.circle cx="260" cy="260" r="34" fill="#FFFFFF" stroke="#5752CA" strokeOpacity="0.5" initial={still ?? { scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...SPRING_NODE, delay: 0.5 }} style={{ transformOrigin: "260px 260px" }} />
      {DOTS.map((d, i) => (
        <g key={i}>
          <motion.line x1="260" y1="260" x2={d.x} y2={d.y} stroke={d.c} strokeOpacity="0.35" initial={still ?? { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7, ease: EASE, delay: 0.9 + i * 0.1 }} />
          <motion.circle cx={d.x} cy={d.y} r={d.r * 2.2} fill="#F6F5FB" stroke={d.c} strokeWidth="1.5" strokeDasharray={d.dashed ? "3 3" : undefined} initial={still ?? { scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...SPRING_NODE, delay: 1.15 + i * 0.1 }} style={{ transformOrigin: `${d.x}px ${d.y}px` }} />
        </g>
      ))}
    </svg>
  );
}
