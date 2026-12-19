import { getDb } from "@/store/db";
import { env } from "@/lib/env";
import { tailEvents } from "./feed";
import { runOutboxOnce, type OutboxDeps, type OutboxReport } from "./outbox";

const g = globalThis as unknown as { __lokiGraphWorker?: NodeJS.Timeout };

/** How often the outbox is looked at. Each pass is a few cheap queries when nothing is waiting. */
const POLL_MS = 2000;
/** Finished jobs are kept this long so the backfill does not send them again, then dropped. */
const KEEP_DONE_DAYS = 14;

/** One turn of the worker: pick up new replies and chat, then send what is due. */
export async function pumpGraph(deps: OutboxDeps = {}): Promise<OutboxReport> {
  try {
    tailEvents(deps.now?.());
  } catch (e) {
    console.error("could not read new events for the graph", e);
  }
  return runOutboxOnce(deps);
}

/** Starts the loop that sends the outbox to Graphiti. Safe to call twice. Does nothing while GRAPHITI_URL is unset. */
export function startGraphWorker(): void {
  if (g.__lokiGraphWorker || !env.graphitiUrl) return;
  try {
    getDb().prepare("DELETE FROM graph_outbox WHERE state='done' AND done_at<?").run(new Date(Date.now() - KEEP_DONE_DAYS * 86_400_000).toISOString());
  } catch (e) {
    console.error("could not tidy the graph outbox", e);
  }
  // Passes may overlap: a slow episode must not hold up other missions, and the outbox keeps one job in flight per mission by itself.
  g.__lokiGraphWorker = setInterval(() => {
    pumpGraph().catch((e) => console.error("graph worker pass failed", e));
  }, POLL_MS);
}
