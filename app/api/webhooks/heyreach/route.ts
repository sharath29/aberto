import { applyHeyReachEvent } from "@/linkedin/events";
import { env } from "@/lib/env";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** HeyReach calls this when a LinkedIn step really happens. The shared secret rides on the URL it was registered with. */
export async function POST(req: Request) {
  if (!env.heyreachWebhookSecret) return json({ error: "webhook_not_configured" }, 503);
  const secret = new URL(req.url).searchParams.get("secret");
  if (secret !== env.heyreachWebhookSecret) return json({ error: "unauthorized" }, 401);
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  return json(applyHeyReachEvent(payload));
}
