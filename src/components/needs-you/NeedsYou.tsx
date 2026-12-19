"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowSquareOut, Bookmark, Buildings, ChatCircleText, HandPointing, PaperPlaneTilt, Sparkle } from "@phosphor-icons/react";
import type { MessageContext } from "@/lib/message-context";
import { NodePanel } from "@/components/room/NodePanel";
import { PlayApproval } from "@/components/room/PlayApproval";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { Reveal } from "@/components/ui/Reveal";
import { cn } from "@/lib/cn";
import { PENDING_CHANGED, type PendingItem } from "@/lib/pending";
import { buildPath, playToApprove, withTouches } from "@/lib/path-model";
import { useMission } from "@/lib/use-mission";

interface Group { mission: { id: string; company: string; logo_url: string | null; status: string }; items: PendingItem[] }
interface Pending { total: number; groups: Group[] }
interface Selection { missionId: string; key: string }

const ICONS: Record<PendingItem["kind"], typeof Sparkle> = { play: Sparkle, approval: PaperPlaneTilt, sequence: PaperPlaneTilt, task: HandPointing, question: ChatCircleText, proposal: Sparkle, suggestion: Buildings, scope: Bookmark };
const pathHref = (missionId: string, key?: string) => `/missions/${missionId}?view=play${key ? `&select=${encodeURIComponent(key)}` : ""}`;

/**
 * What is open on one account, with the card for the picked item right here: approve, reject, edit, mark done, all without leaving.
 * Anything that talks to Aberto (a message, an answer, "ask why") is sent and then takes the seller to the mission, where Aberto is working.
 */
function Detail({ missionId, itemKey, onOpenKey, onChanged }: { missionId: string; itemKey: string; onOpenKey: (key: string) => void; onChanged: () => void }) {
  const router = useRouter();
  const { view, connected, error, send, resolve } = useMission(missionId);
  // Whatever changes in this mission (an approval, an edit, a task done) changes what is waiting: refresh the list as it happens.
  const seq = view?.lastSeq ?? 0;
  const seen = useRef(seq);
  useEffect(() => {
    if (seq === seen.current) return;
    seen.current = seq;
    onChanged();
  }, [seq, onChanged]);
  const node = useMemo(() => (view ? withTouches(buildPath(view)).find((n) => n.key === itemKey) ?? null : null), [view, itemKey]);

  // Talking to Aberto wakes it up: do it, then go where its work shows.
  const sendAndGo = useCallback(async (text: string, about?: MessageContext) => {
    const err = await send(text, about);
    if (!err) router.push(pathHref(missionId, itemKey));
    return err;
  }, [send, router, missionId, itemKey]);
  const resolveHere = useCallback(async (id: string, value: unknown) => {
    const err = await resolve(id, value);
    onChanged();
    return err;
  }, [resolve, onChanged]);

  if (error) return <p className="text-sm text-muted">{error}</p>;
  if (!view) return <div className="h-64 animate-pulse rounded-[2rem] bg-fg/[0.04]" aria-busy="true" />;
  // The one approval for the account: the whole play, with a way to read all of it first.
  if (itemKey === "play") {
    const play = playToApprove(view);
    if (!play) return <p className="text-sm text-muted">That play is approved. Pick another, or <Link href={pathHref(missionId)} className="text-hypothesis underline underline-offset-2">open the mission</Link>.</p>;
    return (
      <div className="space-y-3">
        <PlayApproval company={view.mission?.company ?? "this account"} play={play} missionId={missionId} disabled={!connected} onApproved={onChanged} onSend={sendAndGo} />
        <Link href={pathHref(missionId)} className="inline-flex items-center gap-1 px-1 text-[13px] text-hypothesis underline decoration-hypothesis/30 underline-offset-2">Read the whole play first<ArrowSquareOut size={13} weight="light" /></Link>
      </div>
    );
  }
  if (!node) return <p className="text-sm text-muted">That is no longer waiting on you. Pick another, or <Link href={pathHref(missionId)} className="text-hypothesis underline underline-offset-2">open the mission</Link>.</p>;
  return <NodePanel node={node} adding={false} view={view} missionId={missionId} onResolve={resolveHere} onSend={sendAndGo} onClose={() => {}} onOpen={onOpenKey} disabled={!connected} closable={false} />;
}

