import { ProviderError } from "./crustdata";

export interface EnrichedEmail {
  email: string;
  status: string;
  /** Where FullEnrich's own profile says the person works now, so a stale address can be flagged. */
  currentCompany?: { name: string | null; domain: string | null } | null;
}

const base = () => process.env.FULLENRICH_BASE_URL ?? "https://app.fullenrich.com";
const INVALID = new Set(["INVALID", "INVALID_DOMAIN"]);
const WORKING = /^(CREATED|IN_PROGRESS|PENDING|RUNNING|STARTED)$/i;
const CREDIT_WORDS = /insufficient credit|no credit|out of credit|not enough credit|quota|payment required|upgrade your plan/i;
const DEFAULT_RATE_LIMIT_WAIT_MS = 65_000;

async function call(path: string, init: RequestInit, fetchImpl: typeof fetch, rateLimitWaitMs: number): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(`${base()}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${process.env.FULLENRICH_API_KEY ?? ""}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(30000),
    });
    if (res.ok) return res.json();
    // After a burst FullEnrich says "try again in 1m". Wait once and retry rather than failing the lookup.
    if (res.status === 429 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, rateLimitWaitMs));
      continue;
    }
    const text = await res.text().catch(() => "");
    if (res.status === 402 || (res.status !== 401 && res.status !== 429 && CREDIT_WORDS.test(text))) throw new ProviderError("fullenrich", "credits exhausted", 402);
    throw new ProviderError("fullenrich", `HTTP ${res.status}`, res.status);
  }
}

/**
 * Looks up a person's work email from their LinkedIn profile. A profile identifies one person exactly;
 * a name and company alone can match someone else. FullEnrich is asynchronous: submit a job, then poll.
 * Returns null when it finds nothing usable. Never guesses an address.
 */
export async function enrichWorkEmail(
  input: { linkedinUrl: string },
  options: { fetchImpl?: typeof fetch; pollMs?: number; timeoutMs?: number; rateLimitWaitMs?: number } = {},
): Promise<EnrichedEmail | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const rateLimitWaitMs = options.rateLimitWaitMs ?? DEFAULT_RATE_LIMIT_WAIT_MS;

  const submitted = await call(
    "/api/v2/contact/enrich/bulk",
    { method: "POST", body: JSON.stringify({ name: "loki", data: [{ linkedin_url: input.linkedinUrl, enrich_fields: ["contact.emails"] }] }) },
    fetchImpl,
    rateLimitWaitMs,
  );
  const id: string | undefined = submitted?.enrichment_id ?? submitted?.id;
  if (!id) throw new ProviderError("fullenrich", "no enrichment id returned");

  const deadline = Date.now() + (options.timeoutMs ?? 180000);
  for (;;) {
    const result = await call(`/api/v2/contact/enrich/bulk/${id}`, { method: "GET" }, fetchImpl, rateLimitWaitMs);
    const status = String(result?.status ?? "");
    if (/CREDIT/i.test(status)) throw new ProviderError("fullenrich", "credits exhausted", 402);
    if (!WORKING.test(status)) {
      if (!/^FINISHED$/i.test(status)) throw new ProviderError("fullenrich", `job ended as ${status || "unknown"}`);
      const item = result?.data?.[0];
      const info = item?.contact_info;
      const candidates = [info?.most_probable_work_email, ...(info?.work_emails ?? [])];
      const usable = candidates.find((candidate: any) => candidate?.email && !INVALID.has(String(candidate.status ?? "").toUpperCase()));
      if (!usable) return null;
      const company = item?.profile?.employment?.current?.company;
      return {
        email: usable.email,
        status: String(usable.status ?? "UNKNOWN").toUpperCase(),
        currentCompany: company ? { name: company.name ?? null, domain: company.domain ?? null } : null,
      };
    }
    if (Date.now() >= deadline) throw new ProviderError("fullenrich", "timed out waiting for the lookup");
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 2000));
  }
}
