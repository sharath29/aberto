"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FactVerdict, GraphResponse } from "@/graph/types";

export interface UseGraph {
  /** Null until the first answer. The inferred list already leaves out a fact the seller has answered or is answering. */
  graph: GraphResponse | null;
  loading: boolean;
  /** Set when the last Confirm or Wrong did not go through; the fact is back in the list. */
  error: string | null;
  confirm: (factId: string) => Promise<void>;
  wrong: (factId: string) => Promise<void>;
  /** True while Aberto is writing new facts into the graph, and for UPDATE_GLOW_MS after the last one lands. The graph glows. */
  updating: boolean;
}

const UNAVAILABLE: GraphResponse = { status: "unavailable", updatedAt: null, newToday: 0, nodes: [], links: [], inferred: [], conversations: [], steps: [], pending: 0 };

/** Wait this long after a graph.updated event before asking again, so a burst of them costs one request. */
const DEBOUNCE_MS = 1000;

/** How long the graph keeps glowing after the last write lands, so a quick update is still seen. */
export const UPDATE_GLOW_MS = 4000;

/**
 * The new answer, keeping each part of the old one that has not changed. A reload that only changes the count of writes under
 * way then hands the canvas the same nodes and links, and the layout does not stir.
 */
export function keepUnchanged(prev: GraphResponse | null, next: GraphResponse): GraphResponse {
  if (!prev) return next;
  const same = <T,>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
  const merged: GraphResponse = {
    ...next,
    nodes: same(prev.nodes, next.nodes) ? prev.nodes : next.nodes,
    links: same(prev.links, next.links) ? prev.links : next.links,
    inferred: same(prev.inferred, next.inferred) ? prev.inferred : next.inferred,
    conversations: same(prev.conversations, next.conversations) ? prev.conversations : next.conversations,
    steps: same(prev.steps, next.steps) ? prev.steps : next.steps,
  };
  return same(prev, merged) ? prev : merged;
}

/** What the glow remembers between answers: the last updatedAt seen (undefined before the first answer) and whether writes were under way. */
export interface GlowMemory {
  stamp: string | null | undefined;
  wasPending: boolean;
}

/**
 * Whether an answer starts the glow's after-time: writes just finished, or the answer brought something new. The first answer
 * never does, since what was already there when the graph loaded is not news. While writes are under way the glow is on anyway.
 */
export function glowAfter(memory: GlowMemory, pending: number, stamp: string | null): { memory: GlowMemory; linger: boolean } {
  const changed = memory.stamp !== undefined && stamp !== memory.stamp;
  const drained = memory.wasPending && pending === 0;
  return { memory: { stamp, wasPending: pending > 0 }, linger: pending === 0 && (changed || drained) };
}

/** Whether the graph should show that it is updating: while writes are under way, and for UPDATE_GLOW_MS after (see glowAfter). */
function useUpdating(data: GraphResponse | null, missionId: string): boolean {
  const pendingWrites = data?.pending ?? 0;
  const stamp = data?.updatedAt ?? null;
  const loaded = data !== null;
  const [lingering, setLingering] = useState(false);
  const memory = useRef<GlowMemory>({ stamp: undefined, wasPending: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    clearTimeout(timer.current);
    memory.current = { stamp: undefined, wasPending: false };
    setLingering(false);
  }, [missionId]);
  useEffect(() => {
    if (!loaded) return;
    const next = glowAfter(memory.current, pendingWrites, stamp);
    memory.current = next.memory;
    if (!next.linger) return;
    setLingering(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLingering(false), UPDATE_GLOW_MS);
  }, [loaded, stamp, pendingWrites]);
  return pendingWrites > 0 || lingering;
}

/**
 * The knowledge graph of one mission. It loads when the room opens and again, after a short pause, whenever the room has seen a
 * graph.updated event (graphVersion went up). While it reloads the last good answer stays on screen. If the server cannot be
 * reached the graph counts as unavailable, but an answer already on screen is kept rather than swapped for an error.
 */
export function useGraph(missionId: string, graphVersion: number): UseGraph {
  const [data, setData] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Facts the seller is answering right now (a count, since the same fact can be answered twice before the first comes back).
  const [pending, setPending] = useState<ReadonlyMap<string, number>>(new Map());
  // Facts answered successfully. Each stays hidden until an answer that is still the latest no longer lists it, so a reload
  // that was overtaken, or one that failed, cannot bring an answered fact back.
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const latest = useRef(0);
  const hasData = useRef(false);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    let next: GraphResponse | null = null;
    try {
      const res = await fetch(`/api/missions/${missionId}/graph`, { cache: "no-store" });
      if (res.ok) next = (await res.json()) as GraphResponse;
    } catch {
      next = null;
    }
    // A newer request has been sent since; its answer is the one to show.
    if (mine !== latest.current) return;
    setLoading(false);
    // The route answers 200 with status "unavailable" when Graphiti is down: like a failed request, that must not replace a good
    // graph already on screen (the canvas, its layout and any open panel would all be thrown away for a brief outage).
    if (!next || (next.status === "unavailable" && hasData.current)) {
      if (!hasData.current) setData(UNAVAILABLE);
      return;
    }
    if (next.status !== "unavailable") hasData.current = true;
    const listed = new Set(next.inferred.map((f) => f.id));
    setSettled((s) => {
      const keep = [...s].filter((id) => listed.has(id));
      return keep.length === s.size ? s : new Set(keep);
    });
    // The same answer again must not hand the canvas new objects, or the layout would stir for nothing.
    const answer = next;
    setData((prev) => keepUnchanged(prev, answer));
  }, [missionId]);

  const first = useRef(true);
  useEffect(() => {
    const wait = first.current ? 0 : DEBOUNCE_MS;
    first.current = false;
    const timer = setTimeout(() => void load(), wait);
    return () => clearTimeout(timer);
  }, [load, graphVersion]);

  // A different mission starts from nothing.
  const seen = useRef(missionId);
  useEffect(() => {
    if (seen.current === missionId) return;
    seen.current = missionId;
    hasData.current = false;
    first.current = true;
    setData(null);
    setLoading(true);
    setError(null);
    setPending(new Map());
    setSettled(new Set());
  }, [missionId]);

  const answer = useCallback(
    async (factId: string, verdict: FactVerdict) => {
      setError(null);
      const count = (delta: number) =>
        setPending((m) => {
          const n = new Map(m);
          const c = (n.get(factId) ?? 0) + delta;
          if (c > 0) n.set(factId, c);
          else n.delete(factId);
          return n;
        });
      count(1);
      let failure: string | null = null;
      try {
        const res = await fetch(`/api/missions/${missionId}/graph/facts/${encodeURIComponent(factId)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ verdict }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          failure = j.error === "graph_unavailable" ? "The graph is unavailable right now. Try again in a moment." : "That did not go through. Try again.";
        }
      } catch {
        failure = "Could not reach the server.";
      }
      // Settled before it stops being pending, so the fact never shows for a moment in between.
      if (!failure) setSettled((s) => new Set(s).add(factId));
      count(-1);
      if (failure) setError(failure);
      else await load();
    },
    [missionId, load],
  );

  const confirm = useCallback((factId: string) => answer(factId, "confirm"), [answer]);
  const wrong = useCallback((factId: string) => answer(factId, "wrong"), [answer]);

  const updating = useUpdating(data, missionId);
  const graph = data && (pending.size > 0 || settled.size > 0) ? { ...data, inferred: data.inferred.filter((f) => !pending.has(f.id) && !settled.has(f.id)) } : data;
  return { graph, loading, error, confirm, wrong, updating };
}
