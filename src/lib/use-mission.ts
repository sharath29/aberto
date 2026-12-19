"use client";

import { useCallback, useEffect, useState } from "react";
import { applyEvent, initialView, type MissionView } from "./mission-state";
import type { MessageContext } from "./message-context";
import type { LokiEvent } from "@/types";

export interface UseMission {
  view: MissionView | null;
  connected: boolean;
  error: string | null;
  send: (text: string, context?: MessageContext) => Promise<string | null>;
  resolve: (interruptId: string, value: unknown) => Promise<string | null>;
  wake: () => Promise<string | null>;
  /** What the last Wake now did, in plain words. Clears itself. */
  wakeNote: string | null;
}

async function post(url: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.ok) return null;
    const j = await res.json().catch(() => ({}));
    return (j as { error?: string }).error ?? `Request failed (${res.status})`;
  } catch {
    return "Could not reach the server.";
  }
}

export function useMission(missionId: string): UseMission {
  const [view, setView] = useState<MissionView | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let es: EventSource | null = null;
    let stall: ReturnType<typeof setTimeout> | undefined;
    let poller: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/missions/${missionId}`);
        if (!res.ok) {
          if (!cancelled) setError(res.status === 404 ? "This mission does not exist." : "Could not load this mission.");
          return;
        }
        const snap = await res.json();
        if (cancelled) return;
        let current = initialView(snap);
        setView(current);
        let last = 0;
        let gotEvent = false;
        const take = (e: LokiEvent) => {
          if (e.seq <= last) return;
          last = e.seq;
          current = applyEvent(current, e);
          setView(current);
        };
        es = new EventSource(`/api/missions/${missionId}/events?after=0`);
        es.onopen = () => setConnected(true);
        es.onerror = () => setConnected(false);
        es.addEventListener("loki", (m) => {
          gotEvent = true;
          take(JSON.parse((m as MessageEvent).data) as LokiEvent);
        });
        // Every mission has events, so a stream that stays silent is being held back by something between here and the server. Ask for what is new instead.
        stall = setTimeout(() => {
          if (gotEvent || cancelled) return;
          es?.close();
          const poll = async () => {
            try {
              const r = await fetch(`/api/missions/${missionId}/events?after=${last}&once=1`, { cache: "no-store" });
              if (!r.ok) throw new Error();
              for (const e of ((await r.json()) as { events: LokiEvent[] }).events) take(e);
              if (!cancelled) setConnected(true);
            } catch {
              if (!cancelled) setConnected(false);
            }
          };
          void poll();
          poller = setInterval(poll, 2000);
        }, 5000);
      } catch {
        if (!cancelled) setError("Could not load this mission.");
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(stall);
      clearInterval(poller);
      es?.close();
    };
  }, [missionId]);

  const send = useCallback((text: string, context?: MessageContext) => post(`/api/missions/${missionId}/messages`, { text, context }), [missionId]);
  const resolve = useCallback((interruptId: string, value: unknown) => post(`/api/missions/${missionId}/resolve`, { resolutions: { [interruptId]: value } }), [missionId]);
  const [wakeNote, setWakeNote] = useState<string | null>(null);
  const wake = useCallback(async () => {
    try {
      const res = await fetch(`/api/missions/${missionId}/wake`, { method: "POST" });
      if (!res.ok) {
        setWakeNote("Could not wake Aberto.");
        return "Could not wake Aberto.";
      }
      const outcome = ((await res.json().catch(() => [])) as { outcome?: string }[])[0]?.outcome;
      setWakeNote(outcome === "resumed" ? "Aberto is picking this up." : outcome === "skipped_running" ? "Aberto is already working." : "Checked. Nothing new.");
    } catch {
      setWakeNote("Could not reach the server.");
      return "Could not reach the server.";
    }
    setTimeout(() => setWakeNote(null), 4000);
    return null;
  }, [missionId]);

  return { view, connected, error, send, resolve, wake, wakeNote };
}
