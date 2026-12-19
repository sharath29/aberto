"use client";

import { useEffect, useRef, useState } from "react";
import { CaretDown, Check, Info } from "@phosphor-icons/react";
import { GmailIcon, LinkedInIcon } from "@/components/ui/BrandIcons";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { cn } from "@/lib/cn";
import type { PathNode } from "@/lib/path-model";
import { fmtDay } from "@/lib/dates";
import { nodeIcon, nodeSurface, nodeTag, nodeWhen } from "./node-style";

/** What can be selected: real things on the path, not the resting marker, a fold of old moments, or a loading placeholder. */
export const isSelectable = (n: PathNode) => !n.skeleton && n.kind !== "here" && n.kind !== "earlier";

/** A touch of a sequence, drawn small on white with its channel's logo: sent is ringed in green, planned is dashed, stopped is faded. */
function touchDot(n: PathNode): string {
  const st = n.touch?.state;
  if (st === "done") return "bg-surface ring-2 ring-hypothesis";
  if (st === "stopped" || st === "paused") return "bg-surface opacity-50 grayscale ring-1 ring-fg/15";
  return "border-2 border-dashed border-fg/40 bg-surface";
}

/**
 * The path as a classic vertical timeline: a date, a dot on a line, a title and one line of context. One row is always selected;
 * its details are shown beside the timeline, or, on a narrow screen, directly under the row.
 */
