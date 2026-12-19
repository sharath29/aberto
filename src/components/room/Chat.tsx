"use client";

import { useState } from "react";
import { PaperPlaneTilt } from "@phosphor-icons/react";
import { Bezel } from "@/components/ui/Bezel";
import type { MissionStatus } from "@/types";

const SUGGESTIONS = ["Don't approach executives yet", "Use a more technical angle"];
const ERRORS: Record<string, string> = { mission_busy: "Aberto is working right now. Try again in a moment." };

export function Chat({ status, disabled, onSend, compact = false, leading }: { status: MissionStatus; disabled: boolean; onSend: (text: string) => Promise<string | null>; compact?: boolean; leading?: React.ReactNode }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const working = status === "working";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || working || disabled) return;
    setError(null);
    const err = await onSend(t);
    if (err) setError(ERRORS[err] ?? "Your message did not go through. Try again.");
    else setText("");
  }

  return (
    <div className={compact ? undefined : "pt-3"}>
      {!working && !compact ? (
        <ul className="mb-2.5 flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <li key={s}><button type="button" onClick={() => setText(s)} className="rounded-full bg-fg/[0.04] px-3 py-1 text-xs text-muted ring-1 ring-fg/10 transition-colors duration-300 hover:text-fg">{s}</button></li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={submit}>
        <Bezel className="rounded-[1.75rem]" innerClassName="rounded-[1.4rem]">
          <div className={leading ? "flex items-end gap-1 p-2 pl-2" : "flex items-end gap-2 p-2 pl-4"}>
            {leading}
            <label htmlFor="chat" className="sr-only">Message Aberto</label>
            <textarea
              id="chat"
              rows={1}
              value={text}
              disabled={working || disabled}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) submit(e); }}
              placeholder={working ? "Aberto is working. You can write when it pauses." : "Ask Aberto, or tell it what to change"}
              className="max-h-32 min-h-9 flex-1 resize-none self-center bg-transparent py-1.5 text-[14px] leading-6 text-fg outline-none focus-visible:outline-none placeholder:text-muted/50 disabled:opacity-50"
            />
            <button type="submit" disabled={!text.trim() || working || disabled} aria-label="Send" className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-white transition-[transform,opacity] duration-300 ease-loki active:scale-95 disabled:opacity-30">
              <PaperPlaneTilt size={16} weight="light" />
            </button>
          </div>
        </Bezel>
      </form>
      {error ? <p role="alert" className="mt-2 text-xs text-blocker">{error}</p> : null}
    </div>
  );
}
