"use client";

import { useState } from "react";
import { Sparkle } from "@phosphor-icons/react";
import { PillButton } from "@/components/ui/PillButton";
import { fmtDay } from "@/lib/dates";
import type { PlaySummary } from "@/lib/path-model";
import type { Send } from "./Recommendations";
import { TellAberto } from "./TellAberto";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The one approval for an account: Aberto's whole play, reviewed once. It says what the play holds; the play itself is laid out in full
 * beside it, with every message readable. Approving starts it. From then on only what Aberto adds asks again. Where nothing else on screen offers
 * a way to talk to Aberto (the inbox), pass onSend and the card carries it.
 */
export function PlayApproval({ company, play, missionId, disabled, onApproved, onSend }: { company: string; play: PlaySummary; missionId: string; disabled?: boolean; onApproved?: () => void; onSend?: Send }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function approve() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/missions/${missionId}/play/approve`, { method: "POST" });
      if (res.ok) onApproved?.();
      else setErr(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That did not go through.");
    } catch {
      setErr("Could not reach the server.");
    }
    setBusy(false);
  }

  const bits = [
    play.people ? plural(play.people, "person", "people") : null,
    plural(play.sequences, "sequence"),
    plural(play.messages, "message"),
    play.linkedinActions ? `${plural(play.linkedinActions, "LinkedIn step")} Aberto does itself` : null,
    play.tasksForYou ? `${plural(play.tasksForYou, "task")} for you` : "nothing for you to do",
  ].filter(Boolean);

  return (
    <section aria-label="Approve the play" className="rounded-2xl bg-surface p-4 ring-1 ring-brand/30 shadow-card">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-brand"><Sparkle size={13} weight="duotone" />Aberto&rsquo;s play for {company}</p>
      <p className="mt-2 font-serif text-[1.35rem] leading-snug">Review it once, approve it once, and Aberto runs it.</p>
      <p className="mt-1.5 text-[13.5px] leading-5 text-muted">{bits.join(" · ")}.{play.firstDay ? ` It starts ${fmtDay(play.firstDay)}.` : ""} Everything is listed below and every message can be read. Nothing goes out until you approve. After that, only new things Aberto adds ask you again.</p>
      {play.angles.some((a) => a.angle) ? (
        <ul aria-label="The angle for each sequence" className="mt-3 space-y-2.5 border-t border-fg/[0.07] pt-3">
          {play.angles.map((a, i) => (
            <li key={i} className="text-[13.5px] leading-5">
              <span className="font-medium text-fg">{a.person ?? a.title}</span>
              {a.angle ? <span className="text-fg/85"> · {a.angle}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <PillButton disabled={busy || disabled} onClick={approve}>{busy ? "Approving" : "Approve the play"}</PillButton>
        {err ? <p role="alert" className="text-xs text-blocker">{err}</p> : null}
      </div>
      {onSend ? <div className="mt-4 border-t border-fg/[0.07] pt-3"><TellAberto about={{ kind: "play", label: `the play for ${company}` }} onSend={onSend} disabled={disabled} /></div> : null}
    </section>
  );
}
