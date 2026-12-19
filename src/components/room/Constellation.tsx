"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { extents, layoutNodes, priorityRadius } from "@/lib/constellation-layout";
import { EASE, SPRING_NODE, useAfter, useReducedMotionSafe } from "@/lib/motion";
import type { Stakeholder } from "@/types";
import { StakeholderNode } from "./StakeholderNode";
import { WorkNote } from "./WorkNote";

/** Splits a company name into at most two short lines for the account disc. */
function companyLines(name: string): string[] {
  const words = name.trim().split(/\s+/);
  if (words.length < 2 || name.length <= 11) return [name.length > 16 ? `${name.slice(0, 15)}…` : name];
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")].map((l) => (l.length > 14 ? `${l.slice(0, 13)}…` : l));
}

/** The line from the account to one person. History lines draw outward during the opening assembly; live ones grow in place. */
function EvidenceLine({ cx, cy, x, y, tint, missing, history, delay, reduce }: { cx: number; cy: number; x: number; y: number; tint: string; missing: boolean; history: boolean; delay: number; reduce: boolean }) {
  const settled = useAfter(history ? (delay + 1) * 1000 : 0);
  const entrance = history ? { duration: 0.6, ease: EASE, delay } : { duration: 0.55, ease: EASE };
  return (
    <motion.line
      x1={cx} y1={cy}
      initial={reduce ? { x2: x, y2: y, opacity: 1 } : { x2: cx, y2: cy, opacity: 0 }}
      animate={{ x2: x, y2: y, opacity: 1 }}
      transition={reduce ? { duration: 0 } : settled ? SPRING_NODE : entrance}
      stroke={tint} strokeOpacity={missing ? 0.14 : 0.28} strokeWidth="1" strokeDasharray={missing ? "2 5" : undefined}
    />
  );
}

