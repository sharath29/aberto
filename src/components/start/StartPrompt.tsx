"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import { Bezel } from "@/components/ui/Bezel";
import { PillButton } from "@/components/ui/PillButton";
import { Reveal } from "@/components/ui/Reveal";
import type { Mission } from "@/types";
import { EarlierMissions } from "./EarlierMissions";
import { MapSketch } from "./MapSketch";
import { AttachAccounts, useAccountsUpload } from "./UploadAccounts";

interface Profile { products_text: string; icp_text: string; playbook_text: string }

export function StartPrompt() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [company, setCompany] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [refresh, setRefresh] = useState(0);
  const accounts = useAccountsUpload(() => setRefresh((n) => n + 1));
  useEffect(() => {
    void (async () => {
      const [p, m] = await Promise.all([fetch("/api/profile").then((r) => r.json()), fetch("/api/missions").then((r) => r.json())]);
      setProfile(p);
      setMissions(m);
    })();
  }, [refresh]);

  const ready = profile && profile.products_text.trim() && profile.icp_text.trim();

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!company.trim()) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/missions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ company }) });
    if (res.ok) {
      const m = await res.json();
      router.push(`/missions/${m.id}`);
      return;
    }
    const j = await res.json().catch(() => ({}));
    setError(j.error === "profile_empty" ? "Write your playbook first so Aberto knows how you sell." : "Aberto could not start that mission. Try again.");
    setBusy(false);
  }

  return (
    <div className="relative">
      <MapSketch className="pointer-events-none absolute -right-[27rem] -top-24 hidden w-[34rem] opacity-60 xl:block" />
      <div className="relative">
        {profile && !ready ? (
          <div className="max-w-xl pt-6">
            <Reveal><h1 className="max-w-lg font-serif text-5xl leading-[1.05] sm:text-6xl">Aberto needs to know how you sell first.</h1></Reveal>
            <Reveal delay={0.12}><p className="mt-4 text-lg text-muted">Write what you sell, who you sell to, and how you work. Aberto reads it before every move it makes.</p></Reveal>
            <Reveal delay={0.24}>
              <Link href="/playbook" className="mt-8 inline-block">
                <PillButton icon={<ArrowRight size={16} weight="light" />}>Write your playbook</PillButton>
              </Link>
            </Reveal>
          </div>
        ) : (
          <div className="max-w-2xl pt-10">
            <Reveal><h1 className="font-serif text-5xl leading-[1.05] sm:text-7xl">Who do you want to break into?</h1></Reveal>
            <Reveal delay={0.12}>{profile ? <p className="mt-5 line-clamp-2 max-w-lg text-muted">Selling: {profile.products_text}</p> : <div className="mt-5 h-6 w-80 animate-pulse rounded bg-fg/[0.05]" />}</Reveal>
            <Reveal delay={0.24}><form onSubmit={start} className="mt-10">
              <Bezel className="rounded-full transition-shadow duration-300 focus-within:ring-hypothesis/50" innerClassName="rounded-full">
                <div className="flex items-center gap-2 p-2 pl-6">
                  <label htmlFor="company" className="sr-only">Company name</label>
                  <input id="company" autoFocus value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company name, like Stripe" className="min-w-0 flex-1 bg-transparent text-lg text-fg outline-none focus-visible:outline-none placeholder:text-muted/50" />
                  <AttachAccounts busy={accounts.busy} disabled={!profile} onFile={(f) => void accounts.upload(f)} />
                  <PillButton type="submit" disabled={!company.trim() || busy || !profile} icon={<ArrowRight size={16} weight="light" />}>
                    {busy ? "Starting" : "Start mission"}
                  </PillButton>
                </div>
              </Bezel>
              {error ? <p role="alert" className="mt-3 text-sm text-blocker">{error}</p> : accounts.busy ? <p role="status" className="mt-3 text-sm text-muted">Reading your file…</p> : accounts.note ? <p role={accounts.note.bad ? "alert" : "status"} className={`mt-3 text-sm ${accounts.note.bad ? "text-blocker" : "text-hypothesis"}`}>{accounts.note.text}</p> : <p className="mt-3 text-sm text-muted">{company.trim() ? "Aberto will research the account and ask before anything goes out." : "Type a company to begin."}</p>}
            </form></Reveal>
          </div>
        )}

        {missions.length ? (
          <Reveal delay={0.5} className="mt-20 max-w-2xl">
            <EarlierMissions missions={missions} onRemoved={(id) => setMissions((ms) => ms.filter((m) => m.id !== id))} />
          </Reveal>
        ) : null}
      </div>
    </div>
  );
}
