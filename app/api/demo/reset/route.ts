import { currentUserId } from "@/lib/owner";
import { json } from "@/lib/http";
import { resetDemo } from "@/store/reset";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  await resetDemo(await currentUserId());
  return json({ ok: true });
}
