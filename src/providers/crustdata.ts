import { newBackoff, withBackoff, type Backoff } from "@/lib/backoff";
export interface Person {
  name: string;
  title: string | null;
  company: string | null;
  profile_url: string | null;
  headline: string | null;
  /** The profile photo Crustdata hosts, when it has one. */
  photo_url?: string | null;
  source: "crustdata" | "exa";
}

export class ProviderError extends Error {
  constructor(public provider: string, message: string, public status?: number) {
    super(`${provider}: ${message}`);
  }
}

const CUR = "experience.employment_details.current";

/**
 * Crustdata matches a title filter against the words of a person's title, so the abbreviation a salesperson types ("CEO", "HR") finds nothing
 * when the title is spelled out ("Chief Executive Officer", "Head of People"). Each term is searched together with the other ways it is written.
 */
const TITLE_ALIASES: Record<string, string[]> = {
  ceo: ["Chief Executive", "Founder", "President"],
  "chief executive officer": ["CEO", "Chief Executive", "Founder"],
  cfo: ["Chief Financial", "Finance"],
  coo: ["Chief Operating", "Operations"],
  cto: ["Chief Technology", "Chief Technical", "Engineering"],
  cro: ["Chief Revenue", "Revenue", "Sales"],
  cmo: ["Chief Marketing", "Marketing"],
  cio: ["Chief Information", "Information Technology"],
  finance: ["Financial", "Controller", "Accounting", "Treasur", "FP&A"],
  people: ["Human Resources", "HR", "Talent", "Recruit", "Culture"],
  hr: ["Human Resources", "People", "Talent", "Recruit"],
  "human resources": ["HR", "People", "Talent"],
  legal: ["Counsel", "Compliance", "General Counsel"],
  sales: ["Revenue", "Account Executive", "Business Development"],
  it: ["Information Technology", "Systems", "Infrastructure"],
};

/** The seniority levels Crustdata accepts. Anything else is refused outright (HTTP 400), so what Aberto writes is mapped onto these, and what cannot be is dropped. */
const SENIORITY_LEVELS = ["Entry Level", "Entry Level Manager", "Senior", "Director", "Owner / Partner", "CXO", "Vice President", "In Training", "Experienced Manager", "Strategic"];
const SENIORITY_ALIASES: Record<string, string> = { vp: "Vice President", svp: "Vice President", evp: "Vice President", "vice president": "Vice President", "c-suite": "CXO", "c suite": "CXO", "c-level": "CXO", "c level": "CXO", executive: "CXO", chief: "CXO", founder: "Owner / Partner", owner: "Owner / Partner", partner: "Owner / Partner", manager: "Experienced Manager", head: "Director", lead: "Senior", junior: "Entry Level", intern: "In Training" };

export function normalizeSeniority(levels: string[]): string[] {
  const out = new Set<string>();
  for (const l of levels) {
    const k = l.trim().toLowerCase();
    const exact = SENIORITY_LEVELS.find((x) => x.toLowerCase() === k);
    const mapped = exact ?? SENIORITY_ALIASES[k];
    if (mapped) out.add(mapped);
  }
  return [...out];
}

export function expandTitles(titles: string[]): string[] {
  const out: string[] = [];
  const add = (t: string) => { if (t.trim() && !out.some((x) => x.toLowerCase() === t.trim().toLowerCase())) out.push(t.trim()); };
  for (const t of titles) {
    add(t);
    for (const alias of TITLE_ALIASES[t.trim().toLowerCase()] ?? []) add(alias);
  }
  return out.slice(0, 14);
}

export function buildPersonSearchBody(i: { domain?: string; companyName?: string; titles?: string[]; seniority?: string[]; limit?: number }) {
  const conditions: object[] = [];
  if (i.domain) conditions.push({ field: `${CUR}.company_website_domain`, type: "in", value: [i.domain] });
  else if (i.companyName) conditions.push({ field: `${CUR}.company_name`, type: "(.)", value: i.companyName });
  const levels = normalizeSeniority(i.seniority ?? []);
  if (levels.length) conditions.push({ field: `${CUR}.seniority_level`, type: "in", value: levels });
  if (i.titles?.length) {
    const t = expandTitles(i.titles).map((value) => ({ field: `${CUR}.title`, type: "(.)", value }));
    conditions.push(t.length === 1 ? t[0] : { op: "or", conditions: t });
  }
  return { filters: { op: "and", conditions }, limit: Math.min(i.limit ?? 8, 15), fields: ["basic_profile", "experience", "social_handles"] };
}

export function parsePersonSearchResponse(json: any): Person[] {
  return (json?.profiles ?? []).map((p: any) => ({
    name: p?.basic_profile?.name ?? "Unknown",
    title: p?.basic_profile?.current_title ?? null,
    company: p?.experience?.employment_details?.current?.[0]?.name ?? null,
    profile_url: p?.social_handles?.professional_network_identifier?.profile_url ?? null,
    headline: p?.basic_profile?.headline ?? null,
    photo_url: p?.basic_profile?.profile_picture_permalink ?? null,
    source: "crustdata" as const,
  }));
}

