"use client";

import { useState } from "react";
import { Bezel } from "@/components/ui/Bezel";
import { PillButton } from "@/components/ui/PillButton";

export const FIT_WORDS: Record<string, string> = { strong: "Strong fit", partial: "Partial fit", weak: "Weak fit", unclear: "Fit unclear" };
export const FIT_DOT: Record<string, string> = { strong: "bg-confirmed", partial: "bg-hypothesis", weak: "bg-signal", unclear: "bg-mist" };

/** Shown when Loki judges the account a weak fit: its reasons, what it would do instead, and a way to overrule it. */
export function FitNotice({ missionId, reasons, alternative, hasSuggestion }: { missionId: string; reasons: string[]; alternative: string | null; hasSuggestion: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pursue() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/missions/${missionId}/fit`, { method: "POST" }).catch(() => null);
    if (!res || !res.ok) {
      setError(res?.status === 409 ? "Aberto is working. Try again in a moment." : "That did not go through. Try again.");
      setBusy(false);
    }
  }

  return (
    <Bezel className="mb-5">
      <div className="space-y-3 p-5">
        <h3 className="font-serif text-xl leading-tight">Aberto recommends holding off</h3>
        <ul className="space-y-1.5 text-[13.5px] leading-5 text-fg/90">
          {reasons.slice(0, 2).map((reason) => <li key={reason} className="line-clamp-3">{reason}</li>)}
        </ul>
        {alternative && !hasSuggestion ? <p className="text-[13.5px] leading-5 text-muted">What Aberto would do instead: <span className="text-fg">{alternative}</span></p> : null}
        <p className="text-xs leading-5 text-muted">Outreach and email lookups are held until you decide.</p>
        <PillButton variant="quiet" className="px-4 py-1.5" disabled={busy} onClick={pursue}>{busy ? "Starting" : "Pursue anyway"}</PillButton>
        {error ? <p role="alert" className="text-xs text-blocker">{error}</p> : null}
      </div>
    </Bezel>
  );
}
