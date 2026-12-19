"use client";

import type { InferredFact } from "@/graph/types";

/**
 * Guesses Aberto has not confirmed, each with Confirm and Wrong. Shared by the Play card and the side panel of the expanded
 * view. A fact leaves the list as soon as it is answered; the hook puts it back if the answer did not go through.
 */
export function InferredList({ items, heading, error, onConfirm, onWrong }: { items: InferredFact[]; heading: string; error?: string | null; onConfirm: (id: string) => void; onWrong: (id: string) => void }) {
  if (items.length === 0 && !error) return null;
  return (
    <section aria-label={heading} className="flex flex-col">
      <h3 className="pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{heading}</h3>
      <ul>
        {items.map((f) => (
          <li key={f.id} className="flex items-center justify-between gap-2.5 border-t border-fg/[0.06] py-2.5">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[13px] leading-[18px]">{f.fact}</span>
              <span className="text-xs text-muted">{f.note}</span>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <button type="button" onClick={() => onConfirm(f.id)} aria-label={`Confirm: ${f.fact}`} className="min-h-8 rounded-full bg-tile px-3 py-1.5 text-xs text-confirmed transition-colors duration-300 hover:bg-[#b6afff]/60">Confirm</button>
              <button type="button" onClick={() => onWrong(f.id)} aria-label={`Wrong: ${f.fact}`} className="min-h-8 rounded-full bg-surface px-3 py-1.5 text-xs ring-1 ring-fg/15 transition-colors duration-300 hover:bg-fg/[0.04]">Wrong</button>
            </div>
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="pt-1 text-xs text-blocker">{error}</p> : null}
    </section>
  );
}
