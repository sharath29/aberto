"use client";

import { UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowsClockwise, CaretLeft, Compass, FileText, Path } from "@phosphor-icons/react";
import { DemoMenu } from "@/components/room/DemoMenu";
import { cn } from "@/lib/cn";
import { CompanyLogo } from "./CompanyLogo";
import { PENDING_CHANGED } from "@/lib/pending";
import { STATUS_DOT, STATUS_WORDS } from "@/lib/status";
import { ChromeContext, type MissionChrome } from "./chrome";
import { SegmentedControl, type Segment } from "./SegmentedControl";
import { BRAND_NAME } from "@/lib/brand";
import { BrandLockup } from "./BrandLogo";

const PAGES: Segment[] = [
  { id: "/", label: "Start", href: "/" },
  { id: "/needs-you", label: "Needs you", href: "/needs-you" },
  { id: "/playbook", label: "Playbook", href: "/playbook" },
];

/**
 * Page frame with one header. On the start screens it carries the Aberto mark and the control that switches pages.
 * Inside a mission it flips: a back button and the account on the left, the control that switches views in the middle,
 * and the actions for this mission on the right. The room is as tall as the screen; only its panes scroll.
 */
export function Shell({ children, wide = false, room = false }: { children: React.ReactNode; wide?: boolean; room?: boolean }) {
  const path = usePathname();
  const [chrome, setChrome] = useState<MissionChrome | null>(null);
  const ctx = useMemo(() => ({ chrome, setChrome }), [chrome]);
  const active = path.startsWith("/missions") ? "/" : path;

  // How much is waiting on the seller across every account, for the Needs you tab. Only the start screens show it.
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (room) return;
    let live = true;
    const load = async () => {
      try {
        const res = await fetch("/api/pending", { cache: "no-store" });
        if (res.ok && live) setWaiting((await res.json()).total ?? 0);
      } catch { /* the next refresh will try again */ }
    };
    void load();
    const t = setInterval(load, 15_000);
    window.addEventListener(PENDING_CHANGED, load);
    return () => { live = false; clearInterval(t); window.removeEventListener(PENDING_CHANGED, load); };
  }, [room, path]);
  const pages = PAGES.map((p) => (p.id === "/needs-you" ? { ...p, badge: waiting } : p));

  const views: Segment[] = [
    { id: "brief", label: "Brief", icon: <FileText size={16} weight="duotone" /> },
    { id: "orbit", label: "Orbit", icon: <Compass size={16} weight="duotone" /> },
    { id: "play", label: "Play", icon: <Path size={16} weight="duotone" />, badge: chrome?.needsYou },
  ];

  return (
    <ChromeContext.Provider value={ctx}>
      <div className="relative z-10 min-h-dvh">
        <header className="fixed inset-x-0 top-0 z-40 border-b border-fg/[0.06] bg-page">
          <div className="mx-auto grid h-16 max-w-[1600px] grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {room ? (
                <>
                  <Link href="/" aria-label="Back to all missions" className="grid size-9 shrink-0 place-items-center rounded-full bg-surface text-fg ring-1 ring-fg/10 shadow-card transition-transform duration-300 ease-loki hover:-translate-x-0.5">
                    <CaretLeft size={16} weight="bold" />
                  </Link>
                  {chrome ? (
                    <div className="flex min-w-0 items-center gap-3 max-md:hidden">
                      <CompanyLogo company={chrome.company} src={chrome.logo} className="size-9 text-lg" />
                      <div className="min-w-0">
                        <p className="truncate font-serif text-xl leading-none">{chrome.company}</p>
                        <p role="status" className="mt-1 flex items-center gap-1.5 text-xs text-muted"><span className={cn("size-1.5 rounded-full", STATUS_DOT[chrome.status], chrome.status === "working" && "animate-pulse")} />{STATUS_WORDS[chrome.status]}</p>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <Link href="/" className="flex items-center text-fg" aria-label={`${BRAND_NAME}, home`}><BrandLockup /></Link>
              )}
            </div>

            {room ? (
              <SegmentedControl idPrefix="room-tab" label="Mission view" segments={views} value={chrome?.view ?? "brief"} onChange={(id) => chrome?.onView(id as MissionChrome["view"])} />
            ) : (
              <SegmentedControl idPrefix="page-nav" label="Pages" segments={pages} value={active} />
            )}

            <div className="flex items-center justify-end gap-2">
              {room && chrome ? (
                <>
                  <DemoMenu missionId={chrome.missionId} />
                  <button type="button" onClick={chrome.onWake} disabled={chrome.status === "working" || chrome.status === "closed"} title="Ask Aberto to check for anything new" className="flex items-center gap-2 rounded-full bg-surface px-3.5 py-2 text-sm ring-1 ring-fg/10 shadow-card transition-opacity duration-300 hover:bg-fg/[0.03] disabled:opacity-40">
                    <ArrowsClockwise size={15} weight="light" /><span className="max-md:hidden">Wake now</span>
                  </button>
                  <span role="status" aria-live="polite" className="sr-only">{chrome.wakeNote}</span>
                  {chrome.wakeNote ? <span aria-hidden="true" className="absolute right-6 top-[3.6rem] max-w-[16rem] rounded-xl bg-fg px-3 py-1.5 text-xs text-white shadow-card">{chrome.wakeNote}</span> : null}
                </>
              ) : null}
              {/* Needs you spans every account, so its demo tools ask which one first. */}
              {!room && path === "/needs-you" ? <DemoMenu /> : null}
              {process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? <UserButton /> : null}
            </div>
          </div>
        </header>
        <main className={cn("mx-auto flex w-full flex-col px-4 sm:px-6", wide ? "max-w-[1600px]" : "max-w-3xl", room ? "pb-4 pt-20 lg:h-dvh lg:overflow-hidden" : "pb-16 pt-28")}>{children}</main>
      </div>
    </ChromeContext.Provider>
  );
}
