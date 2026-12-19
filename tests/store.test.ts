import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/store/db";
import { appendEvent, listEventsAfter, listUnprocessedEvents, markEventsProcessed, subscribe } from "@/store/events";
import { createMission, getFit, insertPlan, latestPlans, listDueMissions, overrideFit, saveFit, updateMission } from "@/store/missions";
import { getStakeholder, listStakeholders, removeMissingRoles, setRelationshipStatus, setStakeholderEmail, upsertStakeholder } from "@/store/people";
import { countExecutedSends, pauseOpenActions, updateAction, upsertAction } from "@/store/work";
import { addMemory, getProfile, listMemoriesFor, profileIsEmpty, saveProfile } from "@/store/seller";

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
});

const rules = { approve_play: true, approve_replies: true };

describe("events", () => {
  it("lists only events after a seq (SSE replay) with no duplicates", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = appendEvent(m.id, "run.started", {});
    const b = appendEvent(m.id, "agent.message", { text: "hi" });
    const c = appendEvent(m.id, "run.ended", {});
    expect(listEventsAfter(m.id, 0).map((e) => e.seq)).toEqual([a.seq, b.seq, c.seq]);
    expect(listEventsAfter(m.id, b.seq).map((e) => e.seq)).toEqual([c.seq]);
  });
  it("notifies subscribers and stops after unsubscribe", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const got: number[] = [];
    const off = subscribe(m.id, (e) => got.push(e.seq));
    const e1 = appendEvent(m.id, "x", {});
    off();
    appendEvent(m.id, "x", {});
    expect(got).toEqual([e1.seq]);
  });
  it("tracks unprocessed demo events", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const e = appendEvent(m.id, "signal.demo", { summary: "s" }, { isDemo: true });
    expect(listUnprocessedEvents(m.id, ["signal.demo"]).map((x) => x.seq)).toEqual([e.seq]);
    markEventsProcessed([e.seq]);
    expect(listUnprocessedEvents(m.id, ["signal.demo"])).toEqual([]);
  });
});

describe("missions and plans", () => {
  it("finds due missions by next_check_at", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    updateMission(m.id, { status: "awaiting_signal", next_check_at: "2026-01-01T00:00:00.000Z" });
    expect(listDueMissions("2026-01-02T00:00:00.000Z").map((x) => x.id)).toEqual([m.id]);
    expect(listDueMissions("2025-12-31T00:00:00.000Z")).toEqual([]);
  });
  it("returns newest plans first", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    insertPlan({ mission_id: m.id, headline: "one", steps: [], reason: "r", trigger_event_id: null });
    insertPlan({ mission_id: m.id, headline: "two", steps: [], reason: "r", trigger_event_id: 5 });
    expect(latestPlans(m.id, 2).map((p) => p.headline)).toEqual(["two", "one"]);
  });
});

describe("account fit", () => {
  it("starts with no assessment", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    expect(getFit(m.id)).toBeNull();
  });
  it("saves a verdict with its reasons, and replaces it when Loki reassesses", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    saveFit(m.id, { verdict: "weak", reasons: ["No sales team"], alternative: "portfolio companies", evidence: [{ claim: "studio", source_url: "https://x" }] });
    expect(getFit(m.id)).toMatchObject({ verdict: "weak", reasons: ["No sales team"], alternative: "portfolio companies", overridden: false });
    saveFit(m.id, { verdict: "partial", reasons: ["Has a growth lead"], alternative: null, evidence: [] });
    expect(getFit(m.id)).toMatchObject({ verdict: "partial", reasons: ["Has a growth lead"] });
  });
  it("remembers the seller's decision to pursue anyway, even after a reassessment", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    saveFit(m.id, { verdict: "weak", reasons: ["r"], alternative: null, evidence: [] });
    overrideFit(m.id);
    expect(getFit(m.id)!.overridden).toBe(true);
    saveFit(m.id, { verdict: "weak", reasons: ["still r"], alternative: null, evidence: [] });
    expect(getFit(m.id)!.overridden).toBe(true);
  });
});

describe("stakeholders", () => {
  const base = { mission_id: "", name: "Ada Lee", title: "VP Eng", role_hypothesis: "potential_champion", evidence: [], confidence: "low" as const, relationship_status: "identified" as const, is_missing_role: false, priority: 3, profile_url: null, rationale: null };
  it("upserts by name and records previous priority", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = upsertStakeholder({ ...base, mission_id: m.id });
    const b = upsertStakeholder({ ...base, mission_id: m.id, priority: 1 });
    expect(b.id).toBe(a.id);
    expect(b.prev_priority).toBe(3);
    expect(listStakeholders(m.id)).toHaveLength(1);
  });
  it("only moves relationship status one step forward", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    expect(setRelationshipStatus(s.id, "contacted").relationship_status).toBe("contacted");
    expect(() => setRelationshipStatus(s.id, "confirmed_advocate")).toThrow();
    expect(() => setRelationshipStatus(s.id, "identified")).toThrow();
  });
  it("keeps the current relationship status when the agent re-records a person", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    setRelationshipStatus(s.id, "contacted");
    const again = upsertStakeholder({ ...base, mission_id: m.id, priority: 2 });
    expect(again.relationship_status).toBe("contacted");
  });
});