/** How Crustdata is retried when it says "slow down". Tests shorten the wait. */
export const crustdataRetry: Backoff = newBackoff();

async function crustdataPost(path: string, body: object, fetchImpl: typeof fetch): Promise<any> {
  const base = process.env.CRUSTDATA_BASE_URL ?? "https://api.crustdata.com";
  const { res, retries } = await withBackoff(
    () => fetchImpl(`${base}${path}`, { method: "POST", headers: { Authorization: `Bearer ${process.env.CRUSTDATA_API_KEY}`, "x-api-version": "2025-11-01", "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) }),
    crustdataRetry,
  );
  if (!res.ok) throw new ProviderError("crustdata", res.status === 429 ? `rate limited, still HTTP 429 after ${retries} ${retries === 1 ? "retry" : "retries"}` : `HTTP ${res.status}`, res.status);
  return res.json();
}

export async function searchPeople(i: Parameters<typeof buildPersonSearchBody>[0], fetchImpl: typeof fetch = fetch): Promise<Person[]> {
  return parsePersonSearchResponse(await crustdataPost("/person/search", buildPersonSearchBody(i), fetchImpl));
}

/** What a sales rep wants to know about a company before a call, from Crustdata's company data. Every field may be missing. */
export interface CompanyProfile {
  name: string | null;
  domain: string | null;
  website: string | null;
  /** The logo Crustdata hosts, when it has one. Stored on the mission; not sent to the model. */
  logo_url: string | null;
  linkedin_url: string | null;
  description: string | null;
  company_type: string | null;
  year_founded: number | null;
  employee_range: string | null;
  headcount: number | null;
  /** Headcount change over the last twelve months, in percent. */
  headcount_growth_yoy_pct: number | null;
  headquarters: string | null;
  categories: string[];
  /** The largest teams, by headcount, to show where the company puts its people. */
  biggest_teams: { team: string; people: number }[];
  funding: { total_usd: number | null; last_round_type: string | null; last_round_usd: number | null; last_round_date: string | null; investors: string[] } | null;
  revenue_estimate_usd: { low: number; high: number } | null;
}

const COMPANY_FIELDS = ["basic_info", "headcount", "funding", "locations", "taxonomy", "revenue"];

export function buildCompanyEnrichBody(domain: string) {
  return { domains: [domain], fields: COMPANY_FIELDS };
}

const round1 = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

export function parseCompanyEnrichResponse(json: any): CompanyProfile | null {
  const best = (Array.isArray(json) ? json[0]?.matches ?? [] : []).sort((a: any, b: any) => (b?.confidence_score ?? 0) - (a?.confidence_score ?? 0))[0];
  const d = best?.company_data;
  if (!d?.basic_info) return null;
  const b = d.basic_info;
  const h = d.headcount ?? {};
  const f = d.funding ?? {};
  const roles = Object.entries((h.by_role_absolute ?? {}) as Record<string, number>).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([team, people]) => ({ team, people }));
  const est = d.revenue?.estimated;
  const funded = f.total_investment_usd != null || f.last_round_type || (f.investors ?? []).length;
  return {
    name: b.name ?? null,
    domain: b.primary_domain ?? null,
    website: b.website ?? null,
    logo_url: b.logo_permalink ?? null,
    linkedin_url: b.professional_network_url ?? null,
    description: b.description ?? null,
    company_type: b.company_type ?? null,
    year_founded: b.year_founded ?? null,
    employee_range: b.employee_count_range ?? null,
    headcount: typeof h.total === "number" ? h.total : null,
    headcount_growth_yoy_pct: round1(h.growth_percent?.yoy),
    headquarters: d.locations?.headquarters ?? null,
    categories: (d.taxonomy?.categories ?? []).slice(0, 6),
    biggest_teams: roles,
    funding: funded ? { total_usd: f.total_investment_usd ?? null, last_round_type: f.last_round_type ?? null, last_round_usd: f.last_round_amount_usd ?? null, last_round_date: f.last_fundraise_date ?? null, investors: (f.investors ?? []).slice(0, 5) } : null,
    revenue_estimate_usd: est?.lower_bound_usd != null && est?.upper_bound_usd != null ? { low: est.lower_bound_usd, high: est.upper_bound_usd } : null,
  };
}

/** Looks a company up by its website. Returns null when Crustdata has no match. */
export async function enrichCompany(i: { domain: string }, fetchImpl: typeof fetch = fetch): Promise<CompanyProfile | null> {
  return parseCompanyEnrichResponse(await crustdataPost("/company/enrich", buildCompanyEnrichBody(i.domain), fetchImpl));
}
