import { currentUserId, ownedMission } from "@/lib/owner";
import { listEventsAfter, subscribe } from "@/store/events";
import type { IdParams } from "@/lib/http";
import type { LokiEvent } from "@/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: IdParams) {
  const { id } = await params;
  if (!ownedMission(await currentUserId(), id)) return Response.json({ error: "not_found" }, { status: 404 });
  const url = new URL(req.url);
  const after = Number(req.headers.get("last-event-id") ?? url.searchParams.get("after") ?? 0) || 0;
  // A proxy that holds a stream back until it ends (a Cloudflare quick tunnel does) never delivers it. The page falls back to asking for what is new.
  if (url.searchParams.get("once")) return Response.json({ events: listEventsAfter(id, after) });
  const encoder = new TextEncoder();
  let off: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream({
    start(controller) {
      let last = after;
      const send = (e: LokiEvent) => {
        if (e.seq <= last) return;
        last = e.seq;
        controller.enqueue(encoder.encode(`id: ${e.seq}\nevent: loki\ndata: ${JSON.stringify(e)}\n\n`));
      };
      const buffer: LokiEvent[] = [];
      let replaying = true;
      off = subscribe(id, (e) => (replaying ? buffer.push(e) : send(e)));
      for (const e of listEventsAfter(id, after)) send(e);
      replaying = false;
      for (const e of buffer) send(e);
      // Poll the table as well as listening to the in-process bus, so events written by another process still arrive.
      let ticks = 0;
      timer = setInterval(() => {
        for (const e of listEventsAfter(id, last)) send(e);
        if (++ticks % 15 === 0) controller.enqueue(encoder.encode(": keepalive\n\n"));
      }, 1000);
      req.signal.addEventListener("abort", () => {
        off?.();
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      off?.();
      clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
