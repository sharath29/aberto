"use client";

import { useId, useState } from "react";
import { motion } from "motion/react";
import { EASE, SPRING_NODE, useAfter, useReducedMotionSafe } from "@/lib/motion";
import type { LaidOutNode } from "@/lib/constellation-layout";
import { humanize, initials } from "@/lib/roles";
import { RELATIONSHIP_ORDER, type Stakeholder } from "@/types";

const C = { hypothesis: "#5752CA", confirmed: "#3F39A8", signal: "#9A5C00", blocker: "#B42318", mist: "#5F5D70", page: "#F6F5FB", surface: "#FFFFFF", fg: "#15171A" };
/** The avatar's radius. Everything drawn around it is measured from this. */
const R = 34;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function StakeholderNode({
  node, s, from, delay, selected, ripple, rippleKey, ghost, labelAbove, onSelect,
}: {
  node: LaidOutNode;
  s: Stakeholder;
  /** Where the node enters from: the account for the opening assembly, or null to pop in where it stands. */
  from: { x: number; y: number } | null;
  delay: number;
  selected: boolean;
  ripple: boolean;
  rippleKey: number | null;
  ghost: boolean;
  labelAbove: boolean;
  onSelect: () => void;
}) {
  const { reduce } = useReducedMotionSafe();
  const [hover, setHover] = useState(false);
  // The photo shows once it has loaded. Until then, and if it never does, the initials stand in.
  const [photo, setPhoto] = useState<"loading" | "shown" | "failed">("loading");
  const clipId = `ph-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const hasPhoto = !!s.photo_url && !s.is_missing_role && photo !== "failed";
  const stage = RELATIONSHIP_ORDER.indexOf(s.relationship_status) + 1;
  const advocate = s.relationship_status === "confirmed_advocate";
  const blocker = /blocker/.test(s.role_hypothesis);
  const color = s.is_missing_role ? C.mist : advocate ? C.confirmed : blocker ? C.blocker : C.hypothesis;
  const hypothesis = stage === 1 && !s.is_missing_role;
  const animate = !reduce;
  const settled = useAfter((delay + 1.5) * 1000);
  const move = reduce ? { duration: 0 } : settled ? SPRING_NODE : { ...SPRING_NODE, delay };
  const showTitle = hover || selected || (s.priority <= 2 && !s.is_missing_role);
  const label = s.is_missing_role ? clip(humanize(s.role_hypothesis), 26) : clip(s.name, 20);
  const sub = s.is_missing_role ? "not found yet" : showTitle && s.title ? clip(s.title, 26) : "";

  return (
    <>
      {ghost && node.prevX !== null && node.prevY !== null ? (
        <g aria-hidden="true">
          <motion.line x1={node.prevX} y1={node.prevY} x2={node.x} y2={node.y} stroke={C.signal} strokeWidth="1.5" strokeDasharray="4 5" initial={{ opacity: 0.8 }} animate={{ opacity: 0.0 }} transition={{ delay: 5, duration: 1.6, ease: EASE }} />
          <motion.circle cx={node.prevX} cy={node.prevY} r={R} fill="none" stroke={C.signal} strokeWidth="1.5" strokeDasharray="3 4" initial={{ opacity: 0.55 }} animate={{ opacity: 0 }} transition={{ delay: 5, duration: 1.6, ease: EASE }} />
        </g>
      ) : null}

      <motion.g
        initial={animate ? { x: from?.x ?? node.x, y: from?.y ?? node.y, opacity: 0, scale: from ? 0.6 : 0.85 } : { x: node.x, y: node.y, opacity: 1, scale: 1 }}
        animate={{ x: node.x, y: node.y, opacity: s.is_missing_role ? 0.7 : 1, scale: 1 }}
        transition={move}
        style={{ cursor: "pointer", transformOrigin: "0px 0px" }}
        role="button"
        tabIndex={0}
        aria-label={`${s.is_missing_role ? humanize(s.role_hypothesis) + ", not found yet" : `${s.name}, ${humanize(s.role_hypothesis)}, ${stage === 1 ? "hypothesis" : s.relationship_status.replace("_", " ")}`}`}
        onClick={onSelect}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); } }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
      >
        <circle r={R + 14} fill="transparent" />
        {ripple && !reduce ? (
          <motion.circle key={`r-${node.id}-${rippleKey}`} r={R} fill="none" stroke={C.signal} strokeWidth="2" initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 2.6, opacity: 0 }} transition={{ duration: 0.9, ease: EASE }} style={{ transformOrigin: "0px 0px" }} />
        ) : null}
        {selected ? <circle r={R + 10} fill="none" stroke={color} strokeOpacity="0.35" /> : null}
        <circle r={R} fill={advocate ? "rgba(63,57,168,0.14)" : C.surface} stroke={color} strokeWidth="1.75" strokeDasharray={hypothesis || s.is_missing_role ? "4 4" : undefined} />
        {hasPhoto ? (
          <g>
            <clipPath id={clipId}><circle r={R - 2.5} /></clipPath>
            <image href={s.photo_url!} x={-(R - 2.5)} y={-(R - 2.5)} width={(R - 2.5) * 2} height={(R - 2.5) * 2} clipPath={`url(#${clipId})`} preserveAspectRatio="xMidYMid slice" onLoad={() => setPhoto("shown")} onError={() => setPhoto("failed")} opacity={photo === "shown" ? 1 : 0} />
          </g>
        ) : null}
        {!s.is_missing_role ? (
          <motion.circle
            r={R + 5} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round"
            initial={{ pathLength: animate ? 0 : stage / 5 }} animate={{ pathLength: stage / 5 }} transition={reduce ? { duration: 0 } : { duration: 0.6, ease: EASE, delay: settled ? 0 : delay + 0.3 }}
            style={{ rotate: -90, transformOrigin: "0px 0px", opacity: 0.85 }}
          />
        ) : null}
        {s.email ? (
          <g transform={`translate(${R * 0.8},${-R * 0.8})`} aria-hidden="true">
            <circle r="10" fill={C.surface} stroke={C.confirmed} strokeWidth="1.5" />
            <text textAnchor="middle" dy="0.36em" fontSize="12" fontWeight="600" fill={C.confirmed}>@</text>
          </g>
        ) : null}
        {photo === "shown" && hasPhoto ? null : <text textAnchor="middle" dy="0.35em" fontSize="16" fontWeight="500" fill={s.is_missing_role ? C.mist : C.fg}>{s.is_missing_role ? "?" : initials(s.name)}</text>}
        <text y={labelAbove ? -(R + 14) : R + 22} textAnchor="middle" fontSize="13.5" fill={C.fg} style={{ paintOrder: "stroke", stroke: C.page, strokeWidth: 4, strokeLinejoin: "round" }}>{label}</text>
        {sub ? <text y={labelAbove ? -(R + 29) : R + 38} textAnchor="middle" fontSize="11.5" fill={C.mist} style={{ paintOrder: "stroke", stroke: C.page, strokeWidth: 4, strokeLinejoin: "round" }}>{sub}</text> : null}
      </motion.g>
    </>
  );
}
