import { normalizeDomain } from "./company";

/** One account from an uploaded file: whichever of name, website and LinkedIn page the row gave us. */
export interface ImportedAccount {
  /** What to call it: the name when the row had one, else read from the website or the LinkedIn page. */
  company: string;
  domain: string | null;
  linkedin_url: string | null;
}

/** The most accounts one upload starts. Anything past it is ignored without a word, so the limit is never shown. */
export const MAX_IMPORT = 10;

/** Splits CSV text into rows of cells: quoted cells, doubled quotes, commas, tabs or semicolons, and either line ending. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", "\t", ";"].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

const HEADERS: Record<string, "name" | "domain" | "website" | "linkedin"> = {
  company: "name", "company name": "name", name: "name", account: "name", "account name": "name", organization: "name", organisation: "name", "organization name": "name",
  domain: "domain", "company domain": "domain", "email domain": "domain",
  website: "website", "company website": "website", url: "website", site: "website", web: "website", "web site": "website", homepage: "website",
  linkedin: "linkedin", "linkedin url": "linkedin", "company linkedin": "linkedin", "company linkedin url": "linkedin", "linkedin company url": "linkedin", "linkedin company": "linkedin", "linkedin profile": "linkedin",
};
const headerOf = (cell: string) => HEADERS[cell.toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim()];

const LINKEDIN_COMPANY = /linkedin\.com\/(?:company|school)\/([^/?#\s]+)/i;
const HOSTLIKE = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;

const titleCase = (s: string) => s.replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** What one cell is: a company's LinkedIn page, a website or domain, or a name. */
function classify(cell: string): { kind: "linkedin" | "domain" | "name"; value: string } | null {
  const v = cell.trim();
  if (!v) return null;
  const li = v.match(LINKEDIN_COMPANY);
  if (li) return { kind: "linkedin", value: `https://www.linkedin.com/company/${li[1]!.toLowerCase()}` };
  if (!/\s/.test(v) && HOSTLIKE.test(v)) return { kind: "domain", value: normalizeDomain(v) };
  return { kind: "name", value: v };
}

/** The company's own name from its website: "acme-corp.io" is "Acme Corp". */
const nameFromDomain = (domain: string) => titleCase(domain.split(".").slice(0, -1).filter((p) => !/^(co|com|org|net|ac|gov)$/.test(p)).pop() ?? domain);
const nameFromLinkedin = (url: string) => titleCase(decodeURIComponent(url.split("/").pop() ?? ""));

/**
 * Reads an uploaded list of accounts, one per row. A header row (company, name, domain, website, LinkedIn url) says which column is which;
 * without one, every cell is recognised by what it looks like. A row needs just one of name, domain, website or LinkedIn page.
 * Rows with nothing usable, and repeats of an account already listed, are counted as skipped.
 */
export function parseAccounts(text: string): { accounts: ImportedAccount[]; skipped: number } {
  const rows = parseCsv(text);
  if (!rows.length) return { accounts: [], skipped: 0 };
  const head = rows[0]!.map(headerOf);
  const hasHeader = head.some(Boolean);
  const body = hasHeader ? rows.slice(1) : rows;

  const accounts: ImportedAccount[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const cells of body) {
    let name = "", domain = "", linkedin = "";
    cells.forEach((cell, i) => {
      const role = hasHeader ? head[i] : undefined;
      if (hasHeader && !role) return;
      const c = classify(cell);
      if (!c) return;
      // A column named for a website may hold a LinkedIn link, and a name column a domain: trust what the value is, not only the header.
      if (c.kind === "linkedin") linkedin ||= c.value;
      else if (c.kind === "domain" && role !== "name") domain ||= c.value;
      else if (c.kind === "domain" && role === "name") name ||= cell.trim();
      else name ||= c.value;
    });
    if (!name && !domain && !linkedin) { skipped++; continue; }
    const company = name || (domain ? nameFromDomain(domain) : nameFromLinkedin(linkedin));
    const key = domain || company.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (!company.trim() || seen.has(key)) { skipped++; continue; }
    seen.add(key);
    accounts.push({ company: company.trim(), domain: domain || null, linkedin_url: linkedin || null });
  }
  return { accounts, skipped };
}
