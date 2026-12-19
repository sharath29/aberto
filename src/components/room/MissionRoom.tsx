"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { MissionView } from "@/lib/mission-state";
import { needsYouCount, waitingOn } from "@/lib/path-model";
import { useMission } from "@/lib/use-mission";
import { useGraph } from "@/lib/use-graph";
import { cn } from "@/lib/cn";
import { useIsWide } from "@/lib/use-wide";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import { type RoomView, useChrome } from "@/components/ui/chrome";
import { ExpandedGraph } from "@/components/graph/ExpandedGraph";
import { AccountBrief } from "./AccountBrief";
import { ChatFooter } from "./ChatFooter";
import { ChatSidebar } from "./ChatSidebar";
import { Constellation } from "./Constellation";
import { FIT_DOT, FIT_WORDS, FitNotice } from "./FitNotice";
import { NodeDetail } from "./NodeDetail";
import { PathView } from "./PathView";
import { TellAberto } from "./TellAberto";
import { ReplanPanel } from "./ReplanPanel";
import { currentStep } from "./WorkNote";

/** History replays quickly on load. This marks the sequence number after which events are genuinely new. */
function useLiveFromSeq(view: MissionView | null, connected: boolean): number | null {
  const [liveFrom, setLiveFrom] = useState<number | null>(null);
  const last = useRef(0);
  last.current = view?.lastSeq ?? 0;
  useEffect(() => {
    if (!connected || liveFrom !== null) return;
    const t = setTimeout(() => setLiveFrom(last.current), 900);
    return () => clearTimeout(t);
  }, [connected, liveFrom]);
  return liveFrom;
}