/** Everything waiting on the seller across every account, grouped by account, with the picked item open beside it. */
export function NeedsYou() {
  const [data, setData] = useState<Pending | null>(null);
  // An accordion: one item open at a time. Until the seller picks, the first is open; picking the open one closes it.
  const [sel, setSel] = useState<Selection | "closed" | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/pending", { cache: "no-store" });
      if (res.ok) setData(await res.json());
    } catch { /* the next refresh will try again */ }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(load, 10_000);
    // The demo tools say when a run they started has finished, so what it left for the seller shows at once.
    window.addEventListener(PENDING_CHANGED, load);
    return () => { clearInterval(t); window.removeEventListener(PENDING_CHANGED, load); };
  }, [load]);

  // The picked item while it is still waiting, else the first one, unless the seller closed it.
  const all = useMemo(() => (data?.groups ?? []).flatMap((g) => g.items.map((i) => ({ missionId: g.mission.id, key: i.key }))), [data]);
  const current = sel === "closed" ? null : sel && all.some((a) => a.missionId === sel.missionId && a.key === sel.key) ? sel : all[0] ?? null;

  if (!data) return <div className="h-64 animate-pulse rounded-[2rem] bg-fg/[0.04]" aria-busy="true" />;
  if (!data.groups.length) {
    return (
      <Reveal className="max-w-xl pt-6">
        <h1 className="font-serif text-5xl leading-[1.05]">All clear.</h1>
        <p className="mt-4 text-lg text-muted">Nothing is waiting on you. Approvals, tasks and questions from every account land here.</p>
      </Reveal>
    );
  }

  const list = (
    <div className="space-y-6">
      {data.groups.map(({ mission, items }) => (
        <div key={mission.id}>
          <div className="flex items-center justify-between gap-3">
            <Link href={pathHref(mission.id)} title="Open the mission" className="group flex min-w-0 items-center gap-3 transition-colors duration-300 hover:text-hypothesis">
              <CompanyLogo company={mission.company} src={mission.logo_url} className="size-7 text-sm" />
              <span className="truncate font-serif text-2xl">{mission.company}</span>
              <ArrowSquareOut size={15} weight="light" className="shrink-0 text-muted opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
            </Link>
            <span className="shrink-0 text-sm text-muted">{items.length} waiting</span>
          </div>
          <ul className="mt-3 space-y-3">
            {items.map((it) => {
              const Icon = ICONS[it.kind] ?? Sparkle;
              const active = current?.missionId === mission.id && current.key === it.key;
              return (
                <li key={it.key} className="overflow-hidden rounded-2xl bg-surface ring-1 ring-fg/[0.06]">
                  <button type="button" onClick={() => setSel(active ? "closed" : { missionId: mission.id, key: it.key })} aria-expanded={active} className={cn("flex w-full items-start gap-3 px-4 py-3 text-left transition-colors duration-300", active ? "bg-tile" : "hover:bg-fg/[0.03]")}>
                    <span aria-hidden="true" className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-brand/10 text-brand"><Icon size={15} weight="duotone" /></span>
                    <span className="min-w-0">
                      <span className="block text-[14.5px] font-medium leading-snug text-fg">{it.title}</span>
                      {it.person || it.detail ? <span className="mt-0.5 block line-clamp-1 text-[12.5px] text-muted">{[it.person, it.detail].filter(Boolean).join(" · ")}</span> : null}
                    </span>
                  </button>
                  {active ? (
                    <div className="space-y-3 px-3 pb-4 pt-1">
                      <Link href={pathHref(mission.id, it.key)} className="flex w-fit items-center gap-1 px-1 text-[13px] text-hypothesis underline decoration-hypothesis/30 underline-offset-2">Open in the mission<ArrowSquareOut size={13} weight="light" /></Link>
                      <Detail key={mission.id} missionId={mission.id} itemKey={it.key} onOpenKey={(key) => setSel({ missionId: mission.id, key })} onChanged={load} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );

  return (
    <section aria-label="Waiting on you" className="pt-2">
      <h1 className="mb-6 font-serif text-5xl leading-none">Needs you</h1>
      {list}
    </section>
  );
}
