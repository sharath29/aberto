import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCompanyEnrichBody, buildPersonSearchBody, crustdataRetry, expandTitles, normalizeSeniority, enrichCompany, parseCompanyEnrichResponse, parsePersonSearchResponse, searchPeople, ProviderError } from "@/providers/crustdata";
import { exaRetry, peopleSearch, webSearch } from "@/providers/exa";
import { emailTransportReady, sendTestEmail } from "@/providers/nylas";
import { enrichWorkEmail } from "@/providers/fullenrich";

const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
const fail = (status: number) => (async () => new Response("nope", { status })) as unknown as typeof fetch;

describe("crustdata", () => {
  it("builds a domain + seniority + title filter tree", () => {
    const b = buildPersonSearchBody({ domain: "stripe.com", seniority: ["Director"], titles: ["engineering", "platform"], limit: 5 }) as any;
    expect(b.limit).toBe(5);
    const conds = b.filters.conditions;
    expect(conds[0]).toEqual({ field: "experience.employment_details.current.company_website_domain", type: "in", value: ["stripe.com"] });
    expect(conds[1]).toEqual({ field: "experience.employment_details.current.seniority_level", type: "in", value: ["Director"] });
    expect(conds[2].op).toBe("or");
    expect(conds[2].conditions[0]).toEqual({ field: "experience.employment_details.current.title", type: "(.)", value: "engineering" });
  });
  it("falls back to company name when no domain", () => {
    const b = buildPersonSearchBody({ companyName: "Acme" }) as any;
    expect(JSON.stringify(b.filters)).toContain("current.company_name");
  });
  it("parses profiles into people", () => {
    const people = parsePersonSearchResponse({ profiles: [{ basic_profile: { name: "Jim K", current_title: "Head of Eng", headline: "Head of Eng at Stripe" }, experience: { employment_details: { current: [{ name: "Stripe" }] } }, social_handles: { professional_network_identifier: { profile_url: "https://linkedin.com/in/jim" } } }] });
    expect(people).toEqual([{ name: "Jim K", title: "Head of Eng", company: "Stripe", profile_url: "https://linkedin.com/in/jim", headline: "Head of Eng at Stripe", photo_url: null, source: "crustdata" }]);
  });
  it("keeps the profile photo Crustdata hosts, and nothing when there is none", () => {
    const [withPhoto, without] = parsePersonSearchResponse({ profiles: [{ basic_profile: { name: "A B", profile_picture_permalink: "https://crustdata-media.s3.us-east-2.amazonaws.com/person/a.jpg" } }, { basic_profile: { name: "C D" } }] });
    expect(withPhoto.photo_url).toBe("https://crustdata-media.s3.us-east-2.amazonaws.com/person/a.jpg");
    expect(without.photo_url).toBeNull();
  });
  it("tolerates an empty response", () => {
    expect(parsePersonSearchResponse({})).toEqual([]);
  });
  it("turns a 4xx into a ProviderError", async () => {
    await expect(searchPeople({ domain: "x.com" }, fail(401))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("exa", () => {
  it("maps results and surfaces a 402 as a ProviderError", async () => {
    const r = await webSearch({ query: "q" }, ok({ results: [{ title: "T", url: "https://u", text: "body", publishedDate: "2026-09-01" }] }));
    expect(r).toEqual([{ title: "T", url: "https://u", excerpt: "body", date: "2026-09-01" }]);
    await expect(webSearch({ query: "q" }, fail(402))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("nylas", () => {
  it("is not ready without grant and inbox", () => {
    delete process.env.NYLAS_GRANT_ID;
    delete process.env.LOKI_TEST_INBOX;
    expect(emailTransportReady()).toBe(false);
  });
  it("always sends to the test inbox, never the prospect, and tags the subject", async () => {
    process.env.NYLAS_API_KEY = "k";
    process.env.NYLAS_GRANT_ID = "g";
    process.env.LOKI_TEST_INBOX = "me@example.com";
    let sent: any;
    const f = (async (_u: string, init: any) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ data: { id: "m1" } }), { status: 200 }); }) as unknown as typeof fetch;
    const out = await sendTestEmail({ subject: "Hello", body: "b", recipientName: "Ada Lee" }, f);
    expect(sent.to).toEqual([{ email: "me@example.com" }]);
    expect(sent.subject).toBe("[Aberto test → Ada Lee] Hello");
    expect(out).toEqual({ provider_id: "m1", sent_to: "me@example.com" });
  });

  it("keeps line breaks and escapes markup so the email body reads as written", async () => {
    process.env.NYLAS_API_KEY = "k";
    process.env.NYLAS_GRANT_ID = "g";
    process.env.LOKI_TEST_INBOX = "me@example.com";
    let sent: any;
    const f = (async (_u: string, init: any) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ data: { id: "m1" } }), { status: 200 }); }) as unknown as typeof fetch;
    await sendTestEmail({ subject: "S", body: "Hi Ada,\n\nSee <b>this</b> & that", recipientName: "Ada" }, f);
    expect(sent.body).toBe("Hi Ada,<br><br>See &lt;b&gt;this&lt;/b&gt; &amp; that");
  });
  it("tells the reader who the message was meant for when the real address is known", async () => {
    process.env.NYLAS_API_KEY = "k";
    process.env.NYLAS_GRANT_ID = "g";
    process.env.LOKI_TEST_INBOX = "me@example.com";
    let sent: any;
    const f = (async (_u: string, init: any) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ data: { id: "m1" } }), { status: 200 }); }) as unknown as typeof fetch;
    await sendTestEmail({ subject: "S", body: "Hello", recipientName: "Ada", intendedEmail: "ada@acme.com" }, f);
    expect(sent.body).toContain("Intended recipient: Ada &lt;ada@acme.com&gt;");
    expect(sent.to).toEqual([{ email: "me@example.com" }]);
  });
});

