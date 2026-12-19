import { newBackoff, withBackoff, type Backoff } from "@/lib/backoff";
import { ProviderError, type Person } from "./crustdata";

export interface WebResult {
  title: string;
  url: string;
  excerpt: string;
  date: string | null;
}

/** How Exa is retried when it says "slow down". Tests shorten the wait. */
export const exaRetry: Backoff = newBackoff();

/** Posts a search. A rate limit (429) is retried with doubling waits; any other failure is not, and running out of retries fails with the rate-limit error. */
async function post(body: object, fetchImpl: typeof fetch): Promise<any> {
  const { res, retries } = await withBackoff(
    () => fetchImpl("https://api.exa.ai/search", { method: "POST", headers: { "x-api-key": process.env.EXA_API_KEY ?? "", "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) }),
    exaRetry,
  );
  if (res.ok) return res.json();
  throw new ProviderError("exa", res.status === 429 ? `rate limited, still HTTP 429 after ${retries} ${retries === 1 ? "retry" : "retries"}` : `HTTP ${res.status}`, res.status);
}

export async function webSearch(i: { query: string; freshnessDays?: number; numResults?: number }, fetchImpl: typeof fetch = fetch): Promise<WebResult[]> {
  const body: Record<string, unknown> = { query: i.query, numResults: Math.min(i.numResults ?? 5, 8), contents: { text: { maxCharacters: 400 } } };
  if (i.freshnessDays) body.startPublishedDate = new Date(Date.now() - i.freshnessDays * 864e5).toISOString();
  const json = await post(body, fetchImpl);
  return (json.results ?? []).map((r: any) => ({ title: r.title ?? r.url, url: r.url, excerpt: r.text ?? "", date: r.publishedDate ?? null }));
}

export async function peopleSearch(i: { query: string; numResults?: number }, fetchImpl: typeof fetch = fetch): Promise<Person[]> {
  const json = await post({ query: i.query, category: "people", numResults: Math.min(i.numResults ?? 5, 8) }, fetchImpl);
  return (json.results ?? []).map((r: any) => ({
    name: r.entities?.[0]?.properties?.name ?? r.title ?? "Unknown",
    title: null,
    company: null,
    profile_url: r.url ?? null,
    headline: (r.text ?? "").slice(0, 160) || null,
    source: "exa" as const,
  }));
}
