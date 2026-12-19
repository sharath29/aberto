"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check } from "@phosphor-icons/react";
import { Bezel } from "@/components/ui/Bezel";
import { Chip } from "@/components/ui/Chip";
import { PillButton } from "@/components/ui/PillButton";
import { Reveal } from "@/components/ui/Reveal";
import { EASE } from "@/lib/motion";

interface ChipData { key: string; label: string; on: boolean }
type Rules = { approve_play: boolean; approve_replies: boolean };
/** The two controls, shown whether or not there is a playbook to read them from. Both start on. */
const DEFAULT_CHIPS: ChipData[] = [{ key: "approve_play", label: "You approve the play", on: true }, { key: "approve_replies", label: "You approve replies", on: true }];

const rulesFromChips = (chips: ChipData[]): Rules => {
  const on = (k: string) => chips.find((c) => c.key === k)?.on ?? true;
  return { approve_play: on("approve_play"), approve_replies: on("approve_replies") };
};

const FIELDS = [
  { key: "products_text", label: "What you sell", help: "Products, solutions, and the problem each one solves.", placeholder: "CodeFlow cuts CI time and code review latency for engineering teams. Two products: Pipeline Cache for builds and ReviewFlow for pull requests." },
  { key: "icp_text", label: "Who you sell to", help: "The companies and people who buy: size, industry, and the roles involved.", placeholder: "Engineering orgs with 200+ developers. Buyers sit in platform engineering and developer experience. VPs of engineering approve budget." },
  { key: "playbook_text", label: "How you like to work (optional)", help: "Only your preferences. Aberto already knows how to sell well: who to reach and in what order, LinkedIn before email, short plain emails, follow-ups, and how to handle replies. Say only what you want done differently, and what you say wins.", placeholder: "Casual and friendly, technical where it helps. Start with platform engineers, then their leadership. Never mention pricing in a first email. I sign off as Sam." },
] as const;

type Texts = { products_text: string; icp_text: string; playbook_text: string };
type Who = { seller_name: string; seller_company: string; seller_intro: string };
const WHO_FIELDS = [
  { key: "seller_name", label: "Your name", placeholder: "Sam Rivera" },
  { key: "seller_company", label: "Your company", placeholder: "CodeFlow" },
  { key: "seller_intro", label: "What you do, in one line", placeholder: "We cut CI time for engineering teams." },
] as const;

