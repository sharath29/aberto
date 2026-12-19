"use client";

import { useMemo, useState } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { calendarItems, type PathNode } from "@/lib/path-model";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const monthStartOf = (day: string) => new Date(`${day.slice(0, 7)}-01T00:00:00.000Z`);

/** How a row reads inside a day's cell: a touch as "Email 2 · Priya", anything else by its title. */
function chipLabel(n: PathNode): string {
  if (n.touch) return `${n.kind === "linkedin" ? "LinkedIn" : "Email"} ${n.touch.no}${n.person ? ` · ${n.person.split(" ")[0]}` : ""}`;
  return n.title;
}

/** What kind of moment a chip is, by its look: needs you, happened, scheduled, suggested by Aberto, or a setback. */
function chipStyle(n: PathNode): string {
  if (n.phase === "now") return "bg-brand text-white";
  if (n.tone === "proposal") return "border border-dashed border-signal bg-signal/10 text-signal";
  if (n.touch?.needsApproval) return "border border-dashed border-signal bg-surface text-signal";
  if (n.phase === "past") {
    if (n.tone === "setback") return "bg-blocker/15 text-blocker";
    if (n.tone === "win") return "bg-confirmed/15 text-confirmed";
    if (n.tone === "signal") return "bg-signal/15 text-signal";
    return "bg-tile text-hypothesis";
  }
  if (n.phase === "close") return "border border-fg/30 bg-surface text-fg";
  return "border border-dashed border-fg/40 bg-surface text-fg/80";
}

/**
 * The path as a month calendar. Every row with a day sits on it, the same rows as the timeline; picking one selects it, and the
 * card beside the calendar shows its details. A sequence shows as its touches. What has no day yet is listed under the month.
 */
