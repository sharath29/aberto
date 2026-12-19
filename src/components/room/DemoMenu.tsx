"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ArrowBendUpLeft, ArrowRight, Flask, X } from "@phosphor-icons/react";
import { Bezel } from "@/components/ui/Bezel";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { PillButton } from "@/components/ui/PillButton";
import { EASE, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/cn";
import { PENDING_CHANGED } from "@/lib/pending";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { STORY_STAGES, type Scenario, type Story } from "@/demo/scenarios";

async function call(url: string, body?: unknown): Promise<{ ok: boolean; error?: string; json?: any }> {
  try {
    const res = await fetch(url, { method: "POST", headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, error: json?.error, json };
  } catch {
    return { ok: false, error: "network" };
  }
}

const firstName = (name: string) => name.split(" ")[0];
const DEFAULT_NOTE = "Everything these tools add is marked DEMO. Each send wakes Aberto, which runs the model.";

const CHIP: Record<Scenario["tone"], { chip: string; picked: string }> = {
  good: { chip: "bg-good/10 text-good ring-good/25 hover:bg-good/15", picked: "ring-2 ring-good/70" },
  tough: { chip: "bg-fg/[0.05] text-muted ring-fg/10 hover:bg-fg/[0.08] hover:text-fg", picked: "ring-2 ring-fg/40 text-fg" },
};
// The next step on the happy path stands out, so a demo can walk the whole story by clicking it each time.
const NEXT_CHIP = "bg-good text-white ring-good hover:bg-good/90";

interface Account { id: string; company: string; logo_url: string | null }

/**
 * Tools that stage inputs for a demo, in the header so they never sit on top of the page. Inside a mission they work on it; on a
 * page that spans every account, such as Needs you, the seller picks the account first.
 */
export function DemoMenu({ missionId: fixed }: { missionId?: string }) {
  const router = useRouter();
  const { reduce } = useReducedMotionSafe();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string>(DEFAULT_NOTE);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);

  // Click away or press Escape to close, so the panel never sits on top of an approval card.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  async function run(label: () => Promise<string>) {
    setBusy(true);
    setNote(await label());
    setBusy(false);
  }

  // The account the tools work on: the mission's own, or the one picked here.
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const missionId = fixed ?? chosen;
  useEffect(() => {
    if (!open || fixed) return;
    let live = true;
    void fetch("/api/missions", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((list: (Account & { status: string })[]) => {
        if (!live) return;
        const open_ = list.filter((m) => m.status !== "closed");
        setAccounts(open_);
        setChosen((c) => (c && open_.some((m) => m.id === c) ? c : open_[0]?.id ?? null));
      })
      .catch(() => live && setAccounts([]));
    return () => { live = false; };
  }, [open, fixed]);

  const [typed, setTyped] = useState("");
  // Where the story stands, and the scenario the seller picked: it filled the box and decides how the box is sent.
  const [story, setStory] = useState<Story | null>(null);
  const [picked, setPicked] = useState<Scenario | null>(null);
  const clearDraft = () => { setTyped(""); setPicked(null); };

  // Where the scenarios came from: the script, which shows at once; the model writing them from the play; or Aberto still at work on it.
  const [source, setSource] = useState<"script" | "writing" | "running" | "play">("script");
  // Bumped when Aberto finishes a run the panel started, so it asks for scenarios written from the new play.
  const [playTick, setPlayTick] = useState(0);

  // Written about the people in the mission and where they stand, so fetched afresh each time the panel opens. The scripted ones
  // come first; the ones written from the play replace them when they arrive, unless those are here already.
  useEffect(() => {
    if (!open || !missionId) return;
    let live = true;
    setStory(null);
    const failed: Story = { person: null, stage: null, scenarios: [], note: "Could not load scenarios." };
    void fetch(`/api/demo/scenarios/${missionId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((s: Story | null) => live && setStory((cur) => (cur?.from_play ? cur : s ?? failed)))
      .catch(() => live && setStory((cur) => cur ?? failed));
    return () => { live = false; };
  }, [open, missionId]);

  useEffect(() => {
    if (!open || !missionId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (tries: number) => {
      setSource((s) => (s === "running" ? s : "writing"));
      void fetch(`/api/demo/scenarios/${missionId}/play`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((r: { status: "play" | "script" | "running"; story: Story } | null) => {
          if (!live) return;
          if (!r) return setSource("script");
          setStory(r.story);
          if (r.status !== "running") return setSource(r.status);
          setSource("running");
          if (tries < 20) timer = setTimeout(() => ask(tries + 1), 8000);
        })
        .catch(() => live && setSource("script"));
    };
    ask(0);
    return () => { live = false; clearTimeout(timer); };
  }, [open, missionId, playTick]);

  function pick(sc: Scenario) {
    setPicked(sc);
    setTyped(sc.text);
  }

  // Wakes Aberto without waiting for its run, which can take a minute. When the run is done, what is waiting on the seller has changed.
  function wake() {
    setSource("running");
    void call(`/api/missions/${missionId}/wake`).then(() => {
      window.dispatchEvent(new Event(PENDING_CHANGED));
      setPlayTick((t) => t + 1);
    });
  }

  const stage = (sc: Scenario, text: string) => run(async () => {
    const r = await call(`/api/demo/scenarios/${missionId}`, { id: sc.id, text });
    if (r.error === "stale") {
      if (r.json?.story) setStory(r.json.story);
      clearDraft();
      return "The story moved on since you picked that. Pick what happens next.";
    }
    if (!r.ok) return r.error === "too_long" ? "That is too long. Keep it under 1000 characters." : "Could not stage that.";
    setStory(r.json.story);
    clearDraft();
    wake();
    const who = firstName(sc.about.name);
    const what = sc.kind === "reply" ? `${who}'s reply (${sc.label.toLowerCase()})` : `“${sc.label}”`;
    return `Staged ${what}. Marked DEMO. ${sc.kind === "reply" ? `${who}'s sequence is stopped. ` : ""}Aberto reads it now, or as soon as it finishes what it is doing.`;
  });

  // Anything the seller writes themselves goes in as their own note about the account.
  const note_ = (text: string) => run(async () => {
    const s = await call(`/api/demo/signal/${missionId}`, { text });
    if (!s.ok) return s.error === "too_long" ? "That is too long. Keep it under 1000 characters." : "Could not send that.";
    clearDraft();
    wake();
    return `Sent your note: “${text.length > 80 ? `${text.slice(0, 80)}…` : text}”. Marked DEMO. Aberto reads it now, or as soon as it finishes what it is doing.`;
  });

  function send() {
    const text = typed.trim();
    if (!text || busy || !missionId) return;
    if (picked) void stage(picked, text);
    else void note_(text);
  }

  async function reset() {
    if (!confirmReset) {
      setConfirmReset(true);
      resetTimer.current = setTimeout(() => setConfirmReset(false), 3500);
      return;
    }
    clearTimeout(resetTimer.current);
    setBusy(true);
    await call("/api/demo/reset");
    router.push("/");
  }

  const at = story?.stage === "signed" ? STORY_STAGES.length : STORY_STAGES.findIndex((s) => s.id === story?.stage);
  const isReply = picked?.kind === "reply";

  return (
    <div ref={root} className="relative">
      <AnimatePresence>
        {open ? (
          <motion.div initial={reduce ? false : { opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.3, ease: EASE }} style={{ transformOrigin: "top right" }} className="absolute right-0 top-full z-50 mt-2 w-[25rem]">
            <Bezel>
              <div className="space-y-4 p-4">
                <div className="flex items-center gap-2"><h2 className="text-[15px] font-medium">Demo tools</h2><DemoBadge /></div>

                {!fixed ? (
                  accounts === null ? (
                    <p className="text-xs text-mist">Loading accounts…</p>
                  ) : accounts.length === 0 ? (
                    <p className="text-xs text-muted">No accounts yet. Start a mission first.</p>
                  ) : (
                    <div role="radiogroup" aria-label="Account" className="flex flex-wrap gap-1.5">
                      {accounts.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          role="radio"
                          aria-checked={m.id === missionId}
                          onClick={() => { if (m.id !== missionId) { setChosen(m.id); clearDraft(); setNote(DEFAULT_NOTE); } }}
                          className={cn("inline-flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2.5 text-xs ring-1 transition-colors duration-200", m.id === missionId ? "bg-tile text-brand-deep ring-brand/30" : "bg-surface text-muted ring-fg/10 hover:text-fg")}
                        >
                          <CompanyLogo company={m.company} src={m.logo_url} className="size-5 rounded-full text-[10px]" />
                          {m.company}
                        </button>
                      ))}
                    </div>
                  )
                ) : null}

                {story?.person ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted">
                      Following <span className="font-medium text-fg">{story.person.name}</span>{story.person.title ? `, ${story.person.title}` : ""}
                    </p>
                    <ol aria-label="Where the story is" className="flex flex-wrap items-center gap-0.5 text-[11px]">
                      {STORY_STAGES.map((s, idx) => (
                        <li key={s.id} aria-current={idx === at ? "step" : undefined} className={cn("rounded-full px-1.5 py-0.5", idx === at ? "bg-brand text-white" : idx < at ? "bg-good/10 text-good" : "text-mist ring-1 ring-fg/10")}>
                          {s.label}
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}

                {missionId ? (<>
                <div className="space-y-2">
                  {story === null ? (
                    <p className="text-xs text-mist">Loading scenarios…</p>
                  ) : story.scenarios.length === 0 ? (
                    <p className="text-xs leading-5 text-muted">{story.note}</p>
                  ) : (
                    <>
                      <p className="text-xs leading-5 text-muted" aria-live="polite">
                        {source === "running"
                          ? "Aberto is updating the play. Scenarios written from it replace these when it pauses."
                          : source === "writing"
                            ? "What happens next? Writing scenarios from the play…"
                            : story.from_play
                              ? "What happens next? Written from Aberto's play. The dark green one walks the happy path."
                              : "What happens next? The dark green one walks the happy path."}
                      </p>
                      {(["good", "tough"] as const).map((tone) => (
                        <div key={tone} role="group" aria-label={tone === "good" ? "Going well" : "Not going well"} className="flex flex-wrap gap-1.5">
                          {story.scenarios.filter((sc) => sc.tone === tone).map((sc) => (
                            <button
                              key={sc.id}
                              type="button"
                              aria-pressed={picked?.id === sc.id}
                              title={`${sc.kind === "reply" ? `Reply from ${sc.about.name}: ${sc.text}` : sc.text}${sc.from_play?.step ? `\n\nAbout: ${sc.from_play.step}` : ""}`}
                              onClick={() => pick(sc)}
                              className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ring-1 transition-[color,background-color,box-shadow] duration-200", sc.next ? NEXT_CHIP : CHIP[tone].chip, picked?.id === sc.id && CHIP[tone].picked)}
                            >
                              {sc.kind === "reply" ? <ArrowBendUpLeft size={12} weight="bold" aria-hidden /> : null}
                              {sc.label}
                              {sc.next ? <ArrowRight size={11} weight="bold" aria-hidden /> : null}
                            </button>
                          ))}
                        </div>
                      ))}
                    </>
                  )}
                </div>

                <form onSubmit={(e) => { e.preventDefault(); send(); }} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="demo-signal" className="block text-xs text-muted">{isReply ? `What ${firstName(picked.about.name)} replied` : "Tell Aberto what happened"}</label>
                    {picked ? (
                      <button type="button" onClick={() => setPicked(null)} title="Send the text as your own note instead" className="inline-flex items-center gap-1 rounded-full bg-tile px-2 py-0.5 text-[11px] text-brand-deep">
                        {isReply ? `Reply from ${picked.about.name}` : picked.label}<X size={10} weight="bold" aria-label="Unpick the scenario" />
                      </button>
                    ) : null}
                  </div>
                  <textarea id="demo-signal" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && typed.trim()) { e.preventDefault(); send(); } }} rows={4} maxLength={1000} placeholder="We met Xavier on Tuesday. He liked the demo but wants security to review it first." className="w-full resize-y rounded-xl bg-page px-3 py-2 text-[13px] leading-5 outline-none ring-1 ring-fg/10 focus-visible:ring-hypothesis/60" />
                  <div className="flex flex-wrap items-center gap-2">
                    <PillButton type="submit" className="px-4 py-1.5" disabled={busy || !typed.trim()}>{busy ? "Sending…" : isReply ? `Send ${firstName(picked.about.name)}'s reply` : "Send to Aberto"}</PillButton>
                    <PillButton type="button" variant="danger" className="ml-auto px-4 py-1.5" disabled={busy} onClick={reset}>{confirmReset ? "Click again: removes every mission" : "Reset demo"}</PillButton>
                  </div>
                </form>
                </>) : null}
                <p role="status" className="text-xs leading-5 text-muted">{note}</p>
              </div>
            </Bezel>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Demo tools" className="flex items-center gap-2 rounded-full bg-surface px-3.5 py-2 text-sm text-muted ring-1 ring-fg/10 shadow-card transition-colors duration-300 hover:text-fg">
        <Flask size={16} weight="light" /><span className="max-md:hidden">Demo tools</span>
      </button>
    </div>
  );
}