describe("fullenrich", () => {
  process.env.FULLENRICH_API_KEY = "k";
  const finished = (contact_info: unknown) => ({ id: "j1", status: "FINISHED", data: [{ contact_info }] });
  /** Plays back one response per call: the submit, then each poll. */
  const script = (...replies: Array<{ status: number; body?: unknown }>) => {
    const calls: Array<{ url: string; init?: any }> = [];
    let i = 0;
    const f = (async (url: string, init?: any) => {
      calls.push({ url, init });
      const r = replies[Math.min(i++, replies.length - 1)];
      return new Response(JSON.stringify(r.body ?? {}), { status: r.status });
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  const submit = { status: 200, body: { enrichment_id: "j1" } };
  const fast = { pollMs: 0, timeoutMs: 2000 };

  it("submits only the LinkedIn profile, polls until finished, and returns the best usable work email", async () => {
    const { f, calls } = script(submit, { status: 200, body: { status: "IN_PROGRESS" } }, { status: 200, body: finished({ most_probable_work_email: { email: "ada@acme.com", status: "HIGH_PROBABILITY" }, work_emails: [] }) });
    const out = await enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, ...fast });
    expect(out).toMatchObject({ email: "ada@acme.com", status: "HIGH_PROBABILITY" });
    expect(JSON.parse(calls[0].init.body).data).toEqual([{ linkedin_url: "https://linkedin.com/in/ada", enrich_fields: ["contact.emails"] }]);
    expect(calls[0].url).toContain("/api/v2/contact/enrich/bulk");
    expect(calls[1].url).toContain("/api/v2/contact/enrich/bulk/j1");
  });
  it("reports where FullEnrich says the person works now", async () => {
    const reply = { status: 200, body: { status: "FINISHED", data: [{ contact_info: { most_probable_work_email: { email: "ada@old.com", status: "DELIVERABLE" } }, profile: { employment: { current: { title: "AE", company: { name: "NewCo", domain: "newco.com" } } } } }] } };
    const { f } = script(submit, reply);
    expect(await enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, ...fast })).toEqual({ email: "ada@old.com", status: "DELIVERABLE", currentCompany: { name: "NewCo", domain: "newco.com" } });
  });
  it("waits and retries once when rate-limited, then succeeds", async () => {
    const { f, calls } = script({ status: 429, body: { code: "error.rate.limit", message: "Try again in 1m" } }, submit, { status: 200, body: finished({ work_emails: [] }) });
    expect(await enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, ...fast, rateLimitWaitMs: 0 })).toBeNull();
    expect(calls).toHaveLength(3);
  });
  it("gives up with status 429 if it is still rate-limited after the retry", async () => {
    const { f } = script({ status: 429 });
    await expect(enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, ...fast, rateLimitWaitMs: 0 })).rejects.toMatchObject({ status: 429 });
  });
  it("skips invalid addresses and falls back to the next usable work email", async () => {
    const { f } = script(submit, { status: 200, body: finished({ most_probable_work_email: { email: "bad@acme.com", status: "INVALID" }, work_emails: [{ email: "bad@acme.com", status: "INVALID" }, { email: "ada@acme.com", status: "CATCH_ALL" }] }) });
    expect(await enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, ...fast })).toMatchObject({ email: "ada@acme.com", status: "CATCH_ALL" });
  });
  it("returns null when nothing usable is found", async () => {
    const { f } = script(submit, { status: 200, body: finished({ work_emails: [] }) });
    expect(await enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, ...fast })).toBeNull();
  });
  it("reports exhausted credits as a ProviderError with status 402", async () => {
    const { f } = script({ status: 402, body: { error: "insufficient credits" } });
    await expect(enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, ...fast })).rejects.toMatchObject({ status: 402 });
  });
  it("gives up with a ProviderError when the job never finishes", async () => {
    const { f } = script(submit, { status: 200, body: { status: "IN_PROGRESS" } });
    await expect(enrichWorkEmail({ linkedinUrl: "https://linkedin.com/in/ada" }, { fetchImpl: f, pollMs: 0, timeoutMs: 30 })).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("crustdata company enrichment", () => {
  const response = [{ matched_on: "ketch.com", match_type: "domain", matches: [
    { confidence_score: 0.4, company_data: { basic_info: { name: "Ketchikan Daily", primary_domain: "ketch.news" } } },
    { confidence_score: 1.0, company_data: {
      basic_info: { name: "Ketch", primary_domain: "ketch.com", website: "https://www.ketch.com/", logo_permalink: "https://crustdata-media.s3.example/company/abc", description: "Responsible data use.", company_type: "Privately Held", year_founded: 2020, employee_count_range: "51-200", professional_network_url: "https://www.linkedin.com/company/ketchdigital" },
      headcount: { total: 108, growth_percent: { yoy: 31.70731707317073 }, by_role_absolute: { Sales: 24, Engineering: 32, Support: 8, Legal: 2, Operations: 7 } },
      funding: { total_investment_usd: 43000000, last_round_type: "series_a", last_round_amount_usd: 20000000, last_fundraise_date: "2021-09-17", investors: ["Acrew Capital", "CRV"] },
      locations: { headquarters: "San Francisco, California, United States" },
      taxonomy: { categories: ["Compliance", "Privacy", "Software"] },
      revenue: { estimated: { lower_bound_usd: 10000000, upper_bound_usd: 20000000 } },
    } },
  ] }];

  it("asks for one company by its website, with the fields a rep cares about", () => {
    expect(buildCompanyEnrichBody("ketch.com")).toEqual({ domains: ["ketch.com"], fields: ["basic_info", "headcount", "funding", "locations", "taxonomy", "revenue"] });
  });
  it("takes the best match and keeps the logo, size, growth, funding, location and biggest teams", () => {
    expect(parseCompanyEnrichResponse(response)).toMatchObject({
      name: "Ketch", domain: "ketch.com", logo_url: "https://crustdata-media.s3.example/company/abc", employee_range: "51-200", headcount: 108, headcount_growth_yoy_pct: 31.7, headquarters: "San Francisco, California, United States",
      biggest_teams: [{ team: "Engineering", people: 32 }, { team: "Sales", people: 24 }, { team: "Support", people: 8 }, { team: "Operations", people: 7 }],
      funding: { total_usd: 43000000, last_round_type: "series_a", investors: ["Acrew Capital", "CRV"] }, revenue_estimate_usd: { low: 10000000, high: 20000000 },
    });
  });
  it("copes with a company that has little data, and with no match at all", () => {
    expect(parseCompanyEnrichResponse([{ matches: [{ confidence_score: 1, company_data: { basic_info: { name: "Tiny" } } }] }])).toMatchObject({ name: "Tiny", logo_url: null, headcount: null, funding: null, revenue_estimate_usd: null, categories: [], biggest_teams: [] });
    expect(parseCompanyEnrichResponse([{ matches: [] }])).toBeNull();
    expect(parseCompanyEnrichResponse({})).toBeNull();
  });
  it("posts to the company endpoint, and reports a failure as a provider error", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(response), { status: 200 }); }) as unknown as typeof fetch;
    expect((await enrichCompany({ domain: "ketch.com" }, fetchImpl))?.name).toBe("Ketch");
    expect(calls[0].url).toMatch(/\/company\/enrich$/);
    await expect(enrichCompany({ domain: "ketch.com" }, fail(500))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("exa rate limiting", () => {
  const rateLimited = (headers: Record<string, string> = {}) => new Response("slow down", { status: 429, headers });
  const hit = { results: [{ title: "T", url: "https://u", text: "e", publishedDate: null }] };
  const original = { ...exaRetry };
  let waits: number[];
  beforeEach(() => { waits = []; exaRetry.sleep = async (ms: number) => { waits.push(ms); }; });
  afterEach(() => Object.assign(exaRetry, original));
  const sequence = (...responses: Response[]) => { const calls = { n: 0 }; const f = (async () => responses[Math.min(calls.n++, responses.length - 1)]!.clone()) as unknown as typeof fetch; return { f, calls }; };

  it("waits and tries again when Exa says it is rate limited, doubling the wait each time", async () => {
    const { f, calls } = sequence(rateLimited(), rateLimited(), rateLimited(), new Response(JSON.stringify(hit), { status: 200 }));
    const out = await webSearch({ query: "q" }, f);
    expect(out[0].url).toBe("https://u");
    expect(calls.n).toBe(4);
    expect(waits).toHaveLength(3);
    // 1s, 2s, 4s, each plus up to a quarter of a second of jitter.
    [1000, 2000, 4000].forEach((base, i) => { expect(waits[i]).toBeGreaterThanOrEqual(base); expect(waits[i]).toBeLessThan(base + 251); });
  });
  it("waits at least as long as Exa asks, but never more than the cap", async () => {
    const { f } = sequence(rateLimited({ "retry-after": "6" }), rateLimited({ "retry-after": "600" }), new Response(JSON.stringify(hit), { status: 200 }));
    await webSearch({ query: "q" }, f);
    expect(waits[0]).toBeGreaterThanOrEqual(6000);
    expect(waits[1]).toBeGreaterThanOrEqual(30_000);
    expect(waits[1]).toBeLessThan(30_251);
  });
  it("gives up after the last retry with the rate-limit error, and does not retry other failures", async () => {
    const limited = sequence(rateLimited());
    await expect(peopleSearch({ query: "q" }, limited.f)).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/rate limited.*4 retries/) });
    expect(limited.calls.n).toBe(5);
    expect(waits).toHaveLength(4);
    waits = [];
    const broken = sequence(new Response("no", { status: 500 }));
    await expect(webSearch({ query: "q" }, broken.f)).rejects.toMatchObject({ status: 500 });
    expect(broken.calls.n).toBe(1);
    expect(waits).toEqual([]);
  });
});

