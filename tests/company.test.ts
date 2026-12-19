import { describe, expect, it } from "vitest";
import { companyMatches, emailMatchesDomain, normalizeDomain } from "@/lib/company";

describe("normalizeDomain", () => {
  it.each([["https://www.Ketch.com/about?x=1", "ketch.com"], ["ketch.com", "ketch.com"], [" WWW.Stripe.com ", "stripe.com"]])("%s -> %s", (a, b) => {
    expect(normalizeDomain(a)).toBe(b);
  });
});

describe("companyMatches", () => {
  it("accepts the same company with a legal suffix or punctuation", () => {
    expect(companyMatches("Ketch", "Ketch")).toBe(true);
    expect(companyMatches("Ketch, Inc.", "Ketch")).toBe(true);
    expect(companyMatches("stripe", "Stripe Inc")).toBe(true);
  });
  it("rejects a different company that merely starts with the same letters", () => {
    expect(companyMatches("Ketchikan Daily News", "Ketch")).toBe(false);
    expect(companyMatches("Notional Labs", "Notion")).toBe(false);
  });
  it("accepts a longer name that begins with the company as a whole word", () => {
    expect(companyMatches("Ketch Data Privacy", "Ketch")).toBe(true);
  });
});

describe("emailMatchesDomain", () => {
  it("accepts the domain and its subdomains only", () => {
    expect(emailMatchesDomain("a@ketch.com", "ketch.com")).toBe(true);
    expect(emailMatchesDomain("a@mail.ketch.com", "ketch.com")).toBe(true);
    expect(emailMatchesDomain("a@ketchikandailynews.com", "ketch.com")).toBe(false);
    expect(emailMatchesDomain("a@notketch.com", "ketch.com")).toBe(false);
  });
});
