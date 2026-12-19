"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { ArrowsClockwise, Check, Lock, Plus, Prohibit } from "@phosphor-icons/react";
import { GmailIcon, LinkedInIcon } from "@/components/ui/BrandIcons";
import { linkedinKindOf } from "@/lib/touch-kind";
import { Bezel } from "@/components/ui/Bezel";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { PillButton } from "@/components/ui/PillButton";
import { cn } from "@/lib/cn";
import { fmtDay, fmtWhen, onlyIf, toDateInput } from "@/lib/dates";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import type { PathNode } from "@/lib/path-model";
import type { Evidence, PathStep } from "@/types";

type Send = import("./Recommendations").Send;

function Frame({ children, label }: { children: React.ReactNode; onClose?: () => void; label: string }) {
  const { reduce } = useReducedMotionSafe();
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: EASE }} role="region" aria-label={label}>
      <Bezel>
        <div className="space-y-3 p-5">{children}</div>
      </Bezel>
    </motion.div>
  );
}

async function call(url: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.ok) return null;
    return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That did not go through.";
  } catch {
    return "Could not reach the server.";
  }
}

const field = "w-full rounded-xl bg-page px-3 py-2 text-[13.5px] outline-none ring-1 ring-fg/10 focus-visible:ring-hypothesis/60";

/** What a touch's approval means to the seller, in a few words. */
function approvalChip(t: PathStep, playApproved: boolean): { text: string; cls: string } | null {
  if (t.state !== "scheduled") return null;
  if (!t.message) return { text: "Written when it is due", cls: "bg-fg/[0.06] text-muted" };
  if (t.approval === "approved") return { text: "Approved", cls: "bg-hypothesis/12 text-hypothesis" };
  // Before the play is approved this message is covered by the play's one approval; after it, a message that still waits is a new one.
  if (t.approval === "needs_approval") return playApproved ? { text: "New: needs your approval", cls: "bg-signal/12 text-signal" } : { text: "Starts with the play", cls: "bg-fg/[0.06] text-muted" };
  return { text: "Goes out on its own", cls: "bg-fg/[0.06] text-muted" };
}

