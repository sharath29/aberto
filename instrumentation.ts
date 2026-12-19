export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startHeartbeat } = await import("./src/heartbeat/start");
    startHeartbeat();
    const { startGraphWorker } = await import("./src/graph/worker");
    startGraphWorker();
  }
}
