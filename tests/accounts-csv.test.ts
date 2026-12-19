import { describe, expect, it } from "vitest";
import { MAX_IMPORT, parseAccounts, parseCsv } from "@/lib/accounts-csv";

describe("parseCsv", () => {
  it("reads quoted cells, doubled quotes, both line endings, a BOM and blank lines", () => {
    expect(parseCsv('﻿name,notes\r\n"Acme, Inc","says ""hi"""\n\n"Beta",x\r\n')).toEqual([["name", "notes"], ["Acme, Inc", 'says "hi"'], ["Beta", "x"]]);
  });
  it("copes with tabs and semicolons", () => {
    expect(parseCsv("a\tb\nc\td")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseCsv("a;b\nc;d")).toEqual([["a", "b"], ["c", "d"]]);
  });
});

describe("parseAccounts", () => {
  it("uses the header to tell name, domain, website and LinkedIn page apart", () => {
    const { accounts } = parseAccounts("Company Name,Website,LinkedIn URL\nKetch,https://www.ketch.com/about,https://www.linkedin.com/company/ketchdigital/\n");
    expect(accounts).toEqual([{ company: "Ketch", domain: "ketch.com", linkedin_url: "https://www.linkedin.com/company/ketchdigital" }]);
  });
  it("needs only one of the four, and reads a name from a website or a LinkedIn page", () => {
    const { accounts, skipped } = parseAccounts("domain\nacme-corp.io\n\n");
    expect(accounts).toEqual([{ company: "Acme Corp", domain: "acme-corp.io", linkedin_url: null }]);
    expect(skipped).toBe(0);
    expect(parseAccounts("linkedin\nhttps://linkedin.com/company/nobilite-inc/\n").accounts[0]).toMatchObject({ company: "Nobilite Inc", domain: null, linkedin_url: "https://www.linkedin.com/company/nobilite-inc" });
  });
  it("recognises what each cell is when there is no header", () => {
    const { accounts } = parseAccounts("Stripe\nsuperset.com\nhttps://www.linkedin.com/company/fusionairre\nNobilite,nobilite.com\n");
    expect(accounts.map((a) => [a.company, a.domain, a.linkedin_url])).toEqual([
      ["Stripe", null, null],
      ["Superset", "superset.com", null],
      ["Fusionairre", null, "https://www.linkedin.com/company/fusionairre"],
      ["Nobilite", "nobilite.com", null],
    ]);
  });
  it("trusts what a value is over what its column is called", () => {
    const { accounts } = parseAccounts("website\nhttps://www.linkedin.com/company/ketchdigital\n");
    expect(accounts[0]).toMatchObject({ domain: null, linkedin_url: "https://www.linkedin.com/company/ketchdigital" });
  });
  it("skips rows with nothing usable and repeats of an account", () => {
    const { accounts, skipped } = parseAccounts("name,domain,notes\nKetch,ketch.com,\n,,call back\nKetch Inc,https://ketch.com,\nAcme,,\n");
    expect(accounts.map((a) => a.company)).toEqual(["Ketch", "Acme"]);
    expect(skipped).toBe(2);
  });
  it("returns every account it reads; the limit on one upload belongs to the caller", () => {
    const text = "name\n" + Array.from({ length: 25 }, (_, i) => `Company ${i + 1}`).join("\n");
    expect(parseAccounts(text).accounts).toHaveLength(25);
    expect(MAX_IMPORT).toBe(10);
  });
});
