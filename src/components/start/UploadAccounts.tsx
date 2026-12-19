"use client";

import { useRef, useState } from "react";
import { Paperclip } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";

const ERRORS: Record<string, string> = {
  profile_empty: "Write your playbook first so Aberto knows how you sell.",
  no_accounts: "That file has no accounts Aberto can read. Each row needs a company name, domain, website or company LinkedIn page.",
  file_too_large: "That file is too large.",
};

export interface UploadNote { text: string; bad: boolean }

/** Uploads a CSV of accounts, one per row. Aberto starts a mission for each. */
export function useAccountsUpload(onImported: () => void) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<UploadNote | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setNote(null);
    const form = new FormData();
    form.set("file", file);
    try {
      const res = await fetch("/api/missions/import", { method: "POST", body: form });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        const n = (j.started as unknown[]).length;
        setNote({ text: `Aberto is starting ${n} ${n === 1 ? "account" : "accounts"}.${j.skipped ? ` ${j.skipped} ${j.skipped === 1 ? "row was" : "rows were"} skipped.` : ""}`, bad: false });
        onImported();
      } else setNote({ text: ERRORS[j.error] ?? "That upload did not go through. Try again.", bad: true });
    } catch {
      setNote({ text: "Could not reach the server.", bad: true });
    }
    setBusy(false);
  }
  return { busy, note, upload };
}

/** The attachment pin on the start box. Choosing a CSV of accounts starts a mission for each row. */
export function AttachAccounts({ busy, disabled, onFile }: { busy: boolean; disabled?: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} id="accounts-file" type="file" accept=".csv,text/csv,text/plain" tabIndex={-1} className="sr-only" disabled={disabled || busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
      <button type="button" onClick={() => input.current?.click()} disabled={disabled || busy} aria-label="Attach a CSV of accounts" title="Attach a CSV of accounts: one per row, with a company name, domain, website or company LinkedIn page" className={cn("grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors duration-300 hover:bg-fg/[0.06] hover:text-fg disabled:opacity-40", busy && "animate-pulse")}>
        <Paperclip size={19} weight="light" />
      </button>
    </>
  );
}
