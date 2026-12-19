/* Feeds the knowledge graph with what existing missions already know, then sends the outbox once.
   Usage: GRAPHITI_URL=http://localhost:8100 npx tsx scripts/graph-backfill.ts [missionId]   (honours LOKI_DB_PATH) */
import { env } from "../src/lib/env";
import { backfillMissions } from "../src/graph/backfill";
import { countOutbox, runOutboxOnce } from "../src/graph/outbox";

async function main() {
  if (!env.graphitiUrl) {
    console.error("GRAPHITI_URL is not set, so there is no graph to feed. Set it (for example http://localhost:8100) and run this again.");
    process.exit(1);
  }
  const missionId = process.argv[2];
  const { missions, queued } = backfillMissions(missionId);
  if (missionId && !missions) {
    console.error(`No mission ${missionId} in ${env.dbPath}.`);
    process.exit(1);
  }
  console.log(`${missions} mission${missions === 1 ? "" : "s"}: ${queued} new job${queued === 1 ? "" : "s"} queued.`);

  // Send until nothing is due. A job that fails waits out its backoff, so it stops the pass for its mission and the worker retries it later.
  let sent = 0;
  let failed = 0;
  for (;;) {
    const report = await runOutboxOnce();
    sent += report.done;
    failed += report.failed;
    if (!report.done && !report.failed) break;
  }
  const left = countOutbox(missionId);
  console.log(`Sent ${sent}. Given up on ${failed}. Still waiting to be retried: ${left.queued}.`);
  if (left.queued) console.log("The app's graph worker sends those on its own while the app runs.");
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
