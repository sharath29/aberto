"use client";

import { useId, useState } from "react";
import { PaperPlaneTilt } from "@phosphor-icons/react";
import type { MessageContext } from "@/lib/message-context";
import type { Send } from "./Recommendations";

const ERRORS: Record<string, string> = { mission_busy: "Aberto is working right now. Try again in a moment." };

/**
 * The way out of anything on screen: say something else and Aberto reconsiders. It lands in Aberto's chat as the seller's own message,
 * tagged with where they were, so Aberto knows what "this" is. Always at the bottom of whatever is open.
 */
export function TellAberto({ about, onSend, disabled = false }: { about: MessageContext; onSend: Send; disabled?: boolean }) {
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy || disabled) return;
    setBusy(true);
    setError(null);
    const err = await onSend(t, about);
    setBusy(false);
    if (err) {
      setError(ERRORS[err] ?? "That did not go through. Try again.");
    } else {
      setText("");
      setSent(true);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-1.5">
      <label htmlFor={id} className="sr-only">Tell Aberto to do something else about {about.label}</label>
      <div className="flex items-center gap-2 rounded-full bg-surface py-1 pl-4 pr-1 ring-1 ring-fg/10 transition-shadow duration-300 focus-within:ring-hypothesis/60">
        <input id={id} value={text} disabled={disabled} onChange={(e) => { setText(e.target.value); setSent(false); }} placeholder="Tell Aberto to do something else…" className="min-w-0 flex-1 bg-transparent py-1.5 text-[13.5px] outline-none placeholder:text-muted/60 focus-visible:outline-none disabled:opacity-50" />
        <button type="submit" disabled={!text.trim() || busy || disabled} aria-label="Send to Aberto" className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-white transition-[transform,opacity] duration-300 ease-loki active:scale-95 disabled:opacity-30">
          <PaperPlaneTilt size={15} weight="light" />
        </button>
      </div>
      {error ? <p role="alert" className="px-3 text-xs text-blocker">{error}</p> : sent ? <p role="status" className="px-3 text-xs text-hypothesis">Sent. Aberto has it in the chat.</p> : <p className="truncate px-3 text-[11.5px] text-muted/80">About {about.label}</p>}
    </form>
  );
}