export function Calendar({ nodes, selectedKey, onSelect }: { nodes: PathNode[]; selectedKey: string | null; onSelect: (key: string) => void }) {
  const today = iso(new Date());
  const [month, setMonth] = useState(() => monthStartOf(today));
  const [openDay, setOpenDay] = useState<string | null>(null);
  const { byDay, undated } = useMemo(() => calendarItems(nodes, today), [nodes, today]);

  // Whole weeks, Monday first, covering the month.
  const first = month;
  const lead = (first.getUTCDay() + 6) % 7;
  const gridStart = addDays(first, -lead);
  const nextMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1));
  const weeks = Math.ceil((lead + Math.round((nextMonth.getTime() - first.getTime()) / 86_400_000)) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  const shift = (by: number) => { setMonth(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + by, 1))); setOpenDay(null); };
  const title = first.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const agenda = openDay ? byDay[openDay] ?? [] : [];

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-serif text-2xl leading-none" aria-live="polite">{title}</h3>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => shift(-1)} aria-label="Previous month" className="grid size-8 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/[0.06] hover:text-fg"><CaretLeft size={15} weight="bold" /></button>
          <button type="button" onClick={() => { setMonth(monthStartOf(today)); setOpenDay(today); }} className="rounded-full px-3 py-1 text-[13px] text-muted ring-1 ring-fg/10 transition-colors duration-300 hover:text-fg">Today</button>
          <button type="button" onClick={() => shift(1)} aria-label="Next month" className="grid size-8 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/[0.06] hover:text-fg"><CaretRight size={15} weight="bold" /></button>
        </div>
      </div>

      <div role="grid" aria-label={title} className="mt-4 overflow-hidden rounded-2xl bg-surface ring-1 ring-fg/[0.08]">
        <div role="row" className="grid grid-cols-7 border-b border-fg/[0.06] bg-fg/[0.02]">
          {DAY_NAMES.map((d, i) => <div key={d} role="columnheader" className={cn("px-2 py-1.5 text-[11px] font-medium uppercase tracking-[0.1em] text-muted", i > 4 && "text-muted/60")}>{d}</div>)}
        </div>
        {Array.from({ length: weeks }, (_, w) => (
          <div key={w} role="row" className="grid grid-cols-7 border-b border-fg/[0.06] last:border-b-0">
            {days.slice(w * 7, w * 7 + 7).map((d, i) => {
              const day = iso(d);
              const inMonth = d.getUTCMonth() === first.getUTCMonth();
              const items = byDay[day] ?? [];
              const shown = items.slice(0, 2);
              return (
                <div key={day} role="gridcell" aria-label={`${d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}, ${items.length} ${items.length === 1 ? "item" : "items"}`} className={cn("min-h-[5.5rem] min-w-0 border-r border-fg/[0.06] p-1 last:border-r-0", !inMonth && "bg-fg/[0.025]", i > 4 && inMonth && "bg-fg/[0.015]", openDay === day && "bg-tile/50")}>
                  <button type="button" onClick={() => setOpenDay((cur) => (cur === day ? null : day))} aria-label={`Show ${day}`} className={cn("mb-0.5 grid size-6 place-items-center rounded-full text-[12px] transition-colors duration-300 hover:bg-fg/[0.07]", !inMonth && "text-muted/50", day === today ? "bg-fg text-white hover:bg-fg" : inMonth ? "text-fg/80" : "")}>{d.getUTCDate()}</button>
                  <div className="space-y-0.5">
                    {shown.map((n) => (
                      <button key={n.key} type="button" onClick={() => onSelect(n.key)} aria-pressed={n.key === selectedKey} title={n.title} className={cn("block w-full truncate rounded-md px-1.5 py-0.5 text-left text-[11px] leading-4 transition-shadow duration-200", chipStyle(n), n.key === selectedKey && "ring-2 ring-hypothesis/70 ring-offset-1")}>{chipLabel(n)}</button>
                    ))}
                    {items.length > shown.length ? <button type="button" onClick={() => setOpenDay(day)} className="px-1 text-[11px] text-muted hover:text-fg">+{items.length - shown.length} more</button> : null}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {openDay ? (
        <section aria-label={`Items on ${openDay}`} className="mt-4 rounded-2xl bg-surface p-3 ring-1 ring-fg/[0.08]">
          <h4 className="px-1 text-[12px] font-medium uppercase tracking-[0.1em] text-muted">{new Date(`${openDay}T00:00:00.000Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}</h4>
          {agenda.length ? (
            <ul className="mt-1.5 space-y-0.5">
              {agenda.map((n) => (
                <li key={n.key}><button type="button" onClick={() => onSelect(n.key)} aria-pressed={n.key === selectedKey} className={cn("flex w-full items-baseline gap-2 rounded-xl px-2 py-1.5 text-left text-[13.5px] transition-colors duration-300 hover:bg-fg/[0.04]", n.key === selectedKey && "bg-tile")}><span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-[11px] leading-4", chipStyle(n))}>{n.touch ? (n.kind === "linkedin" ? "LinkedIn" : "Email") : n.phase === "now" ? "Needs you" : n.phase === "past" ? "Happened" : "Planned"}</span><span className="min-w-0 truncate">{n.touch ? `${chipLabel(n)}${n.detail ? `: ${n.detail}` : ""}` : n.title}</span></button></li>
              ))}
            </ul>
          ) : <p className="mt-1.5 px-1 text-[13px] text-muted">Nothing on this day.</p>}
        </section>
      ) : null}

      {undated.length ? (
        <section aria-label="Not dated yet" className="mt-5">
          <h4 className="text-[12px] font-medium uppercase tracking-[0.1em] text-muted">Not dated yet</h4>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {undated.map((n) => (
              <li key={n.key}><button type="button" onClick={() => onSelect(n.key)} aria-pressed={n.key === selectedKey} title={n.condition ?? n.title} className={cn("rounded-full px-3 py-1 text-[12.5px] transition-shadow duration-200", chipStyle(n), n.key === selectedKey && "ring-2 ring-hypothesis/70 ring-offset-1")}>{n.title}</button></li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