export function Timeline({ nodes, selectedKey, onSelect, onExpandEarlier, inline }: { nodes: PathNode[]; selectedKey: string | null; onSelect: (key: string) => void; onExpandEarlier: () => void; inline: (node: PathNode) => React.ReactNode }) {
  const list = useRef<HTMLOListElement>(null);
  const first = useRef(true);

  // Bring the selected row into view: centred when the page opens, then only as far as needed.
  useEffect(() => {
    if (!selectedKey) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(selectedKey)}"]`);
    el?.scrollIntoView({ block: first.current ? "center" : "nearest" });
    first.current = false;
  }, [selectedKey]);

  // Sequences open into their touches. The seller opens one, or picks a touch, which opens its sequence.
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (key: string, on?: boolean) => setOpen((cur) => {
    const next = new Set(cur);
    if (on ?? !next.has(key)) next.add(key); else next.delete(key);
    return next;
  });
  useEffect(() => {
    const parent = nodes.find((n) => n.children?.some((c) => c.key === selectedKey));
    if (parent) setOpen((cur) => (cur.has(parent.key) ? cur : new Set(cur).add(parent.key)));
  }, [selectedKey, nodes]);

  const rows = nodes.flatMap((n) => [{ n, child: false }, ...(n.children && open.has(n.key) ? n.children.map((c) => ({ n: c, child: true })) : [])]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const ids = rows.filter((r) => isSelectable(r.n)).map((r) => r.n.key);
    const at = ids.indexOf(selectedKey ?? "");
    const next = ids[Math.min(ids.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (!next || next === selectedKey) return;
    e.preventDefault();
    onSelect(next);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(next)}"] button`)?.focus());
  }

  return (
    <ol ref={list} onKeyDown={onKeyDown} aria-label="Tasks on the path" className="relative">
      {rows.map(({ n, child }, i) => {
        const selected = n.key === selectedKey;
        const Icon = nodeIcon(n);
        const tag = child ? null : nodeTag(n);
        const firstRow = i === 0, lastRow = i === rows.length - 1;
        const sub = [child ? null : n.person, n.detail, n.note, n.condition ? (n.at ? `only if ${n.condition.replace(/^(only\s+)?if\s+/i, "")}` : `waits for ${n.condition}`) : null].filter(Boolean).join(" · ");
        const solid = n.phase === "past" || (n.phase === "now" && n.here);
        const expandable = !child && !!n.children?.length;
        const expanded = open.has(n.key);
        const Channel = n.kind === "linkedin" ? LinkedInIcon : GmailIcon;
        return (
          <li key={n.key} data-key={n.key} className="grid grid-cols-[4.25rem_2.25rem_minmax(0,1fr)] gap-x-3">
            <p className={cn("text-right leading-5 text-muted", child ? "pt-1.5 text-[11.5px]" : "pt-2.5 text-[12px]")}>{child ? (n.at ? fmtDay(n.at) : "") : nodeWhen(n)}</p>

            <div className="relative">
              <span aria-hidden="true" className={cn("absolute left-1/2 w-0 -translate-x-1/2 border-l-2", firstRow ? "top-[1.125rem]" : "top-0", lastRow ? "h-[1.125rem]" : "bottom-0", solid ? "border-hypothesis/50" : "border-dotted border-fg/25")} />
              {child ? (
                <span aria-hidden="true" className={cn("relative z-10 mt-0.5 grid size-6 place-items-center rounded-full", touchDot(n))}>
                  <Channel size={14} />
                  {n.touch?.state === "done" ? <span className="absolute -bottom-0.5 -right-0.5 grid size-3 place-items-center rounded-full bg-hypothesis text-white ring-1 ring-surface"><Check size={8} weight="bold" /></span> : null}
                </span>
              ) : (
                <span aria-hidden="true" className={cn("relative z-10 mt-1 grid size-9 place-items-center rounded-full", n.kind === "here" ? "bg-surface text-hypothesis ring-2 ring-hypothesis" : nodeSurface(n))}>
                  {n.skeleton ? null : <Icon size={18} weight="duotone" />}
                </span>
              )}
            </div>

            <div className={cn("min-w-0", child ? "pb-1.5" : "pb-3")}>
              {n.skeleton ? (
                <div className="space-y-2 pt-2.5" aria-hidden="true"><div className="shimmer h-3.5 w-40 rounded-full" /><div className="shimmer h-2.5 w-24 rounded-full" /></div>
              ) : n.kind === "here" ? (
                <p className="pt-2.5 text-[13px] text-muted"><span className="mr-2 rounded-full bg-fg px-2.5 py-0.5 text-[11px] font-medium text-white">You are here</span>{n.title}</p>
              ) : n.kind === "earlier" ? (
                <button type="button" onClick={onExpandEarlier} className="mt-2 rounded-full px-1 py-0.5 text-left text-[13px] text-muted underline decoration-fg/20 underline-offset-2 transition-colors duration-300 hover:text-fg">{n.title}. Show them</button>
              ) : (
                <>
                  <div className="flex items-start gap-1">
                    <button type="button" onClick={() => { onSelect(n.key); if (expandable) toggle(n.key, true); }} aria-current={selected ? "true" : undefined} className={cn("block min-w-0 flex-1 rounded-2xl px-3 text-left transition-[background-color,box-shadow] duration-300", child ? "py-1" : "py-2", selected ? "bg-surface shadow-card ring-1 ring-hypothesis/30" : "hover:bg-fg/[0.04]")}>
                      {n.here || tag ? (
                        <span className="mb-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-medium uppercase tracking-[0.1em]">
                          {n.here ? <span className="rounded-full bg-fg px-2 py-0.5 normal-case tracking-normal text-white">You are here</span> : null}
                          {tag ? <span className={tag.cls}>{tag.text}</span> : null}
                          {n.isDemo ? <DemoBadge /> : null}
                        </span>
                      ) : null}
                      <span className={cn("block font-medium leading-snug text-fg", child ? "text-[14px]" : "text-[15px]")}>{n.title}{child && n.touch?.approved && n.touch.state === "scheduled" ? <span className="ml-2 rounded-full bg-hypothesis/12 px-2 py-0.5 align-middle text-[10.5px] font-medium text-hypothesis">Approved</span> : null}</span>
                      {sub ? <span className={cn("mt-0.5 text-[12.5px] leading-5 text-muted", child ? "line-clamp-2" : "line-clamp-1")}>{sub}</span> : null}
                    </button>
                    {expandable ? (
                      <button type="button" onClick={() => toggle(n.key)} aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Show"} the ${n.children!.length} touches of ${n.title}`} className="mt-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/[0.06] hover:text-fg">
                        <CaretDown size={14} weight="bold" className={cn("transition-transform duration-300", expanded && "rotate-180")} />
                      </button>
                    ) : null}
                  </div>
                  {selected ? <div className="mt-2">{inline(n)}</div> : null}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
