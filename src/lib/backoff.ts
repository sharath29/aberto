/** How a provider is retried when it says "slow down" (HTTP 429). Tests shorten the wait; nothing else should change it. */
export interface Backoff {
  /** Retries after the first try, so a call is made at most this many times plus one. */
  retries: number;
  /** The wait before the first retry. Each further retry waits twice as long. */
  baseMs: number;
  /** No single wait is longer than this, whatever the provider asks for. */
  maxMs: number;
  sleep: (ms: number) => Promise<void>;
}

export const newBackoff = (): Backoff => ({ retries: 4, baseMs: 1000, maxMs: 30_000, sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)) });

/** How long the provider asked us to wait (a Retry-After header, in seconds or as a date), in milliseconds, or null when it did not say. */
export function retryAfterMs(res: Response): number | null {
  const raw = res.headers?.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

/**
 * Makes a call, and when the provider answers 429 waits and makes it again, doubling the wait each time (1s, 2s, 4s, 8s) with a little jitter
 * so parallel calls do not all come back together. If the provider says how long to wait, it waits at least that long. Any answer that is
 * not a 429 is returned as it is. When the retries run out, the last 429 is returned together with how many retries were made.
 */
export async function withBackoff(call: () => Promise<Response>, cfg: Backoff): Promise<{ res: Response; retries: number }> {
  for (let attempt = 0; ; attempt++) {
    const res = await call();
    if (res.status !== 429 || attempt >= cfg.retries) return { res, retries: attempt };
    const wait = Math.min(cfg.maxMs, Math.max(cfg.baseMs * 2 ** attempt, retryAfterMs(res) ?? 0)) + Math.random() * cfg.baseMs * 0.25;
    await cfg.sleep(wait);
  }
}