export function PlaybookForm() {
  const [texts, setTexts] = useState<Texts>({ products_text: "", icp_text: "", playbook_text: "" });
  const [who, setWho] = useState<Who>({ seller_name: "", seller_company: "", seller_intro: "" });
  const [chips, setChips] = useState<ChipData[]>(DEFAULT_CHIPS);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const loadedPlaybook = useRef<string | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const res = await fetch("/api/profile");
      if (!res.ok) throw new Error();
      const p = await res.json();
      setTexts({ products_text: p.products_text, icp_text: p.icp_text, playbook_text: p.playbook_text });
      setWho({ seller_name: p.seller_name ?? "", seller_company: p.seller_company ?? "", seller_intro: p.seller_intro ?? "" });
      setChips(p.chips?.length ? p.chips : DEFAULT_CHIPS);
      loadedPlaybook.current = p.playbook_text;
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (status !== "ready" || texts.playbook_text === loadedPlaybook.current) return;
    if (!texts.playbook_text.trim()) return;
    setExtracting(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/profile/extract", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ playbook_text: texts.playbook_text }) });
        const j = await res.json();
        setChips(j.chips);
        setNotice(j.fallback ? "Aberto could not read your playbook just now, so it is using the safe defaults. Adjust the rules below." : null);
        loadedPlaybook.current = texts.playbook_text;
      } finally {
        setExtracting(false);
      }
    }, 800);
    return () => { clearTimeout(t); setExtracting(false); };
  }, [texts.playbook_text, status]);

  const blank = !texts.products_text.trim() || !texts.icp_text.trim();

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...texts, ...who, rules: rulesFromChips(chips) }) });
      if (!res.ok) throw new Error();
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1600);
    } catch {
      setNotice("Saving failed. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  if (status === "error") {
    return (
      <div className="pt-8">
        <h1 className="font-serif text-4xl">We could not load your playbook.</h1>
        <p className="mt-3 text-muted">The server did not answer. Your text is safe.</p>
        <PillButton className="mt-6" variant="quiet" onClick={load}>Try again</PillButton>
      </div>
    );
  }

  return (
    <div>
      <Reveal><h1 className="font-serif text-5xl leading-[1.05] sm:text-6xl">Tell Aberto how you sell.</h1></Reveal>
      <Reveal delay={0.12}><p className="mt-4 max-w-xl text-lg text-muted">Aberto reads all of this before every run, including when it wakes up on its own. Write it the way you would brief a new teammate.</p></Reveal>

      <div className="mt-12 space-y-8">
        <section>
          <p className="text-[15px] font-medium">Who is writing</p>
          <p className="mb-3 mt-1 text-sm text-muted">Aberto introduces you in a first email with these, so a stranger knows who is asking. Leave any blank and Aberto leaves it out; it never makes one up.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {WHO_FIELDS.map((f) => (
              <div key={f.key} className={f.key === "seller_intro" ? "sm:col-span-2" : undefined}>
                <label htmlFor={f.key} className="mb-1.5 block text-[13px] text-muted">{f.label}</label>
                <Bezel>
                  {status === "loading" ? <div className="h-12 animate-pulse rounded-[inherit] bg-fg/[0.03]" /> : <input id={f.key} value={who[f.key]} onChange={(e) => setWho((w) => ({ ...w, [f.key]: e.target.value }))} placeholder={f.placeholder} maxLength={f.key === "seller_intro" ? 300 : 120} className="block w-full rounded-[inherit] bg-transparent px-5 py-3.5 text-[15px] text-fg outline-none placeholder:text-muted/40 focus-visible:ring-2 focus-visible:ring-hypothesis/60" />}
                </Bezel>
              </div>
            ))}
          </div>
        </section>
        {FIELDS.map((f) => (
          <section key={f.key}>
            <label htmlFor={f.key} className="block text-[15px] font-medium">{f.label}</label>
            <p className="mb-3 mt-1 text-sm text-muted">{f.help}</p>
            <Bezel>
              {status === "loading" ? (
                <div className="h-40 animate-pulse rounded-[inherit] bg-fg/[0.03]" />
              ) : (
                <textarea
                  id={f.key}
                  value={texts[f.key]}
                  onChange={(e) => setTexts((t) => ({ ...t, [f.key]: e.target.value }))}
                  placeholder={f.placeholder}
                  rows={5}
                  className="block min-h-40 w-full resize-y rounded-[inherit] bg-transparent p-5 text-[15px] leading-7 text-fg outline-none placeholder:text-muted/40 focus-visible:ring-2 focus-visible:ring-hypothesis/60"
                />
              )}
            </Bezel>

            {f.key === "playbook_text" ? (
              <div className="mt-5 min-h-16">
                <AnimatePresence initial={false}>
                  {chips.length ? (
                    <motion.div key="chips" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: EASE }}>
                      <p className="mb-3 text-sm text-muted">{extracting ? "Reading your rules…" : "What Aberto asks you before it acts. Tap a rule to switch it."}</p>
                      <ul className="flex flex-wrap gap-2">
                        {chips.map((c, i) => (
                          <Chip key={c.key} index={i} label={c.label} on={c.on} onToggle={() => setChips((cs) => cs.map((x) => (x.key === c.key ? { ...x, on: !x.on } : x)))} />
                        ))}
                      </ul>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            ) : null}
          </section>
        ))}
      </div>

      {notice ? <p role="status" className="mt-6 text-sm text-signal">{notice}</p> : null}

      <div className="mt-10 flex items-center gap-4">
        <PillButton onClick={save} disabled={blank || saving || status === "loading"} icon={savedFlash ? <Check size={16} weight="light" /> : <ArrowRight size={16} weight="light" />}>
          {savedFlash ? "Saved" : saving ? "Saving" : "Save playbook"}
        </PillButton>
        {blank && status === "ready" ? <span className="text-sm text-muted">Fill in what you sell and who you sell to to save.</span> : null}
      </div>
    </div>
  );
}
