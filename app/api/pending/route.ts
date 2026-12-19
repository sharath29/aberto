import { currentUserId } from "@/lib/owner";
import { applyEvent, initialView } from "@/lib/mission-state";
import { json } from "@/lib/http";
import { pendingItems } from "@/lib/pending";
import { listEventsAfter } from "@/store/events";
import { listMissions } from "@/store/missions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Everything waiting on the seller across every open mission, grouped by account. Missions with nothing waiting are left out. */
export async function GET() {
  const groups = listMissions(await currentUserId())
    .map((mission) => {
      const view = listEventsAfter(mission.id, 0).reduce(applyEvent, initialView({ mission }));
      return { mission: { id: mission.id, company: mission.company, logo_url: mission.logo_url ?? null, status: view.status }, items: pendingItems(view) };
    })
    .filter((g) => g.items.length > 0);
  return json({ total: groups.reduce((n, g) => n + g.items.length, 0), groups });
}
