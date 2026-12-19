"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "@phosphor-icons/react";
import { Bezel } from "@/components/ui/Bezel";
import { PillButton } from "@/components/ui/PillButton";
import { cn } from "@/lib/cn";
import { fmtWhen } from "@/lib/dates";
import type { MessageContext } from "@/lib/message-context";
import { splitTaskTitle } from "@/lib/path-model";
import type { HumanTask, PathStep } from "@/types";

export type Resolve = (interruptId: string, value: unknown) => Promise<string | null>;
export type Send = (text: string, about?: MessageContext) => Promise<string | null>;
export interface Pending { interruptId: string; payload: any }

const SEND_ERRORS: Record<string, string> = { mission_busy: "Aberto is working right now. Try again in a moment." };

/** Every card is Aberto recommending something, with a way to say yes or no. The way to say something else sits under it (see TellAberto). */
function Shell({ kicker, tone = "brand", children }: { kicker?: string; tone?: "brand" | "signal"; children: React.ReactNode }) {
  return (
    <Bezel>
      <div className="space-y-3 p-5">
        <p className={cn("text-[11px] font-medium uppercase tracking-[0.14em]", tone === "signal" ? "text-signal" : "text-brand")}>Aberto recommends{kicker ? <span className="text-muted"> · {kicker}</span> : null}</p>
        {children}
      </div>
    </Bezel>
  );
}

