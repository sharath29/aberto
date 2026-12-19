import { cn } from "@/lib/cn";
import type { MissionStatus } from "@/types";

const IDLE: Record<Exclude<MissionStatus, "working">, { word: string; dot: string; rest: string | null }> = {
  awaiting_seller: { word: "Waiting for you", dot: "bg-signal", rest: "Aberto has stopped until you reply" },
  awaiting_signal: { word: "Idle", dot: "bg-mist", rest: "watching for replies and news" },
  scheduled: { word: "Idle", dot: "bg-mist", rest: "a follow-up is scheduled" },
  paused: { word: "Paused", dot: "bg-mist", rest: null },
  milestone: { word: "Milestone reached", dot: "bg-confirmed", rest: null },
  closed: { word: "Deal closed", dot: "bg-confirmed", rest: null },
};

/**
 * Whether Aberto is working right now, always in view at the top of the chat: the step it is on while it works, and once it
 * stops, what it is waiting for. Without it a finished run and a running one look the same.
 */
export function RunStatus({ status, step, waiting, connected }: { status: MissionStatus; step: string | null; waiting: string | null; connected: boolean }) {
  if (!connected) return <p role="status" className="text-xs leading-5 text-signal">Reconnecting…</p>;
  if (status === "working") {
    return (
      <p role="status" className="flex items-start gap-2 text-xs leading-5">
        <span aria-hidden="true" className="mt-[3px] size-3 shrink-0 animate-spin rounded-full border-2 border-hypothesis/25 border-t-hypothesis" />
        <span className="line-clamp-2 min-w-0">
          <span className="font-medium text-hypothesis">Working</span>
          {step && step !== "Getting started" ? <span className="text-muted"> · {step}</span> : <span className="text-muted"> · getting started</span>}
        </span>
      </p>
    );
  }
  const s = IDLE[status];
  const rest = status === "awaiting_seller" ? waiting ?? s.rest : s.rest;
  return (
    <p role="status" className="flex items-start gap-2 text-xs leading-5">
      <span aria-hidden="true" className={cn("mt-[6px] size-2 shrink-0 rounded-full", s.dot)} />
      <span className="line-clamp-2 min-w-0">
        <span className="font-medium text-fg">{s.word}</span>
        {rest ? <span className="text-muted"> · {rest}</span> : null}
      </span>
    </p>
  );
}

/** The last line of the activity while Aberto works, where new steps appear. */
export function WorkingRow() {
  return (
    <li className="flex items-center gap-3 text-[13px] leading-5 text-muted">
      <span aria-hidden="true" className="size-[18px] shrink-0 animate-spin rounded-full border-2 border-hypothesis/25 border-t-hypothesis" />
      Working…
    </li>
  );
}
