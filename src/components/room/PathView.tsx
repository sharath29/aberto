"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarBlank, ListDashes, Plus, Sparkle } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import type { MissionView } from "@/lib/mission-state";
import { buildPath, collapseHistory, defaultSelectedKey, playToApprove, withTouches } from "@/lib/path-model";
import { useIsXWide } from "@/lib/use-wide";
import type { UseGraph } from "@/lib/use-graph";
import { KnowledgeCard } from "@/components/graph/KnowledgeCard";
import { PillButton } from "@/components/ui/PillButton";
import { Calendar } from "./Calendar";
import { NodePanel } from "./NodePanel";
import { PlayApproval } from "./PlayApproval";
import { isSelectable, Timeline } from "./Timeline";
import type { Resolve, Send } from "./Recommendations";

const LEGEND: { dot: string; label: string }[] = [
  { dot: "bg-tile ring-1 ring-hypothesis/40", label: "Happened" },
  { dot: "bg-brand", label: "Needs you" },
  { dot: "border border-dashed border-fg/60", label: "Scheduled" },
  { dot: "border border-dashed border-signal bg-signal/20", label: "Aberto suggests" },
  { dot: "bg-blocker", label: "Setback" },
];

/**
 * The plan from first research to the close, as a vertical timeline with the selected task beside it. One task is always
 * selected: the seller's pick, else what is waiting on them, else what comes next. On a wide screen the timeline holds the
 * centre of the page, as wide as the chat dock under it, and the selected task sits to its right.
 */
