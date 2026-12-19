"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "@phosphor-icons/react";
import { Bezel } from "@/components/ui/Bezel";
import { PillButton } from "@/components/ui/PillButton";
import { emailStatusWords, humanize, PRIORITY_WORDS } from "@/lib/roles";
import { RELATIONSHIP_ORDER, type Stakeholder } from "@/types";

/** The person's photo. If it will not load, nothing is shown in its place. */
function Avatar({ url, name }: { url: string; name: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={`Photo of ${name}`} referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-12 shrink-0 rounded-full object-cover ring-1 ring-fg/10" />;
}

const STAGE_WORDS: Record<string, string> = { identified: "Identified", contacted: "Contacted", replied: "Replied", meeting_held: "Meeting held", confirmed_advocate: "Confirmed advocate" };

export function NodeDetail({ s, linkedin, onClose }: { s: Stakeholder; linkedin?: { status: string; label: string }; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lookup, setLookup] = useState<"idle" | "busy" | "slow">("idle");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (s.email || s.email_status) setLookup("idle");
  }, [s.email, s.email_status]);
  useEffect(() => {
    if (lookup !== "busy") return;
    const t = setTimeout(() => setLookup("slow"), 190_000);
    return () => clearTimeout(t);
  }, [lookup]);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const idx = RELATIONSHIP_ORDER.indexOf(s.relationship_status);
  const next = RELATIONSHIP_ORDER[idx + 1];
  const sellerStep = next === "meeting_held" || next === "confirmed_advocate";

  async function findEmail() {
    setLookup("busy");
    setErr(null);
    try {
      const res = await fetch(`/api/stakeholders/${s.id}/enrich`, { method: "POST" });
      if (!res.ok) throw new Error();
    } catch {
      setErr("The lookup could not start. Try again.");
      setLookup("idle");
    }
  }

  async function advance() {
    if (!next) return;
    setBusy(true);
    setErr(null);
    const res = await fetch(`/api/stakeholders/${s.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ relationship_status: next }) });
    if (!res.ok) setErr("That step is not available yet.");
    setBusy(false);
  }

  return (
    <div role="dialog" aria-label={s.name} className="absolute bottom-0 left-0 z-20 w-full max-w-sm">
      <Bezel>
        <div className="relative space-y-3 p-5">
          <button ref={close} type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid size-8 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/10 hover:text-fg"><X size={16} weight="light" /></button>
          <div className="flex items-center gap-3 pr-8">
            {s.photo_url && !s.is_missing_role ? <Avatar url={s.photo_url} name={s.name} /> : null}
            <div className="min-w-0">
              <h3 className="font-serif text-2xl leading-tight">{s.is_missing_role ? humanize(s.role_hypothesis) : s.name}</h3>
              <p className="text-sm text-muted">{s.is_missing_role ? "No one identified yet." : s.title}</p>
            </div>
          </div>
          {!s.is_missing_role ? (
            <p className="text-[13px] leading-5">
              <span className="text-hypothesis">{humanize(s.role_hypothesis)}</span>, a hypothesis with {s.confidence} confidence. Priority {s.priority}: {PRIORITY_WORDS[s.priority]}.
            </p>
          ) : null}
          {s.evidence.length ? (
            <ul className="space-y-1.5 text-[13px] leading-5 text-fg/90">
              {s.evidence.map((e, i) => (
                <li key={i}>{e.claim}{e.source_url ? <> <a href={e.source_url} target="_blank" rel="noreferrer" className="text-hypothesis underline decoration-hypothesis/30 underline-offset-2">source</a></> : null}</li>
              ))}
            </ul>
          ) : null}
          {!s.is_missing_role ? (
            <div className="border-t border-fg/[0.08] pt-3">
              <p className="text-[13px] text-muted">Work email</p>
              {s.email ? (
                <div className="mt-1">
                  <p className="flex items-center gap-2 text-[14px] text-fg">
                    <span className="select-all break-all">{s.email}</span>
                    <button type="button" aria-label="Copy email" onClick={() => { void navigator.clipboard?.writeText(s.email!); setCopied(true); setTimeout(() => setCopied(false), 1400); }} className="grid size-7 shrink-0 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/10 hover:text-fg">
                      {copied ? <Check size={14} weight="bold" className="text-confirmed" /> : <Copy size={14} weight="light" />}
                    </button>
                  </p>
                  <p className="text-xs leading-5 text-muted">Found from their LinkedIn profile, {emailStatusWords(s.email_status)}. A probable address is not a guarantee.</p>
                  {s.email_note ? <p className="mt-1 text-xs leading-5 text-signal">{s.email_note}</p> : null}
                </div>
              ) : s.email_status === "DOMAIN_MISMATCH" ? (
                <p className="mt-1 text-[13px] text-signal">The lookup returned an address at a different company, so Aberto did not keep it.</p>
              ) : s.email_status === "NOT_FOUND" ? (
                <p className="mt-1 text-[13px] text-muted">No work email was found for this person.</p>
              ) : lookup === "busy" ? (
                <p role="status" className="mt-1 text-[13px] text-hypothesis">Looking it up. This takes about 30 seconds.</p>
              ) : lookup === "slow" ? (
                <p role="status" className="mt-1 text-[13px] text-signal">Still looking. You can close this and come back.</p>
              ) : (
                <div className="mt-1.5 flex items-center gap-3">
                  <PillButton className="px-4 py-1.5" variant="quiet" onClick={findEmail}>Find work email</PillButton>
                  <span className="text-xs text-muted">Uses one lookup credit.</span>
                </div>
              )}
            </div>
          ) : null}
          {!s.is_missing_role ? (
            <div className="border-t border-fg/[0.08] pt-3">
              <p className="text-[13px]">Relationship: <span className="text-fg">{STAGE_WORDS[s.relationship_status]}</span></p>
              {linkedin ? <p className="mt-1 text-[13px]">LinkedIn: <span className={linkedin.status === "failed" ? "text-blocker" : "text-fg"}>{linkedin.label}</span></p> : null}
              {sellerStep ? (
                <PillButton className="mt-2 px-4 py-1.5" variant="quiet" disabled={busy} onClick={advance}>Mark {STAGE_WORDS[next!].toLowerCase()}</PillButton>
              ) : next ? (
                <p className="mt-1 text-xs leading-5 text-muted">Aberto moves this to {STAGE_WORDS[next].toLowerCase()} when it really happens: {next === "contacted" ? "after a message goes out, or when you tell Aberto you spoke." : "when they answer."}</p>
              ) : null}
              {err ? <p role="alert" className="mt-1 text-xs text-blocker">{err}</p> : null}
            </div>
          ) : null}
        </div>
      </Bezel>
    </div>
  );
}