/** One touch in the sequence panel: when, how, how its message begins, and a way in to read and approve all of it. */
function TouchRow({ t, total, playApproved, kind, onOpen }: { t: PathStep; total: number; playApproved: boolean; kind?: "connect" | "message"; onOpen: () => void }) {
  const [reading, setReading] = useState(false);
  const Channel = t.kind === "linkedin" ? LinkedInIcon : GmailIcon;
  const sent = t.state === "done";
  const chip = approvalChip(t, playApproved);
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      <span aria-hidden="true" className={cn("relative z-10 mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-surface", sent ? "ring-2 ring-hypothesis" : t.state === "stopped" || t.state === "removed" ? "opacity-50 grayscale ring-1 ring-fg/15" : "border-2 border-dashed border-fg/40")}>
        <Channel size={14} />
        {sent ? <span className="absolute -bottom-0.5 -right-0.5 grid size-3 place-items-center rounded-full bg-hypothesis text-white ring-1 ring-surface"><Check size={8} weight="bold" /></span> : null}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-[12.5px]">
          <span className="font-medium text-fg">{t.touch_no} of {total} · {t.kind === "linkedin" ? (kind === "message" ? "LinkedIn message" : "LinkedIn request") : "Email"}</span>
          <span className="text-muted">{t.at ? fmtDay(t.at) : ""}</span>
          {sent ? <span className="text-hypothesis">Sent</span> : null}
          {chip ? <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-medium", chip.cls)}>{chip.text}</span> : null}
          {t.state === "stopped" || t.state === "paused" || t.state === "removed" ? <span className="text-muted">{t.state === "removed" ? "Skipped" : t.state === "paused" ? "Paused" : "Stopped"}{t.stop_reason && t.state !== "paused" ? `: ${t.stop_reason}` : ""}</span> : null}
        </p>
        {t.draft ? <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-fg/90">{t.draft}</p> : null}
        {reading && t.message ? <div className="mt-2"><MessageText t={t} kind={kind} /></div> : null}
        <div className="mt-1 flex gap-3">
          {t.message ? <button type="button" aria-expanded={reading} onClick={() => setReading((r) => !r)} className="text-[12.5px] text-hypothesis underline decoration-hypothesis/30 underline-offset-2">{reading ? "Hide the message" : "Read the message"}</button> : null}
          {t.state === "scheduled" || t.state === "proposed" || sent ? <button type="button" onClick={onOpen} className="text-[12.5px] text-hypothesis underline decoration-hypothesis/30 underline-offset-2">{t.state === "scheduled" ? "Edit or skip" : "Details"}</button> : null}
        </div>
      </div>
    </li>
  );
}

/** A message laid out as the recipient will read it. */
function MessageText({ t, kind }: { t: PathStep; kind?: "connect" | "message" }) {
  const m = t.message;
  if (!m) return null;
  const linkedin = t.kind === "linkedin";
  return (
    <div className="space-y-2.5 rounded-2xl bg-page p-4 text-[13.5px] leading-6 text-fg/95">
      {m.subject ? <p><span className="text-muted">Subject: </span><span className="font-medium">{m.subject}</span></p> : null}
      {linkedin && kind === "message" ? <p className="text-xs text-muted">Aberto sends this message once they have accepted the connection request.</p> : null}
      {linkedin && kind !== "message" && !m.body ? <p>Aberto likes a recent post, then sends the connection request <span className="font-medium">with no note</span>.</p> : null}
      {linkedin && kind !== "message" && m.body ? <p className="text-xs text-muted">Aberto likes a recent post, then sends the connection request with this note · {m.body.length} of 300</p> : null}
      {m.body ? <p className="whitespace-pre-line">{m.body}</p> : null}
      {m.followup ? <><p className="border-t border-fg/10 pt-2.5 text-xs text-muted">Sent after they accept</p><p className="whitespace-pre-line">{m.followup}</p></> : null}
    </div>
  );
}

/** One touch of a sequence, opened on its own: the message as written, whether it is approved, and the seller's say over it. */
export function TouchPanel({ touch, cadence, total, playApproved, kind, onOpenSequence }: { touch: PathStep; cadence: PathStep | undefined; total: number; playApproved: boolean; kind?: "connect" | "message"; onOpenSequence: () => void }) {
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(touch.message?.subject ?? "");
  const [body, setBody] = useState(touch.message?.body ?? "");
  const [followup, setFollowup] = useState(touch.message?.followup ?? "");
  const [date, setDate] = useState(toDateInput(touch.at));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const sent = touch.state === "done";
  const linkedin = touch.kind === "linkedin";
  const open = touch.state === "scheduled";
  const chip = approvalChip(touch, playApproved);
  // Before the play is approved there is nothing to approve here: the play's approval covers this. After it, only a new message asks.
  const needsApproval = playApproved && open && !!touch.message && touch.approval === "needs_approval";

  async function save() {
    setBusy(true);
    setErr(null);
    const patch: Record<string, unknown> = {};
    if (date && date !== toDateInput(touch.at)) patch.at = date;
    const message: Record<string, string> = {};
    if (!linkedin && subject.trim() !== (touch.message?.subject ?? "")) message.subject = subject.trim();
    if (body.trim() !== (touch.message?.body ?? "")) message.body = body.trim();
    if (linkedin && followup.trim() !== (touch.message?.followup ?? "")) message.followup = followup.trim();
    if (Object.keys(message).length) patch.message = message;
    const e = Object.keys(patch).length ? await call(`/api/steps/${touch.id}`, "PATCH", patch) : null;
    setBusy(false);
    if (e) setErr(e);
    else setEditing(false);
  }
  async function approve() {
    setBusy(true);
    setErr(null);
    const e = await call(`/api/steps/${touch.id}/approve`, "POST");
    setBusy(false);
    if (e) setErr(e);
  }
  async function skip() {
    setBusy(true);
    const e = await call(`/api/steps/${touch.id}`, "DELETE");
    setBusy(false);
    if (e) setErr(e);
  }

  return (
    <Frame label={`Touch ${touch.touch_no} of ${total}`}>
      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">{sent ? "Sent" : playApproved && touch.approval === "needs_approval" ? "New since you approved the play" : "Part of Aberto's play"}</p>
      <div className="pr-10">
        <h3 className="font-serif text-2xl leading-tight">{linkedin ? (kind === "message" ? "LinkedIn message" : "LinkedIn connection request") : "Email"}{cadence?.person ? ` to ${cadence.person}` : ""}</h3>
        <p className="mt-1.5 text-[13px] text-muted">
          {touch.touch_no} of {total}{touch.at ? ` · ${fmtDay(touch.at)}` : ""}
          {chip ? <span className={cn("ml-2 rounded-full px-2 py-0.5 text-[10.5px] font-medium", chip.cls)}>{chip.text}</span> : null}
        </p>
        {cadence ? <p className="mt-1 text-[13px] text-muted">Part of <button type="button" onClick={onOpenSequence} className="text-hypothesis underline decoration-hypothesis/30 underline-offset-2">{cadence.title}</button></p> : null}
      </div>

      {editing ? (
        <div className="space-y-2.5">
          {linkedin ? null : <div><label htmlFor={`sub-${touch.id}`} className="mb-1 block text-xs text-muted">Subject</label><input id={`sub-${touch.id}`} value={subject} onChange={(e) => setSubject(e.target.value)} className={field} /></div>}
          <div><label htmlFor={`body-${touch.id}`} className="mb-1 block text-xs text-muted">{linkedin && kind !== "message" ? "Connection note (leave empty to send with no note)" : "Message"}</label><textarea id={`body-${touch.id}`} value={body} onChange={(e) => setBody(e.target.value)} rows={linkedin ? 4 : 9} className={cn(field, "resize-y leading-5")} /></div>
          {linkedin ? <div><label htmlFor={`fu-${touch.id}`} className="mb-1 block text-xs text-muted">After they accept (optional)</label><textarea id={`fu-${touch.id}`} value={followup} onChange={(e) => setFollowup(e.target.value)} rows={3} className={cn(field, "resize-y leading-5")} /></div> : null}
          <div className="flex flex-wrap items-center gap-2">
            <input aria-label={`Date of touch ${touch.touch_no}`} type="date" min={toDateInput(new Date().toISOString())} value={date} onChange={(e) => setDate(e.target.value)} className="rounded-full bg-page px-3.5 py-1.5 text-[13px] outline-none ring-1 ring-fg/10 focus-visible:ring-hypothesis/60" />
            <PillButton className="px-4 py-1.5" disabled={busy || ((!linkedin || kind === "message") && !body.trim())} onClick={save}>Save</PillButton>
            <PillButton variant="quiet" className="px-4 py-1.5" disabled={busy} onClick={() => setEditing(false)}>Cancel</PillButton>
          </div>
        </div>
      ) : touch.message ? (
        <MessageText t={touch} kind={kind} />
      ) : (
        <p className="text-[13.5px] leading-6 text-fg/90">{touch.draft ?? "This message has not been written yet."}</p>
      )}

      {!touch.message && open ? <p className="text-xs leading-5 text-muted">This one was planned before messages were written ahead of time. Aberto writes it on the day it is due, and you approve it then if your rules ask.</p> : null}
      {touch.detail ? <p className="text-[12.5px] leading-5 text-muted">Ask: {touch.detail}</p> : null}
      {open && touch.message && touch.approval === "needs_approval" && !playApproved ? <p className="text-xs leading-5 text-muted">This starts when you approve the play{touch.at ? `, on ${fmtDay(touch.at)}` : ""}.</p> : null}
      {open && touch.message && touch.approval === "approved" ? <p className="text-xs leading-5 text-muted">Approved. It goes out exactly as written{touch.at ? ` on ${fmtDay(touch.at)}` : ""}. If Aberto changes the words, you approve again.</p> : null}
      {open && touch.message && touch.approval === "auto" ? <p className="text-xs leading-5 text-muted">Your rules let this one go out on its own{touch.at ? ` on ${fmtDay(touch.at)}` : ""}. You can still read it, change it, or skip it. It stops by itself if they reply.</p> : null}

      {open && !editing ? (
        <div className="flex flex-wrap items-center gap-2">
          {needsApproval ? <PillButton className="px-4 py-1.5" disabled={busy} onClick={approve}>{linkedin && !touch.message?.body ? "Approve this step" : "Approve this message"}</PillButton> : null}
          {touch.message ? <PillButton variant="quiet" className="px-4 py-1.5" disabled={busy} onClick={() => setEditing(true)}>Edit</PillButton> : null}
          <button type="button" onClick={skip} disabled={busy} className="px-2 text-[13px] text-blocker underline decoration-blocker/30 underline-offset-2">Skip this touch</button>
        </div>
      ) : null}
      {err ? <p role="alert" className="text-xs text-blocker">{err}</p> : null}
    </Frame>
  );
}

/** The details of one point on the road. What happened is read-only; what is planned can be reviewed, moved, reworded or removed. */
export function StepPanel({ node, step, touches = [], evidence = [], playApproved = true, onClose, onSend, onOpenTouch }: { node: PathNode; step: PathStep | undefined; touches?: PathStep[]; /** What Aberto found out about this person, with where it found it: what the angle and the messages rest on. */ evidence?: Evidence[]; playApproved?: boolean; onClose: () => void; onSend: Send; onOpenTouch?: (id: string) => void }) {
  const [date, setDate] = useState(toDateInput(step?.at ?? null));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (node.phase === "past") {
    return (
      <Frame onClose={onClose} label={node.title}>
        <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted"><Lock size={12} weight="bold" /> Already happened</p>
        <div className="pr-10">
          <h3 className="flex flex-wrap items-center gap-2 font-serif text-2xl leading-tight">{node.title}{node.isDemo ? <DemoBadge /> : null}</h3>
          {node.at ? <p className="mt-0.5 text-sm text-muted">{fmtWhen(node.at)}{node.person ? ` · ${node.person}` : ""}</p> : null}
        </div>
        {node.detail ? <p className="text-[13.5px] leading-6 text-fg/90">{node.detail}</p> : null}
        <p className="text-xs leading-5 text-muted">This already happened, so it cannot change.</p>
      </Frame>
    );
  }

  if (!step) {
    return (
      <Frame onClose={onClose} label="Close">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Where this ends</p>
        <h3 className="pr-8 font-serif text-2xl leading-tight">Close</h3>
        <p className="text-[13.5px] leading-6 text-muted">Every plan ends here, won or lost. Aberto tells you when it thinks the deal has ended, and you confirm it.</p>
      </Frame>
    );
  }
  const closeStep = step.kind === "close";
  const cadence = step.kind === "outreach";
  const mine = step.owner === "seller";

  async function run(action: () => Promise<string | null>, then?: () => void) {
    setBusy(true);
    setErr(null);
    const e = await action();
    setBusy(false);
    if (e) setErr(e);
    else then?.();
  }

  if (closeStep && step.state === "done") {
    return (
      <Frame onClose={onClose} label="Close">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">The deal is closed</p>
        <h3 className="font-serif text-2xl leading-tight">{step.outcome === "won" ? "Closed won" : "Closed lost"}</h3>
        <p className="text-xs leading-5 text-muted">The deal ended here. It cannot be reopened from this view.</p>
      </Frame>
    );
  }

  const written = touches.filter((t) => t.state === "scheduled" && !!t.message);
  const writtenCount = written.length;
  const waitingToApprove = written.filter((t) => t.approval === "needs_approval").length;
  const eyebrow = closeStep ? "Where this ends" : cadence ? (step.state === "paused" ? "A sequence Aberto runs · paused" : "A sequence Aberto runs") : mine ? "Your task" : "Aberto does this";
  const sent = touches.filter((t) => t.state === "done").length;
  const summary = step.summary ?? fallbackSummary(step, touches);
  const meta = [step.person, cadence ? `${touches.length} touches${sent ? `, ${sent} sent` : ""}` : step.at ? `By ${fmtWhen(step.at)}` : closeStep ? "No target date yet" : step.condition ? `Waits for: ${step.condition}` : null].filter(Boolean).join(" · ");
  const hasDetails = !!(step.done_when || (step.condition && step.at) || (mine && step.detail) || step.why || cadence);

  return (
    <Frame onClose={onClose} label={step.title}>
      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">{eyebrow}{step.edited_by === "seller" && !closeStep ? <span className="ml-2 rounded-full bg-hypothesis/12 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-hypothesis">YOURS</span> : null}</p>
      <div className="pr-10">
        <h3 className="font-serif text-2xl leading-tight">{step.title}</h3>
        <p className="mt-2 text-[15px] leading-6 text-fg/85">{summary}</p>
        {meta ? <p className="mt-1.5 text-[13px] text-muted">{meta}</p> : null}
      </div>
      {cadence && step.angle ? (
        <div className="rounded-2xl bg-tile/60 px-4 py-3 ring-1 ring-hypothesis/15">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-hypothesis">The angle</p>
          <p className="mt-1 text-[14px] leading-6 text-fg/90">{step.angle}</p>
          {evidence.length ? (
            <div className="mt-2.5 border-t border-hypothesis/15 pt-2.5">
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">What it rests on</p>
              <ul className="mt-1 space-y-1 text-[13px] leading-5 text-fg/85">
                {evidence.map((e, i) => (
                  <li key={i}>{e.claim}{e.source_url ? <> <a href={e.source_url} target="_blank" rel="noreferrer" className="whitespace-nowrap text-hypothesis underline decoration-hypothesis/30 underline-offset-2">source</a></> : null}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
      {step.state === "paused" && step.stop_reason ? <p className="rounded-2xl bg-signal/10 px-3.5 py-2.5 text-[13px] leading-5 text-signal">Paused: {step.stop_reason}</p> : null}
      {cadence && step.state === "scheduled" ? (
        !playApproved && waitingToApprove > 0 ? (
          <p className="rounded-2xl bg-fg/[0.04] px-4 py-3 text-[13.5px] leading-5 text-fg/90">Aberto wrote {writtenCount === 1 ? "the message" : `all ${writtenCount} messages`} for {step.person ?? "them"}. Read {writtenCount === 1 ? "it" : "them"} below. They are part of the play, and you approve the whole play once, at the top of this page. Nothing goes out before that.</p>
        ) : waitingToApprove > 0 ? (
          <div className="rounded-2xl bg-signal/[0.08] px-4 py-3 ring-1 ring-signal/20">
            <p className="text-[13.5px] leading-5 text-fg">Aberto added {writtenCount === 1 ? "a message" : "messages"} for {step.person ?? "them"} since you approved the play. Read {writtenCount === 1 ? "it" : "them"} below, then approve {writtenCount === 1 ? "it" : "the new ones"}. Each goes out exactly as written.</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-3">
              <PillButton className="px-4 py-1.5" disabled={busy} onClick={() => void run(() => call(`/api/steps/${step.id}/approve`, "POST"))}>Approve the new messages</PillButton>
              <span className="text-xs text-muted">{waitingToApprove === writtenCount ? "Nothing is sent until its day." : `${waitingToApprove} of ${writtenCount} still need it.`}</span>
            </div>
          </div>
        ) : writtenCount > 0 && touches.some((t) => t.approval === "approved") ? (
          <p className="rounded-2xl bg-hypothesis/[0.08] px-4 py-2.5 text-[13px] leading-5 text-hypothesis">Approved. The sequence runs on its own, and every message goes out exactly as written. If Aberto changes any words, you are asked again for those.</p>
        ) : null
      ) : null}
      {cadence && touches.length ? (
        <ol className="relative before:absolute before:bottom-3 before:left-3 before:top-3 before:w-px before:bg-fg/15">
          {touches.map((t) => <TouchRow key={t.id} t={t} total={touches.length} playApproved={playApproved} kind={t.kind === "linkedin" ? linkedinKindOf(t, touches) : undefined} onOpen={() => onOpenTouch?.(t.id)} />)}
        </ol>
      ) : null}
      {hasDetails ? (
        <details className="group rounded-2xl bg-page px-3.5 py-2.5 text-[13px] leading-5">
          <summary className="cursor-pointer list-none text-hypothesis underline decoration-hypothesis/30 underline-offset-2 group-open:no-underline">Details</summary>
          <div className="mt-2 space-y-2 text-fg/90">
            {step.done_when ? <p><span className="text-muted">Done when: </span>{step.done_when}</p> : null}
            {step.condition && step.at ? <p className="text-muted">{onlyIf(step.condition).replace(/^o/, "O")}</p> : null}
            {mine && step.detail ? <p><span className="text-muted">What Aberto prepared for you: </span>{step.detail}</p> : null}
            {step.why ? <p><span className="text-muted">Why: </span>{step.why}</p> : null}
            {cadence ? <p className="text-muted">It stops by itself if they reply.{step.state === "scheduled" && step.at ? ` If they never answer, Aberto comes back to you on ${fmtDay(step.at)} to decide what next.` : ""} Every message is already written: read them here, and approve the whole sequence once.</p> : null}
          </div>
        </details>
      ) : null}
      {!cadence ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (date) void run(() => call(`/api/steps/${step.id}`, "PATCH", { at: date })); }}>
          <label htmlFor={`d-${step.id}`} className="sr-only">New date</label>
          <input id={`d-${step.id}`} type="date" min={toDateInput(new Date().toISOString())} value={date} onChange={(e) => setDate(e.target.value)} className="rounded-full bg-page px-3.5 py-2 text-[13px] outline-none ring-1 ring-fg/10 focus-visible:ring-hypothesis/60" />
          <PillButton type="submit" variant="quiet" className="px-4 py-2" disabled={busy || !date || date === toDateInput(step.at)}>{closeStep ? "Set target" : "Move it"}</PillButton>
          {!closeStep && !confirmRemove ? <PillButton type="button" variant="danger" className="px-4 py-2" disabled={busy} onClick={() => setConfirmRemove(true)}>Remove</PillButton> : null}
        </form>
      ) : !confirmRemove ? (
        <div><PillButton type="button" variant="danger" className="px-4 py-2" disabled={busy} onClick={() => setConfirmRemove(true)}>Remove this sequence</PillButton></div>
      ) : null}
      {confirmRemove ? (
        <div role="alertdialog" aria-label="Confirm removing this" className="flex flex-wrap items-center gap-2 rounded-2xl bg-blocker/[0.07] px-3.5 py-2.5 ring-1 ring-blocker/20">
          <p className="mr-auto text-[13px]">{cadence ? "Take this whole sequence out of the plan? Nothing in it will go out, and Aberto will not add it back without asking you." : "Take this out of the plan? Aberto will not add it back without asking you."}</p>
          <PillButton type="button" variant="danger" className="px-4 py-1.5" disabled={busy} onClick={() => void run(() => call(`/api/steps/${step.id}`, "DELETE"), onClose)}>Yes, remove</PillButton>
          <PillButton type="button" variant="quiet" className="px-4 py-1.5" onClick={() => setConfirmRemove(false)}>Keep it</PillButton>
        </div>
      ) : null}
      <button type="button" disabled={asked} onClick={async () => { const e = await onSend(`Why is "${step.title}" in the plan${step.at ? ` for ${fmtWhen(step.at)}` : ""}?`, { kind: "step", label: step.title, id: step.id }); if (e) setErr("Aberto is busy. Try again in a moment."); else setAsked(true); }} className="text-[13px] text-hypothesis underline decoration-hypothesis/30 underline-offset-2 disabled:text-muted disabled:no-underline">{asked ? "Asked Aberto. The answer will appear in the chat." : "Ask Aberto why"}</button>
      {err ? <p role="alert" className="text-xs text-blocker">{err}</p> : null}
    </Frame>
  );
}

/** For a task made before tasks carried a summary: one plain sentence from what is known. */
export function fallbackSummary(step: PathStep, touches: PathStep[]): string {
  if (step.kind === "outreach") {
    const first = touches.find((t) => t.at);
    return `${touches.length} message${touches.length === 1 ? "" : "s"} to ${step.person ?? "them"}${first?.at ? `, starting ${fmtDay(first.at)}` : ""}. It stops if they reply.`;
  }
  return step.why || step.done_when || (step.owner === "seller" ? "This one is yours." : "Aberto takes care of this.");
}

/** The seller adds a task of their own. Aberto treats it as theirs and can only propose changes to it. */
export function AddStepPanel({ missionId, onClose }: { missionId: string; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [person, setPerson] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const out = await call(`/api/missions/${missionId}/steps`, "POST", { title, at: date, person: person.trim() || undefined });
    setBusy(false);
    if (out) setErr("That did not go through. Check the name and date.");
    else onClose();
  }
  return (
    <Frame onClose={onClose} label="Add a task">
      <h3 className="pr-10 font-serif text-2xl leading-tight">Add a task for yourself</h3>
      <form onSubmit={submit} className="space-y-2.5">
        <div><label htmlFor="add-title" className="mb-1 block text-xs text-muted">What you will do</label><input id="add-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Coffee with Priya" className={field} /></div>
        <div className="grid grid-cols-2 gap-2.5">
          <div><label htmlFor="add-date" className="mb-1 block text-xs text-muted">By when</label><input id="add-date" type="date" min={toDateInput(new Date().toISOString())} value={date} onChange={(e) => setDate(e.target.value)} className={field} /></div>
          <div><label htmlFor="add-person" className="mb-1 block text-xs text-muted">With (optional)</label><input id="add-person" value={person} onChange={(e) => setPerson(e.target.value)} className={field} /></div>
        </div>
        <PillButton type="submit" disabled={busy || title.trim().length < 2 || !date} icon={<Plus size={14} weight="bold" />}>{busy ? "Adding" : "Add to the plan"}</PillButton>
        {err ? <p role="alert" className="text-xs text-blocker">{err}</p> : null}
      </form>
    </Frame>
  );
}
