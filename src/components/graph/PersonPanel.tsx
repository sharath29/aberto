"use client";

import { X } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import type { GraphResponse, GraphNode } from "@/graph/types";
import { cn } from "@/lib/cn";
import { initials } from "@/lib/roles";
import { conversationHeading, isInferredNode, nodePanelData, nodeStyle, personSubtitle } from "./graph-style";
import { InferredList } from "./InferredList";

const TYPE_WORDS: Record<GraphNode["type"], string> = { person: "Person", team: "Team", topic: "Topic", company: "Company", conversation: "Conversation", you: "You" };

/**
 * The side panel of the expanded view. For a person: their known facts, newest first (a replaced fact stays, crossed out),
 * their guesses with Confirm / Wrong, and the conversations that mention them. Any other node gets the same, built from the
 * facts that touch it.
 */
export function PersonPanel({ node, graph, error, onClose, onConfirm, onWrong }: { node: GraphNode; graph: GraphResponse; error: string | null; onClose: () => void; onConfirm: (id: string) => void; onWrong: (id: string) => void }) {
  const { known, inferred, conversations } = nodePanelData(node.id, graph);
  const person = node.type === "person";
  const sub = person ? personSubtitle(node) : [TYPE_WORDS[node.type], node.subtitle].filter(Boolean).join(" · ");
  const empty = known.length === 0 && inferred.length === 0 && conversations.length === 0;
  // The avatar wears the node's own colour, so the panel matches the circle that was clicked.
  const avatar = nodeStyle(node, isInferredNode(node, graph.links));
  // Opening the panel moves focus to its name, so a keyboard or screen-reader user lands on what just opened. The panel is keyed
  // by node, so picking another node does the same.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  return (
    <aside aria-label={node.label} className="flex min-w-0 flex-col gap-3.5 overflow-y-auto rounded-[28px] bg-surface p-[22px] scroll-quiet">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" style={{ background: avatar.fill, color: avatar.text }} className={cn("grid size-12 shrink-0 place-items-center rounded-full text-base font-semibold", node.type === "conversation" && "border-[1.5px] border-dashed border-[#c9c7d9]", node.champion && "shadow-[0_0_0_3px_#fff,0_0_0_5px_#8681f7]", node.possibleBlocker && "border-2 border-dashed border-[#f2877c]")}>{initials(node.label) || "?"}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 ref={headingRef} tabIndex={-1} className="font-serif text-[26px] font-normal leading-7 outline-none">{node.label}</h2>
          {sub ? <p className="text-[13px] text-muted">{sub}</p> : null}
        </div>
        <button type="button" onClick={onClose} aria-label="Close this panel" className="grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/[0.06] hover:text-fg"><X size={14} weight="bold" /></button>
      </div>

      {node.summary && empty ? <p className="text-sm leading-5 text-muted">{node.summary}</p> : null}

      {known.length > 0 ? (
        <section aria-label="Known facts">
          <h3 className="pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Known, newest first</h3>
          <ul>
            {known.map((f) => (
              <li key={f.id} className="flex flex-col gap-0.5 border-t border-fg/[0.06] py-2.5">
                <span className="text-sm leading-5">
                  {f.isNew ? <span className="mr-1.5 inline-block rounded-full bg-brand px-[7px] align-[1px] text-[10px] font-semibold leading-[18px] text-white">New</span> : null}
                  {f.replaced ? <s className="text-muted">{f.fact}</s> : f.fact}
                </span>
                <span className="text-xs text-muted">{f.meta}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <InferredList items={inferred} heading="Inferred, not confirmed" error={error} onConfirm={onConfirm} onWrong={onWrong} />

      {conversations.length > 0 ? (
        <section aria-label="Conversations" className="flex flex-col gap-2">
          <h3 className="pt-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Conversations</h3>
          {conversations.map((c) => (
            <div key={c.id} className="flex flex-col gap-1 rounded-2xl bg-page px-3.5 py-3">
              <span className="text-xs text-brand-deep">{conversationHeading(c)}</span>
              {c.excerpt ? <span className="text-[13px] leading-[19px]">&ldquo;{c.excerpt}&rdquo;</span> : null}
            </div>
          ))}
        </section>
      ) : null}

      {empty && !node.summary ? <p className="text-sm text-muted">Nothing is recorded about this yet.</p> : null}
    </aside>
  );
}