export function MissionRoom({ id }: { id: string }) {
  const { view, connected, error, send, resolve, wake, wakeNote } = useMission(id);
  const { reduce } = useReducedMotionSafe();
  const { setChrome } = useChrome();
  const graph = useGraph(id, view?.graphVersion ?? 0);
  const liveFrom = useLiveFromSeq(view, connected);
  const wide = useIsWide();
  const [room, setRoomState] = useState<RoomView>("brief");
  const [chatOpen, setChatOpen] = useState(false);
  // The knowledge graph at full size takes the place of the room's content until it is closed.
  const [graphOpen, setGraphOpen] = useState(false);
  const closeGraph = useCallback(() => setGraphOpen(false), []);
  // A link from the home page can open a particular row on the path.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const shownReplan = useRef<number | null>(null);

  // The view lives in the address, so a reload or a shared link opens the same one.
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (v === "play" || v === "path") setRoomState("play");
    else if (v === "orbit") setRoomState("orbit");
    const pick = new URLSearchParams(window.location.search).get("select");
    if (pick) { setRoomState("play"); setFocusKey(pick); }
  }, []);
  const setRoom = useCallback((v: RoomView) => {
    setRoomState(v);
    setGraphOpen(false);
    const url = new URL(window.location.href);
    if (v === "brief") url.searchParams.delete("view");
    else url.searchParams.set("view", v);
    window.history.replaceState(null, "", url);
  }, []);

  // Tell the header where we are, so it can say so and carry the one control that switches views.
  const company = view?.mission?.company ?? null;
  const logo = view?.mission?.logo_url ?? null;
  const status = view?.status ?? "working";
  const needs = view ? needsYouCount(view) : 0;
  useEffect(() => {
    if (!company) return;
    setChrome({ missionId: id, company, logo, status, needsYou: needs, view: room, onView: setRoom, onWake: () => void wake(), wakeNote });
  }, [id, company, logo, status, needs, room, setRoom, wake, wakeNote, setChrome]);
  useEffect(() => () => setChrome(null), [setChrome]);

  // Open the before/after panel when a genuinely new replan arrives, never for history.
  useEffect(() => {
    if (!view?.replan || liveFrom === null) return;
    if (view.replan.at > liveFrom && shownReplan.current !== view.replan.at) {
      shownReplan.current = view.replan.at;
      setCompareOpen(true);
    }
  }, [view?.replan, liveFrom]);

  const stakeholders = useMemo(() => Object.values(view?.stakeholders ?? {}), [view?.stakeholders]);

  if (error) return <p className="pt-10 font-serif text-3xl">{error}</p>;
  if (!view || !view.mission) return <div className="h-96 animate-pulse rounded-[2rem] bg-fg/[0.03]" />;

  const m = view.mission;
  const step = currentStep(view.feed, view.status);
  const sel = selected ? view.stakeholders[selected] : null;
  const moved = view.replan?.stakeholderId ? view.stakeholders[view.replan.stakeholderId] ?? null : null;
  const canCompare = !!(view.replan && view.plans.previous && view.plans.current);
  const triggerIsDemo = !!view.plans.current?.trigger_event_id && view.demoTriggers.includes(view.plans.current.trigger_event_id);
  const enter = { initial: reduce ? false : { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 }, transition: { duration: 0.35, ease: EASE } } as const;

  const chatProps = { feed: view.feed, status: view.status, waiting: waitingOn(view), connected, liveFromSeq: liveFrom, onSend: send };

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:gap-6">
      {wide && !graphOpen ? <ChatSidebar {...chatProps} /> : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" id="room-panel" role="tabpanel" aria-labelledby={`room-tab-${room}`}>
        {graphOpen ? (
          <ExpandedGraph graph={graph} company={m.company} onClose={closeGraph} />
        ) : (
        <AnimatePresence mode="wait" initial={false}>
          {room === "brief" ? (
            <motion.div key="brief" {...enter} className="flex min-h-0 flex-1 flex-col">
              <section aria-label="Account" className="scroll-quiet min-h-0 flex-1 overflow-y-auto pb-4 lg:pr-2">
                <div className="mx-auto w-full max-w-3xl space-y-6 px-1 pt-1">
                  {m.domain || view.fit || !connected ? (
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                      {m.domain ? <span>{m.domain}</span> : null}
                      {view.fit ? (
                        <span className="flex items-center gap-2" title={view.fit.reasons.join(". ")}>
                          <span className={cn("size-2 rounded-full", FIT_DOT[view.fit.verdict] ?? "bg-mist")} />
                          {FIT_WORDS[view.fit.verdict] ?? view.fit.verdict}
                          {view.fit.verdict === "weak" ? (view.fit.overridden ? ", pursuing anyway" : ", outreach held") : null}
                        </span>
                      ) : null}
                      {connected ? null : <span className="text-signal">Reconnecting…</span>}
                    </p>
                  ) : null}
                  {view.fit?.verdict === "weak" && !view.fit.overridden ? <FitNotice missionId={id} reasons={view.fit.reasons} alternative={view.fit.alternative} hasSuggestion={view.suggestions.length > 0} /> : null}
                  <AccountBrief brief={view.brief} company={m.company} step={view.brief ? null : step} />
                </div>
              </section>
              <div className="mx-auto w-full max-w-3xl shrink-0 px-1 pb-1 pt-2"><TellAberto about={{ kind: "brief", label: `the account brief for ${m.company}` }} onSend={send} disabled={!connected} /></div>
            </motion.div>
          ) : room === "orbit" ? (
            <motion.div key="orbit" {...enter} className="flex min-h-0 flex-1 flex-col">
              <section aria-label="Buying group" className="relative h-[30rem] min-w-0 lg:h-auto lg:min-h-0 lg:flex-1">
                <Constellation company={m.company} logo={m.logo_url ?? null} stakeholders={stakeholders} liveFromSeq={liveFrom} replan={view.replan} selectedId={selected} onSelect={(sid) => setSelected((cur) => (cur === sid ? null : sid))} step={step} />
                {sel ? <NodeDetail key={sel.id} s={sel} linkedin={view.linkedin[sel.id]} onClose={() => setSelected(null)} /> : null}
                <AnimatePresence>
                  {compareOpen && canCompare ? (
                    <div className="absolute right-0 top-0 z-20 w-full max-w-sm">
                      <ReplanPanel key="replan" before={view.plans.previous!} after={view.plans.current!} moved={moved} isDemo={triggerIsDemo} onClose={() => setCompareOpen(false)} />
                    </div>
                  ) : null}
                </AnimatePresence>
              </section>
              <div className="mx-auto w-full max-w-3xl shrink-0 px-1 pb-1 pt-3"><TellAberto about={sel ? { kind: "person", label: sel.is_missing_role ? `the missing ${sel.role_hypothesis.replace(/_/g, " ")}` : `${sel.name}, ${sel.title}`, id: sel.id } : { kind: "orbit", label: `the buying group at ${m.company}` }} onSend={send} disabled={!connected} /></div>
            </motion.div>
          ) : (
            <motion.div key="play" {...enter} className="flex min-h-0 flex-1 flex-col">
              <PathView view={view} missionId={id} focusKey={focusKey} onResolve={resolve} onSend={send} disabled={!connected} graph={graph} onExpand={() => setGraphOpen(true)} />
            </motion.div>
          )}
        </AnimatePresence>
        )}
      </div>
      {wide ? null : <ChatFooter feed={view.feed} status={view.status} waiting={chatProps.waiting} connected={connected} liveFromSeq={liveFrom} open={chatOpen} onToggle={() => setChatOpen((o) => !o)} onSend={send} />}
    </div>
  );
}