export function ApprovalCard({ p, onResolve }: { p: Pending; onResolve: Resolve }) {
  const d = p.payload.draft ?? {};
  const [subject, setSubject] = useState<string>(d.subject ?? "");
  const [body, setBody] = useState<string>(d.body ?? "");
  const isLinkedIn = d.channel === "linkedin";
  const touch: string | undefined = d.linkedin?.touch;
  const hasFollowup = touch === "connect_followup";
  const [followup, setFollowup] = useState<string>(d.linkedin?.followup ?? "");
  const noteTooLong = isLinkedIn && touch !== "message" && body.length > 300;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function go(decision: "approve" | "reject" | "defer") {
    setBusy(decision);
    setErr(null);
    const changed = subject !== d.subject || body !== d.body || followup !== (d.linkedin?.followup ?? "");
    const edits = decision === "approve" && changed ? (isLinkedIn ? { body, followup: followup.trim() || undefined } : { subject, body }) : undefined;
    const e = await onResolve(p.interruptId, { decision, edits });
    if (e) { setErr("That did not go through. Try again."); setBusy(null); }
  }

  return (
    <Shell kicker="needs your call">
      <div>
        <h3 className="font-serif text-xl leading-tight">{p.payload.summary}</h3>
        <p className="mt-1 text-[13px] text-signal">{p.payload.reason}</p>
      </div>
      {isLinkedIn ? null : (
        <p className="text-[13px] text-muted">To <span className="text-fg">{d.recipient_name}</span>{d.recipient_email ? <>, <span className="select-all text-fg">{d.recipient_email}</span></> : <> (no email looked up yet)</>}</p>
      )}
      <div className="space-y-2">
        {isLinkedIn ? null : (
          <>
            <label className="block text-xs text-muted" htmlFor={`s-${p.interruptId}`}>Subject</label>
            <input id={`s-${p.interruptId}`} value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full rounded-xl bg-page px-3 py-2 text-[13.5px] outline-none ring-1 ring-fg/10 focus-visible:outline-none focus-visible:ring-hypothesis/60" />
          </>
        )}
        <label className="flex items-baseline justify-between text-xs text-muted" htmlFor={`b-${p.interruptId}`}>
          <span>{isLinkedIn ? (touch === "message" ? "LinkedIn message" : "Connection note") : "Message"}</span>
          {isLinkedIn && touch !== "message" ? <span className={noteTooLong ? "text-blocker" : undefined}>{body.length} of 300</span> : null}
        </label>
        <textarea id={`b-${p.interruptId}`} value={body} onChange={(e) => setBody(e.target.value)} rows={isLinkedIn ? 4 : 6} className="w-full resize-y rounded-xl bg-page px-3 py-2 text-[13.5px] leading-6 outline-none ring-1 ring-fg/10 focus-visible:outline-none focus-visible:ring-hypothesis/60" />
        {hasFollowup ? (
          <>
            <label className="block text-xs text-muted" htmlFor={`f-${p.interruptId}`}>Sent automatically once they accept</label>
            <textarea id={`f-${p.interruptId}`} value={followup} onChange={(e) => setFollowup(e.target.value)} rows={4} className="w-full resize-y rounded-xl bg-page px-3 py-2 text-[13.5px] leading-6 outline-none ring-1 ring-fg/10 focus-visible:outline-none focus-visible:ring-hypothesis/60" />
          </>
        ) : null}
      </div>
      <p className="text-xs leading-5 text-muted">
        {isLinkedIn
          ? `In this demo it goes to your own test LinkedIn profile, not to ${d.recipient_name ?? "the prospect"}. It is queued first, and Aberto tells you when LinkedIn actually sends it.`
          : `In this demo the email goes to your own test inbox, not to ${d.recipient_email ?? d.recipient_name ?? "the prospect"}.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <PillButton onClick={() => go("approve")} disabled={!!busy || (!isLinkedIn && !subject.trim()) || !body.trim() || noteTooLong || (hasFollowup && !followup.trim())}>{busy === "approve" ? "Approving" : "Approve"}</PillButton>
        <PillButton variant="quiet" onClick={() => go("reject")} disabled={!!busy}>Reject</PillButton>
        <button type="button" onClick={() => go("defer")} disabled={!!busy} className="px-2 text-sm text-muted transition-colors duration-300 hover:text-fg disabled:opacity-40">Decide later</button>
      </div>
      {err ? <p role="alert" className="text-xs text-blocker">{err}</p> : null}
    </Shell>
  );
}

export function ScopeCard({ p, onResolve }: { p: Pending; onResolve: Resolve }) {
  const [busy, setBusy] = useState(false);
  async function pick(scope: "account" | "future") {
    setBusy(true);
    const e = await onResolve(p.interruptId, { scope });
    if (e) setBusy(false);
  }
  return (
    <Shell kicker="a strategy correction">
      <p className="font-serif text-xl leading-snug">&ldquo;{p.payload.text}&rdquo;</p>
      <p className="text-sm">Remember this for:</p>
      <div className="flex flex-wrap gap-2">
        <PillButton variant="quiet" disabled={busy} onClick={() => pick("account")}>This account only</PillButton>
        <PillButton disabled={busy} onClick={() => pick("future")}>Future similar accounts</PillButton>
      </div>
    </Shell>
  );
}

export function NewMissionCard({ suggestion }: { suggestion: { company: string; domain: string | null; why: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function start() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/missions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ company: suggestion.company, domain: suggestion.domain ?? undefined }) }).catch(() => null);
    if (res?.ok) {
      const mission = await res.json();
      router.push(`/missions/${mission.id}`);
      return;
    }
    setError("Aberto could not start that mission. Try again.");
    setBusy(false);
  }
  return (
    <Shell kicker="a different account">
      <h3 className="font-serif text-xl leading-tight">Start a mission for {suggestion.company}</h3>
      {suggestion.why ? <p className="text-[13.5px] leading-5 text-muted">{suggestion.why}</p> : null}
      <p className="text-xs leading-5 text-muted">A mission is one account, so this one stays as it is.</p>
      <PillButton disabled={busy} onClick={start}>{busy ? "Starting" : "Start mission"}</PillButton>
      {error ? <p role="alert" className="text-xs text-blocker">{error}</p> : null}
    </Shell>
  );
}

export function TaskCard({ t }: { t: HumanTask }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const split = splitTaskTitle(t.action);
  async function mark(status: "done" | "dismissed") {
    setBusy(true);
    await fetch(`/api/tasks/${t.id}/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
  }
  return (
    <Shell kicker="your move">
      <div>
        <h3 className="font-serif text-xl leading-tight">{split.title}</h3>
        <p className="mt-1 text-[13px] leading-5 text-muted">{t.person}. {t.why}</p>
      </div>
      {split.rest || t.details ? (
        <details open={!!split.rest} className="group rounded-2xl bg-page px-3.5 py-2.5 text-[13px] leading-5">
          <summary className="cursor-pointer list-none text-hypothesis underline decoration-hypothesis/30 underline-offset-2 group-open:no-underline">How to do it</summary>
          <p className="mt-2 whitespace-pre-line text-fg/90">{[split.rest, t.details].filter(Boolean).join("\n\n")}</p>
        </details>
      ) : null}
      {t.url ? <a href={t.url} target="_blank" rel="noreferrer" className="block truncate text-[13px] text-hypothesis underline decoration-hypothesis/30 underline-offset-2">{t.url}</a> : null}
      {t.suggested_copy ? (
        <div className="relative rounded-2xl bg-page p-3 pr-10 text-[13px] leading-5 text-fg/90">
          {t.suggested_copy}
          <button type="button" aria-label="Copy suggested text" onClick={() => { void navigator.clipboard?.writeText(t.suggested_copy!); setCopied(true); setTimeout(() => setCopied(false), 1400); }} className="absolute right-2 top-2 grid size-7 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/10 hover:text-fg">
            {copied ? <Check size={14} weight="bold" className="text-confirmed" /> : <Copy size={14} weight="light" />}
          </button>
        </div>
      ) : null}
      <div className="flex gap-2">
        <PillButton className="px-4 py-1.5" disabled={busy} onClick={() => mark("done")}>Done</PillButton>
        <PillButton className="px-4 py-1.5" variant="quiet" disabled={busy} onClick={() => mark("dismissed")}>Not now</PillButton>
      </div>
    </Shell>
  );
}

const PATCH_LABELS: Record<string, string> = { title: "Name", person: "With", condition: "Only if", detail: "Detail", kind: "Type" };

function describeProposal(s: PathStep): { title: string; accept: string; decline: string; lines: string[] } {
  const p = s.proposal!;
  const lines: string[] = [];
  for (const [k, v] of Object.entries(p.patch ?? {})) {
    if (v === undefined || v === s[k as keyof PathStep]) continue;
    lines.push(k === "at" ? `When: ${s.at ? fmtWhen(s.at) : "no date"} → ${fmtWhen(v as string)}` : `${PATCH_LABELS[k] ?? k}: ${s[k as keyof PathStep] ?? "none"} → ${v}`);
  }
  switch (p.kind) {
    case "add": return { title: `Add “${s.title}” to the plan?`, accept: "Add it", decline: "Not now", lines: [`When: ${s.at ? fmtWhen(s.at) : "no date"}`] };
    case "restore": return { title: `Bring back “${s.title}”?`, accept: "Add it back", decline: "Keep it removed", lines: lines.length ? lines : [`When: ${s.at ? fmtWhen(s.at) : "no date"}`] };
    case "change": return { title: `Change “${s.title}”?`, accept: "Make the change", decline: "Keep it as is", lines };
    case "remove": return { title: `Take “${s.title}” out of the plan?`, accept: "Remove it", decline: "Keep it", lines: [] };
    case "close": return { title: `Close this deal as ${p.outcome ?? "lost"}?`, accept: `Mark it ${p.outcome ?? "lost"}`, decline: "Not yet", lines: [] };
  }
}

export function ProposalCard({ step }: { step: PathStep }) {
  const [busy, setBusy] = useState<"accept" | "reject" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const d = describeProposal(step);
  async function go(decision: "accept" | "reject") {
    setBusy(decision);
    setErr(null);
    const res = await fetch(`/api/steps/${step.id}/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision }) }).catch(() => null);
    if (!res?.ok) { setErr("That did not go through. Try again."); setBusy(null); }
  }
  return (
    <Shell kicker={step.proposal!.kind === "close" ? "the deal" : "the plan"} tone="signal">
      <div>
        <h3 className="font-serif text-xl leading-tight">{d.title}</h3>
        <p className="mt-1 text-[13px] leading-5 text-muted">{step.proposal!.why}</p>
      </div>
      {d.lines.length ? <ul className="space-y-0.5 text-[13px] leading-5">{d.lines.map((l) => <li key={l}>{l}</li>)}</ul> : null}
      <div className="flex flex-wrap gap-2">
        <PillButton disabled={!!busy} onClick={() => go("accept")}>{busy === "accept" ? "One moment" : d.accept}</PillButton>
        <PillButton variant="quiet" disabled={!!busy} onClick={() => go("reject")}>{d.decline}</PillButton>
      </div>
      {err ? <p role="alert" className="text-xs text-blocker">{err}</p> : null}
    </Shell>
  );
}

/** The question Aberto ended its last message with: what it is waiting for, with its own suggestion one click away. */
export function QuestionCard({ question, suggestion, context, onSend, disabled }: { question: string; suggestion: string | null; context?: string | null; onSend: Send; disabled: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(reply: string) {
    if (!reply.trim() || busy) return;
    setBusy(true);
    setError(null);
    const err = await onSend(reply.trim());
    setBusy(false);
    if (err) setError(SEND_ERRORS[err] ?? "That did not go through. Try again.");
    else setSent(true);
  }

  return (
    <Bezel>
      <div className="space-y-3 p-5">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-brand">Aberto is waiting for your answer</p>
        {context ? <p className="text-[13.5px] leading-6 text-fg/80">{context}</p> : null}
        <h3 className="font-serif text-xl leading-snug">{question}</h3>
        {suggestion ? <p className="text-[13.5px] leading-5 text-muted">Aberto suggests: {suggestion.replace(/^i['’]d\b/i, "I would")}</p> : null}
        {sent ? (
          <p role="status" className="text-[13px] text-hypothesis">Sent. Aberto is on it.</p>
        ) : (
          <>
            {suggestion ? <PillButton disabled={busy || disabled} onClick={() => answer("Yes, go with your suggestion.")}>{busy ? "Sending" : "Go with Aberto's suggestion"}</PillButton> : null}
            <form onSubmit={(e) => { e.preventDefault(); void answer(text); }}>
              <label htmlFor="answer-agent" className="sr-only">Your answer</label>
              <div className="flex items-center gap-2 rounded-full bg-page py-1 pl-3.5 pr-1 ring-1 ring-fg/10 focus-within:ring-hypothesis/60">
                <input id="answer-agent" value={text} onChange={(e) => setText(e.target.value)} placeholder={suggestion ? "Or answer in your own words" : "Your answer"} className="min-w-0 flex-1 bg-transparent py-1.5 text-[13px] outline-none placeholder:text-muted/60 focus-visible:outline-none" />
                <button type="submit" disabled={!text.trim() || busy || disabled} className="rounded-full bg-fg px-3.5 py-1.5 text-xs font-medium text-white transition-opacity duration-300 disabled:opacity-30">Send</button>
              </div>
            </form>
          </>
        )}
        {error ? <p role="alert" className="text-xs text-blocker">{error}</p> : null}
      </div>
    </Bezel>
  );
}
