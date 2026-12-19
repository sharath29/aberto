import { describe, expect, it } from "vitest";
import { evaluateSend } from "@/agent/policy";
import { normalizeRules, extractRules, extractRulesWithStatus, describeRules } from "@/agent/rules";
import { DEFAULT_RULES } from "@/store/seller";

describe("evaluateSend", () => {
  it("lets everything that is part of a play go: the play's one approval covers it, on any channel and to anyone", () => {
    expect(evaluateSend(DEFAULT_RULES, { isReplyToInbound: false }).kind).toBe("allow");
  });
  it("drafts a reply to someone who wrote in for the seller when replies are approved", () => {
    expect(evaluateSend(DEFAULT_RULES, { isReplyToInbound: true }).kind).toBe("needs_approval");
  });
  it("lets Aberto reply on its own when the seller switched reply approval off", () => {
    expect(evaluateSend({ ...DEFAULT_RULES, approve_replies: false }, { isReplyToInbound: true }).kind).toBe("allow");
  });
});

describe("rules", () => {
  it("falls back to asking on garbage", () => {
    expect(normalizeRules({ approve_play: "maybe" })).toEqual(DEFAULT_RULES);
    expect(normalizeRules(null)).toEqual(DEFAULT_RULES);
  });
  it("keeps valid rules", () => {
    const r = { approve_play: false, approve_replies: true };
    expect(normalizeRules(r)).toEqual(r);
  });
  it("carries over what an older profile said about replies and drops the rest", () => {
    expect(normalizeRules({ approve_first_email: false, approve_executives: false, draft_inbound_replies: false, linkedin_actions: "allowed" })).toEqual({ approve_play: true, approve_replies: false });
  });
  it("extractRules uses the model output and falls back when the model fails", async () => {
    expect((await extractRules("x", async () => ({ ...DEFAULT_RULES, approve_play: false }))).approve_play).toBe(false);
    expect(await extractRules("x", async () => { throw new Error("boom"); })).toEqual(DEFAULT_RULES);
  });
  it("reports when it fell back so the UI can say so", async () => {
    expect((await extractRulesWithStatus("x", async () => ({ ...DEFAULT_RULES }))).fallback).toBe(false);
    expect((await extractRulesWithStatus("x", async () => { throw new Error("boom"); })).fallback).toBe(true);
    expect((await extractRulesWithStatus("x", async () => ({ nonsense: 1 }))).fallback).toBe(true);
  });
  it("describes the two controls as chips", () => {
    expect(describeRules(DEFAULT_RULES).map((c) => [c.key, c.label, c.on])).toEqual([["approve_play", "You approve the play", true], ["approve_replies", "You approve replies", true]]);
  });
});