describe("stakeholder email", () => {
  const base = { mission_id: "", name: "Ada Lee", title: "VP Eng", role_hypothesis: "potential_champion", evidence: [], confidence: "low" as const, relationship_status: "identified" as const, is_missing_role: false, priority: 3, profile_url: null, rationale: null };
  it("keeps a found email when the agent re-records the person", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    setStakeholderEmail(s.id, "ada@acme.com", "HIGH_PROBABILITY");
    const again = upsertStakeholder({ ...base, mission_id: m.id, priority: 1 });
    expect(again.email).toBe("ada@acme.com");
    expect(getStakeholder(s.id)!.email_status).toBe("HIGH_PROBABILITY");
  });
  it("stores a note about the address and keeps it when the agent re-records the person", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    setStakeholderEmail(s.id, "ada@acme.com", "DELIVERABLE", "FullEnrich says Ada now works at NewCo");
    expect(upsertStakeholder({ ...base, mission_id: m.id, priority: 1 }).email_note).toBe("FullEnrich says Ada now works at NewCo");
  });
  it("starts with no email", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    expect(upsertStakeholder({ ...base, mission_id: m.id }).email).toBeNull();
  });
});

describe("missing roles", () => {
  it("removes only the ghost rows for the matching role, normalising spelling", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const ghost = (role: string) => upsertStakeholder({ mission_id: m.id, name: "Not found yet", title: null, role_hypothesis: role, evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: true, priority: 3, profile_url: null, rationale: null });
    const a = ghost("economic_buyer");
    ghost("technical_evaluator");
    expect(removeMissingRoles(m.id, "Economic Buyer")).toEqual([a.id]);
    expect(listStakeholders(m.id).map((s) => s.role_hypothesis)).toEqual(["technical_evaluator"]);
  });
});

describe("actions and tasks", () => {
  it("upsertAction is idempotent per tool_call_id", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = upsertAction({ mission_id: m.id, tool_call_id: "c1", tool: "send_message", arguments: {}, why: "w", status: "awaiting_approval" });
    const b = upsertAction({ mission_id: m.id, tool_call_id: "c1", tool: "send_message", arguments: {}, why: "w", status: "awaiting_approval" });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.action.id).toBe(a.action.id);
  });
  it("pauses open actions and counts executed sends per recipient", () => {
    const m = createMission({ company: "Acme", goal: "g" });
    upsertAction({ mission_id: m.id, tool_call_id: "c1", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "awaiting_approval" });
    const done = upsertAction({ mission_id: m.id, tool_call_id: "c2", tool: "send_message", arguments: { recipient_name: "Ada Lee" }, why: "w", status: "planned" }).action;
    updateAction(done.id, { status: "executed" });
    expect(countExecutedSends(m.id, "ada lee")).toBe(1);
    expect(pauseOpenActions(m.id)).toBe(1);
  });
});

describe("seller profile and memory", () => {
  it("treats a blank text field as empty", () => {
    expect(profileIsEmpty(getProfile("demo"))).toBe(true);
    saveProfile("demo", { products_text: "x", icp_text: "  ", playbook_text: "z", rules });
    expect(profileIsEmpty(getProfile("demo"))).toBe(true);
    saveProfile("demo", { products_text: "x", icp_text: "y", playbook_text: "z", rules });
    expect(profileIsEmpty(getProfile("demo"))).toBe(false);
  });
  it("keeps who the seller is, and keeps it when a save does not send it", () => {
    expect(getProfile("demo")).toMatchObject({ seller_name: "", seller_company: "", seller_intro: "" });
    saveProfile("demo", { products_text: "x", icp_text: "y", playbook_text: "z", seller_name: " Jo Park ", seller_company: "Brightside", seller_intro: "We help sellers ramp.", rules });
    expect(getProfile("demo")).toMatchObject({ seller_name: "Jo Park", seller_company: "Brightside", seller_intro: "We help sellers ramp." });
    saveProfile("demo", { products_text: "x2", icp_text: "y", playbook_text: "z", rules });
    expect(getProfile("demo")).toMatchObject({ products_text: "x2", seller_name: "Jo Park", seller_company: "Brightside" });
    saveProfile("demo", { products_text: "x2", icp_text: "y", playbook_text: "z", seller_name: "", rules });
    expect(getProfile("demo").seller_name).toBe("");
  });
  it("needs only what is sold and to whom: how the seller likes to work is optional", () => {
    saveProfile("demo", { products_text: "x", icp_text: "y", playbook_text: "", rules });
    expect(profileIsEmpty(getProfile("demo"))).toBe(false);
  });
  it("loads future memories everywhere and account memories only for their mission", () => {
    const m1 = createMission({ company: "A", goal: "g" });
    const m2 = createMission({ company: "B", goal: "g" });
    addMemory({ scope: "future", kind: "strategy", text: "no execs first", source_mission_id: m1.id });
    addMemory({ scope: "account", kind: "strategy", text: "only here", source_mission_id: m1.id });
    expect(listMemoriesFor(m1.id).map((x) => x.text).sort()).toEqual(["no execs first", "only here"]);
    expect(listMemoriesFor(m2.id).map((x) => x.text)).toEqual(["no execs first"]);
  });
});

describe("schema upgrades", () => {
  it("creates tables a newer version of the code needs even when an older connection is already open", async () => {
    const { getDb } = await import("@/store/db");
    const db = getDb();
    db.exec("DROP TABLE mission_fit");
    expect(() => db.prepare("SELECT 1 FROM mission_fit").get()).toThrow(/no such table/);
    (globalThis as any).__lokiSchemaStamp = "written-by-older-code";
    getDb();
    expect(() => getDb().prepare("SELECT 1 FROM mission_fit").get()).not.toThrow();
  });
});
