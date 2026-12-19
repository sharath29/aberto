import { currentUserId, ownedMission } from "@/lib/owner";
import { json } from "@/lib/http";
import { stagedSignal } from "@/demo/fixtures";
import { appendEvent } from "@/store/events";
import { listStakeholders } from "@/store/people";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ missionId: string }> }) {
  const { missionId } = await params;
  const mission = ownedMission(await currentUserId(), missionId);
  if (!mission) return json({ error: "not_found" }, 404);
  // The seller can type what happened, a meeting or anything else; Aberto reads it as news about the account.
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  const typed = typeof body?.text === "string" ? body.text.trim() : "";
  if (typed) {
    if (typed.length > 1000) return json({ error: "too_long" }, 400);
    return json(appendEvent(missionId, "signal.demo", { summary: typed, source: "Reported by the seller", observed_at: new Date().toISOString(), label: "DEMO" }, { isDemo: true }));
  }
  const people = listStakeholders(missionId).filter((s) => !s.is_missing_role);
  const target = [...people].sort((a, b) => b.priority - a.priority)[0];
  const signal = stagedSignal(mission.company, target?.name);
  return json(appendEvent(missionId, "signal.demo", signal, { isDemo: true }));
}