export function PathView({ view, missionId, onResolve, onSend, disabled, focusKey = null, graph, onExpand }: { view: MissionView; missionId: string; onResolve: Resolve; onSend: Send; disabled: boolean; focusKey?: string | null; graph?: UseGraph; onExpand?: () => void }) {
  const wideScreen = useIsXWide();
  const [showAll, setShowAll] = useState(false);
  const all = useMemo(() => buildPath(view), [view]);
  const nodes = useMemo(() => collapseHistory(all, showAll), [all, showAll]);
  // A sequence's touches can be picked too, so they count here though the nodes list holds only the sequence.
  const everyNode = useMemo(() => withTouches(nodes), [nodes]);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // The path is shown as a timeline or as a calendar; both read the same rows, and the selected row is the same in each.
  const [mode, setMode] = useState<"timeline" | "calendar">("timeline");
  // Opened from a link that names a row: select it once it is on the path.
  useEffect(() => { if (focusKey) setSelected(focusKey); }, [focusKey]);
  const picked = selected && everyNode.some((n) => n.key === selected && isSelectable(n)) ? selected : null;
  const shownKey = picked ?? defaultSelectedKey(nodes);
  const node = everyNode.find((n) => n.key === shownKey) ?? null;
  const done = all.filter((n) => n.phase === "past").length;
  const ahead = all.filter((n) => n.phase === "ahead" && !n.skeleton).length;
  const play = playToApprove(view);
  const closed = view.status === "closed";
  const people = Object.values(view.stakeholders).filter((s) => !s.is_missing_role).length;
  const heldByFit = view.fit?.verdict === "weak" && !view.fit.overridden;
  // People are found and nothing is planned: the sequence the seller should be reviewing does not exist yet.
  const noSequence = !closed && view.status !== "working" && ahead === 0 && people > 0 && !heldByFit;
  const [asked, setAsked] = useState(false);
  const [askError, setAskError] = useState(false);
  async function askForSequence() {
    setAskError(false);
    const err = await onSend("Lay out the play: a cadence for each person you will work, every message written out in full with its day, the LinkedIn steps you will do yourself, and a task for me only where you cannot do it.");
    if (err) setAskError(true);
    else setAsked(true);
  }

  // On a narrow screen adding a task fills the screen; Escape closes it.
  const close = () => setAdding(false);
  useEffect(() => {
    if (!adding) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [adding]);

  const header = (
    <>
      {play ? <div className="mb-5"><PlayApproval company={view.mission?.company ?? "this account"} play={play} missionId={missionId} disabled={disabled} /></div> : null}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div>
          <p className="text-sm text-muted">{view.status === "working" && !done && !ahead ? "Aberto is laying out the plan" : `${done} happened · ${ahead} ahead`}</p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {LEGEND.map((l) => <li key={l.label} className="flex items-center gap-1.5"><span className={`inline-block size-2.5 rounded-full ${l.dot}`} />{l.label}</li>)}
          </ul>
        </div>
        <div className="flex items-center gap-2">
        <div role="group" aria-label="How to show the path" className="flex gap-0.5 rounded-full bg-surface p-0.5 ring-1 ring-fg/10">
          {([["timeline", "Timeline", ListDashes], ["calendar", "Calendar", CalendarBlank]] as const).map(([id, label, Icon]) => (
            <button key={id} type="button" onClick={() => setMode(id)} aria-pressed={mode === id} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] transition-colors duration-300", mode === id ? "bg-tile text-hypothesis" : "text-muted hover:text-fg")}><Icon size={14} weight="duotone" />{label}</button>
          ))}
        </div>
        {!closed ? <PillButton variant="quiet" className="px-4 py-2" icon={<Plus size={14} weight="light" />} onClick={() => setAdding(true)}>Add a task</PillButton> : null}
        </div>
      </div>
      {noSequence ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-tile/60 px-4 py-3 ring-1 ring-hypothesis/20">
          <Sparkle size={18} weight="duotone" className="shrink-0 text-hypothesis" />
          <p className="min-w-0 flex-1 text-[13.5px] leading-5">{asked ? "Asked Aberto. The plan will appear once Aberto has laid it out." : "Aberto has not planned anything yet. The play should show each person's sequence and any tasks for you, so you can review it and approve it once."}</p>
          {!asked ? <PillButton className="px-4 py-2" disabled={disabled} onClick={askForSequence}>Ask Aberto to lay it out</PillButton> : null}
          {askError ? <p role="alert" className="basis-full text-xs text-blocker">Aberto is busy right now. Try again in a moment.</p> : null}
        </div>
      ) : null}
    </>
  );

  const panel = (n: typeof node, closable: boolean, showAdd = adding) => (
    <NodePanel node={n} adding={showAdd} view={view} missionId={missionId} onResolve={onResolve} onSend={onSend} onClose={close} onOpen={(k) => { setAdding(false); setSelected(k); }} disabled={disabled} closable={closable} />
  );

  const knows = graph && onExpand ? <KnowledgeCard graph={graph} company={view.mission?.company ?? "this account"} onExpand={onExpand} /> : null;

  // On a desktop the task sits beside the timeline, which is the room's middle column; the chat is the left one. Narrower, it opens under its row.
  return (
    <div className="grid min-h-0 w-full flex-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)]">
      <section aria-label="Play" className="flex min-h-0 min-w-0 flex-col">
        <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-3">
          <div className="mx-auto w-full max-w-[40rem]">
            {header}
            <div className="mt-5">
              {mode === "calendar" ? (
              <>
                <Calendar nodes={all} selectedKey={shownKey} onSelect={(k) => { setAdding(false); setSelected(k); }} />
                {wideScreen ? null : <div className="mt-4">{panel(node, false, false)}</div>}
              </>
            ) : (
              <Timeline nodes={nodes} selectedKey={shownKey} onSelect={(k) => { setAdding(false); setSelected(k); }} onExpandEarlier={() => setShowAll(true)} inline={(n) => (wideScreen ? null : panel(n, false, false))} />
            )}
            </div>
            {wideScreen || !knows ? null : <div className="mt-6">{knows}</div>}
          </div>
        </div>
      </section>
      {wideScreen ? (
        <aside aria-label="Selected task" className="scroll-quiet min-h-0 overflow-y-auto px-2 pb-6 pt-3">
          <div className="w-full space-y-4">{panel(node, false)}{knows}</div>
        </aside>
      ) : adding ? (
        <aside aria-label="Add a task" className="fixed inset-0 z-50 overflow-y-auto bg-page p-4 pt-20">{panel(null, true)}</aside>
      ) : null}
    </div>
  );
}