export function Constellation({
  company, logo, stakeholders, liveFromSeq, replan, selectedId, onSelect, step,
}: {
  /** The company logo, when a data provider has one. It sits in the middle of the orbit with the name below it. */
  logo?: string | null;
  /** What Aberto is doing right now, shown while it looks for people. */
  step?: string | null;
  company: string;
  stakeholders: Stakeholder[];
  liveFromSeq: number | null;
  replan: { stakeholderId: string | null; at: number } | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { reduce } = useReducedMotionSafe();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 640, height: 560 });
  const known = useRef<Set<string> | null>(null);
  const [ghostFor, setGhostFor] = useState<string | null>(null);
  const [rippleAt, setRippleAt] = useState<number | null>(null);
  // The logo shows once it has loaded. Until then, and if it never does, the name stands in the middle as before.
  const [logoState, setLogoState] = useState<{ src: string; ok: boolean } | null>(null);
  const logoShown = !!logo && logoState?.src === logo && logoState.ok;
  const logoClip = `lg-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ width: Math.max(280, e.contentRect.width), height: Math.max(380, e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Nodes that exist when replay settles are "history" and render in place. Later arrivals animate in.
  useEffect(() => {
    if (liveFromSeq !== null && known.current === null) known.current = new Set(stakeholders.map((s) => s.id));
  }, [liveFromSeq, stakeholders]);

  useEffect(() => {
    if (liveFromSeq === null || !replan?.stakeholderId || replan.at <= liveFromSeq) return;
    setGhostFor(replan.stakeholderId);
    setRippleAt(replan.at);
    const t = setTimeout(() => setGhostFor(null), 7000);
    return () => clearTimeout(t);
  }, [replan?.at, replan?.stakeholderId, liveFromSeq]);

  const nodes = useMemo(() => layoutNodes(stakeholders, size), [stakeholders, size]);
  const byId = useMemo(() => new Map(stakeholders.map((s) => [s.id, s])), [stakeholders]);
  const { cx, cy, rx, ry } = extents(size);
  // People are brought in by priority, so the closest to the middle arrive first.
  const rankById = useMemo(() => new Map([...stakeholders].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name)).map((s, i) => [s.id, i])), [stakeholders]);
  const isLive = (id: string) => liveFromSeq !== null && known.current !== null && !known.current.has(id);
  const assemblyDelay = (id: string) => 0.5 + Math.min(rankById.get(id) ?? 0, 9) * 0.07;

  return (
    <div ref={box} className="relative h-full min-h-[34rem] w-full lg:min-h-[24rem]">
      <svg width={size.width} height={size.height} viewBox={`0 0 ${size.width} ${size.height}`} className="absolute inset-0 overflow-visible" role="group" aria-label={`Buying group map for ${company}`}>
        {[1, 2, 3, 4, 5].map((p) => (
          <motion.ellipse key={p} cx={cx} cy={cy} rx={priorityRadius(p) * rx} ry={priorityRadius(p) * ry} fill="none" stroke="#15171A" strokeOpacity={p === 1 ? 0.14 : 0.08} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: EASE, delay: (p - 1) * 0.07 }} />
        ))}

        <motion.g aria-hidden="true" initial={reduce ? false : { opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...SPRING_NODE, delay: 0.2 }} style={{ transformBox: "fill-box", transformOrigin: "center" }}>
          <circle cx={cx} cy={cy} r="46" fill="#FFFFFF" stroke="#5752CA" strokeOpacity="0.45" />
          {logo && !(logoState?.src === logo && !logoState.ok) ? (
            <g>
              <clipPath id={logoClip}><circle cx={cx} cy={cy} r="40" /></clipPath>
              <image href={logo} x={cx - 30} y={cy - 30} width="60" height="60" clipPath={`url(#${logoClip})`} preserveAspectRatio="xMidYMid meet" opacity={logoShown ? 1 : 0} onLoad={() => setLogoState({ src: logo, ok: true })} onError={() => setLogoState({ src: logo, ok: false })} />
            </g>
          ) : null}
          {logoShown ? (
            <text x={cx} y={cy + 46 + 22} textAnchor="middle" fontSize="16" fill="#15171A" style={{ fontFamily: "var(--font-serif)", paintOrder: "stroke", stroke: "#F6F5FB", strokeWidth: 4, strokeLinejoin: "round" }}>{company.length > 26 ? `${company.slice(0, 25)}…` : company}</text>
          ) : companyLines(company).map((line, i, all) => (
            <text key={i} x={cx} y={cy + (i - (all.length - 1) / 2) * 16} dy="0.35em" textAnchor="middle" fontSize={line.length > 10 ? 12.5 : 14.5} fill="#15171A" style={{ fontFamily: "var(--font-serif)" }}>{line}</text>
          ))}
        </motion.g>

        {!stakeholders.length && step ? (
          <g aria-hidden="true">
            <g className="orbit-scan" style={{ transformOrigin: `${cx}px ${cy}px` }}>
              <path d={`M${cx + 66},${cy} A66,66 0 0 1 ${cx},${cy + 66}`} fill="none" stroke="#5752CA" strokeOpacity="0.55" strokeWidth="2.5" strokeLinecap="round" />
              <path d={`M${cx - 66},${cy} A66,66 0 0 1 ${cx},${cy - 66}`} fill="none" stroke="#5752CA" strokeOpacity="0.25" strokeWidth="2.5" strokeLinecap="round" />
            </g>
            {[0, 1, 2].map((i) => {
              const a = (i * 2.1 + 0.6) % (Math.PI * 2);
              return <circle key={i} cx={cx + Math.cos(a) * rx * 0.62} cy={cy + Math.sin(a) * ry * 0.62} r="9" fill="none" stroke="#5752CA" strokeOpacity="0.35" strokeDasharray="3 4" className="animate-pulse" style={{ animationDelay: `${i * 0.5}s` }} />;
            })}
          </g>
        ) : null}

        {nodes.map((n) => {
          const s = byId.get(n.id)!;
          const tint = s.is_missing_role ? "#5F5D70" : s.relationship_status === "confirmed_advocate" ? "#3F39A8" : "#5752CA";
          return <EvidenceLine key={`l-${n.id}`} cx={cx} cy={cy} x={n.x} y={n.y} tint={tint} missing={s.is_missing_role} history={!isLive(n.id)} delay={assemblyDelay(n.id)} reduce={reduce} />;
        })}

        {nodes.map((n) => {
          const s = byId.get(n.id)!;
          const live = isLive(n.id);
          return (
            <StakeholderNode
              key={n.id}
              node={n}
              s={s}
              from={live ? null : { x: cx, y: cy }}
              delay={live ? 0 : assemblyDelay(n.id)}
              selected={selectedId === n.id}
              ripple={rippleAt !== null && replan?.stakeholderId === n.id}
              rippleKey={rippleAt}
              ghost={ghostFor === n.id}
              labelAbove={n.y < cy - 24}
              onSelect={() => onSelect(n.id)}
            />
          );
        })}
      </svg>


      <ul className="pointer-events-none absolute bottom-1 left-0 space-y-1 text-[11.5px] leading-4 text-muted/80">
        <li>Closer to the middle means approach sooner.</li>
        <li className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-full border border-dashed border-hypothesis" /> hypothesis <span className="ml-2 inline-block size-2.5 rounded-full border border-hypothesis" /> contacted <span className="ml-2 inline-block size-2.5 rounded-full bg-confirmed/40 ring-1 ring-confirmed" /> advocate <span className="ml-2 text-confirmed">@</span> work email found</li>
      </ul>

      {!stakeholders.length ? (
        <div className="pointer-events-none absolute inset-x-0 top-[calc(50%+4.5rem)] mx-auto flex max-w-sm justify-center px-4 text-center">
          {step ? <WorkNote step={step} /> : <p className="text-sm text-muted">People appear here as Aberto finds them.</p>}
        </div>
      ) : null}
    </div>
  );
}
