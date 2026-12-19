import { env } from "@/lib/env";
import { reconcileInterruptedMissions } from "./recover";
import { tick } from "./tick";

const g = globalThis as unknown as { __lokiHeartbeat?: NodeJS.Timeout };

export function startHeartbeat(): void {
  if (g.__lokiHeartbeat) return;
  try {
    reconcileInterruptedMissions();
  } catch (e) {
    console.error("could not reconcile interrupted missions", e);
  }
  let busy = false;
  g.__lokiHeartbeat = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick();
    } catch (e) {
      console.error("heartbeat tick failed", e);
    } finally {
      busy = false;
    }
  }, env.heartbeatSeconds * 1000);
}
