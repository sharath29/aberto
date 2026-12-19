"use client";

import Link from "next/link";
import { useState } from "react";
import { Trash } from "@phosphor-icons/react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { PillButton } from "@/components/ui/PillButton";
import { BRAND_NAME } from "@/lib/brand";
import { PENDING_CHANGED } from "@/lib/pending";
import { STATUS_WORDS, timeAgo } from "@/lib/status";
import type { Mission } from "@/types";

export function EarlierMissions({ missions, onRemoved }: { missions: Mission[]; onRemoved: (id: string) => void }) {
  return (
    <section>
      <h2 className="text-sm text-muted">Earlier missions</h2>
      <ul className="mt-3 divide-y divide-fg/[0.07]">
        {missions.map((m) => (
          <MissionRow key={m.id} mission={m} onRemoved={() => onRemoved(m.id)} />
        ))}
      </ul>
    </section>
  );
}

function MissionRow({ mission: m, onRemoved }: { mission: Mission; onRemoved: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/missions/${m.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      window.dispatchEvent(new Event(PENDING_CHANGED));
      onRemoved();
      return;
    }
    const j = res ? await res.json().catch(() => ({})) : {};
    setError(j.error === "running" ? `${BRAND_NAME} is working on this account right now. Try again once it pauses.` : "That did not work. Try again.");
    setBusy(false);
  }

  if (confirming) {
    return (
      <li className="py-4">
        <span className="flex min-w-0 items-center gap-3">
          <CompanyLogo company={m.company} src={m.logo_url} />
          <span className="text-sm">
            Remove <span className="font-medium">{m.company}</span>? Its people, play, tasks and history go too. This cannot be undone.
          </span>
        </span>
        <span className="mt-3 flex items-center gap-2 pl-11">
          <PillButton variant="quiet" className="px-4 py-1.5" disabled={busy} autoFocus onClick={() => { setConfirming(false); setError(null); }}>
            Keep it
          </PillButton>
          <PillButton variant="danger" className="px-4 py-1.5" disabled={busy} onClick={remove}>
            {busy ? "Removing…" : "Remove"}
          </PillButton>
        </span>
        {error ? <p role="alert" className="mt-2 pl-11 text-sm text-blocker">{error}</p> : null}
      </li>
    );
  }

  return (
    <li className="group/row flex items-center gap-2">
      <Link href={`/missions/${m.id}`} className="flex min-w-0 flex-1 items-baseline justify-between gap-4 py-4 transition-colors duration-300 hover:text-hypothesis">
        <span className="flex items-center gap-3"><CompanyLogo company={m.company} src={m.logo_url} /><span className="font-serif text-2xl">{m.company}</span></span>
        <span className="text-sm text-muted">{STATUS_WORDS[m.status]}, started {timeAgo(m.created_at)}</span>
      </Link>
      <button
        type="button"
        aria-label={`Remove ${m.company}`}
        title="Remove mission"
        onClick={() => setConfirming(true)}
        className="grid size-8 shrink-0 place-items-center rounded-full text-mist transition-[opacity,color,background-color] duration-300 hover:bg-blocker/10 hover:text-blocker focus-visible:opacity-100 group-hover/row:opacity-100 [@media(hover:hover)]:opacity-0"
      >
        <Trash size={16} weight="light" />
      </button>
    </li>
  );
}
