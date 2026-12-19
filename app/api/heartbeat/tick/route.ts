import { json } from "@/lib/http";
import { tick } from "@/heartbeat/tick";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  return json(await tick());
}