describe("crustdata title and seniority filters", () => {
  it("searches the spelled-out forms of an abbreviation too, without repeating anything", () => {
    expect(expandTitles(["CEO", "finance", "ceo"])).toEqual(["CEO", "Chief Executive", "Founder", "President", "finance", "Financial", "Controller", "Accounting", "Treasur", "FP&A"]);
    expect(expandTitles(["platform"])).toEqual(["platform"]);
    const body = buildPersonSearchBody({ domain: "ketch.com", titles: ["HR"] });
    const or = (body.filters.conditions[1] as any).conditions.map((c: any) => c.value);
    expect(or).toEqual(["HR", "Human Resources", "People", "Talent", "Recruit"]);
  });
  it("maps the words Aberto uses for seniority onto the levels Crustdata accepts, and drops what cannot be mapped", () => {
    expect(normalizeSeniority(["VP", "c-suite", "Director", "cxo", "nonsense"])).toEqual(["Vice President", "CXO", "Director"]);
    expect(buildPersonSearchBody({ domain: "a.com", seniority: ["nonsense"] }).filters.conditions).toHaveLength(1);
  });
});

describe("crustdata rate limiting", () => {
  const original = { ...crustdataRetry };
  let waits: number[];
  beforeEach(() => { waits = []; crustdataRetry.sleep = async (ms: number) => { waits.push(ms); }; });
  afterEach(() => Object.assign(crustdataRetry, original));
  const answers = (...r: Response[]) => { let n = 0; return { f: (async () => r[Math.min(n++, r.length - 1)]!.clone()) as unknown as typeof fetch, calls: () => n }; };

  it("waits and tries again on a 429, doubling the wait, for people and for companies", async () => {
    const limited = () => new Response("slow down", { status: 429 });
    const people = answers(limited(), limited(), new Response(JSON.stringify({ profiles: [{ basic_profile: { name: "Ada" } }] }), { status: 200 }));
    expect((await searchPeople({ domain: "ketch.com" }, people.f)).map((p) => p.name)).toEqual(["Ada"]);
    expect(people.calls()).toBe(3);
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBeGreaterThanOrEqual(1000);
    expect(waits[1]).toBeGreaterThanOrEqual(2000);
    const company = answers(limited(), new Response(JSON.stringify([{ matches: [{ confidence_score: 1, company_data: { basic_info: { name: "Ketch" } } }] }]), { status: 200 }));
    expect((await enrichCompany({ domain: "ketch.com" }, company.f))?.name).toBe("Ketch");
  });
  it("gives up with an error that says it was rate limited, not that it found nothing", async () => {
    const stuck = answers(new Response("slow down", { status: 429 }));
    await expect(searchPeople({ domain: "ketch.com" }, stuck.f)).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/rate limited.*4 retries/) });
    expect(stuck.calls()).toBe(5);
  });
});
