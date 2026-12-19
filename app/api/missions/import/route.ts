import { currentUserId } from "@/lib/owner";
import { runMission } from "@/agent/runner";
import { MAX_IMPORT, parseAccounts, type ImportedAccount } from "@/lib/accounts-csv";
import { json } from "@/lib/http";
import { appendEvent } from "@/store/events";
import { createMission } from "@/store/missions";
import { getProfile, profileIsEmpty } from "@/store/seller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 1_000_000;
/** How many missions Aberto starts working at once. The rest wait their turn, so a big upload does not hit the model all at the same moment. */
const AT_ONCE = 3;

/** Starts each mission's first run, a few at a time, in the background. */
function startGently(ids: string[]): void {
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      await runMission(id, { kind: "start" }).catch((e) => appendEvent(id, "run.failed", { message: String(e?.message ?? e) }));
    }
  };
  for (let i = 0; i < Math.min(AT_ONCE, queue.length); i++) void worker();
}

const goalFor = (a: ImportedAccount) => `Break into ${a.company}${a.linkedin_url ? ` (company LinkedIn page: ${a.linkedin_url})` : ""}`;

/** The seller uploads a CSV of accounts, one per row, and Aberto starts a mission for each. */
export async function POST(req: Request) {
  const user = await currentUserId();
  if (profileIsEmpty(getProfile(user))) return json({ error: "profile_empty" }, 409);
  let text: string;
  try {
    const file = (await req.formData()).get("file");
    if (!(file instanceof File)) return json({ error: "no_file" }, 400);
    if (file.size > MAX_BYTES) return json({ error: "file_too_large" }, 413);
    text = await file.text();
  } catch {
    return json({ error: "no_file" }, 400);
  }
  const { accounts, skipped } = parseAccounts(text);
  if (!accounts.length) return json({ error: "no_accounts" }, 400);
  const started = accounts.slice(0, MAX_IMPORT).map((a) => {
    const m = createMission({ company: a.company, goal: goalFor(a), domain: a.domain, user_id: user });
    return { id: m.id, company: m.company };
  });
  startGently(started.map((m) => m.id));
  return json({ started, skipped });
}
