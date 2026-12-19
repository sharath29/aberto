"use client";

import { useMemo } from "react";
import { ArrowsOutSimple } from "@phosphor-icons/react";
import type { UseGraph } from "@/lib/use-graph";
import { GraphCanvas } from "./GraphCanvas";
import { cardGraph, filterGraph, ALL_FILTERS, updatedLine } from "./graph-style";
import { InferredList } from "./InferredList";
import { GraphLegend } from "./Legend";
import { UpdatingGlow } from "./UpdatingGlow";
import { cn } from "@/lib/cn";

/**
 * "What Aberto knows": the small graph in Play's right column, its legend, and the guesses waiting for the seller. When the
 * graph is off or empty it says so in one line and the rest of Play carries on.
 */
export function KnowledgeCard({ graph: state, company, onExpand }: { graph: UseGraph; company: string; onExpand: () => void }) {
  const { graph, error, confirm, wrong, updating } = state;
  const ok = graph && graph.status === "ok";
  // Memoised on the lists themselves, so a render that changes nothing does not hand the canvas new data and stir the layout.
  const nodes = graph?.nodes;
  const links = graph?.links;
  const shown = useMemo(() => {
    if (!nodes || !links) return null;
    const all = filterGraph(nodes, links, ALL_FILTERS);
    return cardGraph(all.nodes, all.links, company);
  }, [nodes, links, company]);

  return (
    <section aria-labelledby="kg-heading" className="flex flex-col gap-2.5 rounded-[28px] bg-surface p-[18px] shadow-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="kg-heading" className="font-serif text-[22px] font-normal leading-[26px]">What Aberto knows</h2>
          {ok ? <span className="text-xs text-muted">{updating ? "Updating…" : updatedLine(graph.updatedAt, graph.newToday)}</span> : null}
        </div>
        {ok ? (
          <button type="button" onClick={onExpand} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-page px-3.5 py-2 text-[13px] text-brand-deep transition-colors duration-300 hover:bg-tile">
            <ArrowsOutSimple size={12} weight="bold" aria-hidden="true" />Expand
          </button>
        ) : null}
      </div>

      {!graph ? (
        <div role="status" aria-label="Loading what Aberto knows" className="h-60 animate-pulse rounded-[18px] bg-fg/[0.06]" />
      ) : graph.status === "unavailable" ? (
        <p className="py-2 text-sm text-muted">The graph is unavailable right now.</p>
      ) : graph.status === "empty" ? (
        <p className="py-2 text-sm text-muted">{updating ? "Aberto is writing down what it has learned…" : <>Aberto hasn&apos;t learned anything about this account yet.</>}</p>
      ) : (
        <>
          <div className={cn("relative h-64 overflow-hidden rounded-[18px] bg-[#12111b] transition-shadow duration-700", updating && "shadow-[0_0_0_1px_rgba(182,175,255,0.35),0_0_28px_-6px_rgba(134,129,247,0.7)]")}>
            <GraphCanvas nodes={shown?.nodes ?? []} links={shown?.links ?? []} compact label={`Knowledge graph of ${company}: the people, the company, you and the conversations, with known links solid and inferred links dashed. Expand shows teams and topics too.`} />
            <UpdatingGlow on={updating} />
          </div>
          <GraphLegend types={[...new Set((shown?.nodes ?? []).map((n) => n.type))]} />
          <div className="mt-1">
            <InferredList items={graph.inferred} heading="Inferred, not confirmed" error={error} onConfirm={(id) => void confirm(id)} onWrong={(id) => void wrong(id)} />
          </div>
        </>
      )}
    </section>
  );
}
