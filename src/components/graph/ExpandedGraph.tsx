"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import type { UseGraph } from "@/lib/use-graph";
import { GraphCanvas } from "./GraphCanvas";
import { ALL_FILTERS, countsLine, FILTER_CHIPS, filterGraph, replayFrames, revealUpTo, type GraphFilters } from "./graph-style";
import { ReplayBar, useReplay } from "./Replay";
import { UpdatingGlow } from "./UpdatingGlow";
import { GraphLegend, NodeSwatch } from "./Legend";
import { InferredList } from "./InferredList";
import { PersonPanel } from "./PersonPanel";

/**
 * The graph at full size, in place of the room's content (the header stays). Chips switch kinds of nodes and known or
 * inferred links on and off; clicking a node opens its facts in the panel beside the canvas. Escape or the close button
 * goes back to Play.
 */
export function ExpandedGraph({ graph: state, company, onClose }: { graph: UseGraph; company: string; onClose: () => void }) {
  const { graph, error, confirm, wrong, updating } = state;
  const [filters, setFilters] = useState<GraphFilters>(ALL_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // The person button that opened the panel, so closing the panel puts keyboard focus back where it was.
  const openedFrom = useRef<string | null>(null);
  const personButtons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    if (selectedId !== null) return;
    const from = openedFrom.current;
    openedFrom.current = null;
    // Closing the panel removed the focused control; without this, focus would fall back to the page.
    if (from) personButtons.current.get(from)?.focus();
    else if (document.activeElement === document.body) closeRef.current?.focus();
  }, [selectedId]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ok = !!graph && graph.status === "ok";
  const nodes = graph?.nodes;
  const links = graph?.links;
  const shown = useMemo(() => (ok && nodes && links ? filterGraph(nodes, links, filters) : { nodes: [], links: [] }), [ok, nodes, links, filters]);
  const selected = graph?.nodes.find((n) => n.id === selectedId) ?? null;
  const people = graph?.nodes.filter((n) => n.type === "person") ?? [];
  const toggle = (key: keyof GraphFilters) => setFilters((f) => ({ ...f, [key]: !f[key] }));
  // The timeline replay builds what is on screen up step by step; with it closed, the whole graph shows.
  const steps = graph?.steps;
  const frames = useMemo(() => (steps ? replayFrames(steps, shown.nodes, shown.links) : []), [steps, shown]);
  const replay = useReplay(frames.length);
  const reveal = useMemo(() => (replay.at === null ? null : revealUpTo(frames, replay.at)), [frames, replay.at]);

  return (
    <section aria-label={`What Aberto knows about ${company}`} className="scroll-quiet flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto pb-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close the graph and go back to Play" className="grid size-11 shrink-0 place-items-center rounded-full bg-surface shadow-card transition-transform duration-300 ease-loki active:scale-[0.96]"><X size={16} weight="bold" /></button>
          <h1 className="font-serif text-[30px] font-normal leading-[34px]">What Aberto knows about {company}</h1>
        </div>
        <div role="group" aria-label="Show" className="flex flex-wrap items-center gap-1.5">
          {FILTER_CHIPS.map((c) => (
            <span key={c.key} className="contents">
              {c.key === "known" ? <span aria-hidden="true" className="mx-1 w-px self-stretch bg-fg/10" /> : null}
              <button type="button" aria-pressed={filters[c.key]} onClick={() => toggle(c.key)} className={cn("flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] transition-colors duration-300", filters[c.key] ? "bg-tile text-brand-deep" : "bg-surface text-muted ring-1 ring-fg/10 hover:text-fg")}>
                {c.type ? <span className={cn("transition-opacity duration-300", !filters[c.key] && "opacity-40")}><NodeSwatch node={{ id: c.type, label: c.label, type: c.type, subtitle: null, summary: null, role: null, champion: false, possibleBlocker: false, isNew: false, createdAt: "" }} size={10} /></span> : null}
                {c.label}
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
        <section aria-label="Knowledge graph" className={cn("relative flex min-h-[30rem] min-w-0 flex-1 flex-col gap-2.5 rounded-[28px] bg-[#12111b] px-[18px] pb-3.5 pt-[18px] transition-shadow duration-700", updating && "shadow-[0_0_0_1px_rgba(182,175,255,0.35),0_0_28px_-6px_rgba(134,129,247,0.7)]")}>
          <UpdatingGlow on={updating} />
          {ok && (frames.length > 1 || replay.at !== null) ? <ReplayBar frames={frames} replay={replay} /> : null}
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-[18px]">
            {!graph ? (
              <div role="status" aria-label="Loading what Aberto knows" className="absolute inset-0 animate-pulse bg-white/[0.04]" />
            ) : !ok ? (
              <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-[#c9c7d9]">{graph.status === "unavailable" ? "The graph is unavailable right now." : "Aberto hasn\u2019t learned anything about this account yet."}</p>
            ) : (
              <div className="absolute inset-0">
                <GraphCanvas nodes={shown.nodes} links={shown.links} reveal={reveal} selectedId={selectedId} onSelect={setSelectedId} label={`Knowledge graph of ${company}: people, teams, topics and conversations, with known links solid and inferred links dashed`} />
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <GraphLegend onDark types={[...new Set(shown.nodes.map((n) => n.type))]} />
            {ok ? <span className="text-xs text-[#c9c7d9]">{updating ? <span className="text-[#b6afff]">Updating… · </span> : null}{reveal ? countsLine(reveal.nodes.size, reveal.links.size) : countsLine(shown.nodes.length, shown.links.length)}</span> : null}
          </div>
        </section>

        {ok && graph ? (
          <div className="flex min-w-0 flex-col lg:w-[23.75rem] lg:shrink-0">
            {selected ? (
              <PersonPanel key={selected.id} node={selected} graph={graph} error={error} onClose={() => setSelectedId(null)} onConfirm={(id) => void confirm(id)} onWrong={(id) => void wrong(id)} />
            ) : (
              <aside aria-label="Pick a node" className="flex flex-col gap-3 rounded-[28px] bg-surface p-[22px]">
                <p className="text-sm leading-5 text-muted">Click a person on the graph to see what Aberto knows about them, and what it only guesses.</p>
                {people.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5">
                    {people.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          ref={(el) => {
                            if (el) personButtons.current.set(p.id, el);
                            else personButtons.current.delete(p.id);
                          }}
                          onClick={() => {
                            openedFrom.current = p.id;
                            setSelectedId(p.id);
                          }}
                          className="rounded-full bg-page px-3 py-1.5 text-[13px] text-brand-deep transition-colors duration-300 hover:bg-tile"
                        >
                          {p.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {graph.inferred.length > 0 ? <InferredAll graph={state} /> : null}
              </aside>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** With nothing selected, the guesses that wait for an answer still show, so the panel is never only an instruction. */
function InferredAll({ graph: state }: { graph: UseGraph }) {
  const { graph, error, confirm, wrong } = state;
  return <InferredList items={graph?.inferred ?? []} heading="Inferred, not confirmed" error={error} onConfirm={(id) => void confirm(id)} onWrong={(id) => void wrong(id)} />;
}
