import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/agent/runner", () => ({
  runMission: vi.fn(async () => ({ state: "awaiting_signal", pending: [] })),
  resolveInterrupts: vi.fn(async () => ({ state: "awaiting_signal", pending: [] })),
  isRunning: vi.fn(() => false),
}));
let who = "demo";
vi.mock("@/lib/owner", async (orig) => ({ ...((await orig()) as object), currentUserId: vi.fn(async () => who) }));
vi.mock("@/agent/enrich", () => ({ enrichStakeholderEmail: vi.fn(async () => ({ status: "found" })) }));
vi.mock("@/agent/rules", async (orig) => ({
  ...((await orig()) as object),
  extractRulesWithStatus: vi.fn(async () => ({ rules: { approve_play: true, approve_replies: true }, fallback: false })),
}));

import { isRunning, resolveInterrupts, runMission } from "@/agent/runner";
import { enrichStakeholderEmail } from "@/agent/enrich";
import { extractRulesWithStatus } from "@/agent/rules";
import { resetDbForTests } from "@/store/db";
import { resetCheckpointerForTests } from "@/agent/agent";
import { listOutbox } from "@/graph/outbox";
import { appendEvent, listEventsAfter } from "@/store/events";
import { createMission, getFit, saveFit } from "@/store/missions";
import { listStakeholders, upsertStakeholder, setRelationshipStatus } from "@/store/people";
import { DEFAULT_RULES, saveProfile } from "@/store/seller";
import { applyPlanOps } from "@/agent/path";
import * as profileRoute from "../app/api/profile/route";
import * as missionsRoute from "../app/api/missions/route";
import * as importRoute from "../app/api/missions/import/route";
import { getMission, listMissions } from "@/store/missions";
import * as missionRoute from "../app/api/missions/[id]/route";
import * as messagesRoute from "../app/api/missions/[id]/messages/route";
import * as eventsRoute from "../app/api/missions/[id]/events/route";
import * as resolveRoute from "../app/api/missions/[id]/resolve/route";
import * as stakeholderRoute from "../app/api/stakeholders/[id]/route";
import * as heyreachHook from "../app/api/webhooks/heyreach/route";
import * as fitRoute from "../app/api/missions/[id]/fit/route";
import * as enrichRoute from "../app/api/stakeholders/[id]/enrich/route";
import * as demoReply from "../app/api/demo/reply/[missionId]/route";
import * as demoScenarios from "../app/api/demo/scenarios/[missionId]/route";
import * as stepRoute from "../app/api/steps/[id]/route";
import * as taskResolve from "../app/api/tasks/[id]/resolve/route";
import { insertStep } from "@/store/steps";
import { createHumanTask } from "@/store/work";
import * as demoSignal from "../app/api/demo/signal/[missionId]/route";

const post = (url: string, body: unknown) => new Request(`http://x${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const filledProfile = () => saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
  vi.clearAllMocks();
  who = "demo";
});

describe("POST /api/missions", () => {
  it("refuses a blank company and never starts a run", async () => {
    filledProfile();
    const res = await missionsRoute.POST(post("/api/missions", { company: "   " }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("company_required");
    expect(runMission).not.toHaveBeenCalled();
  });
  it("refuses to start with an empty playbook", async () => {
    const res = await missionsRoute.POST(post("/api/missions", { company: "Acme" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("profile_empty");
    expect(runMission).not.toHaveBeenCalled();
  });
  it("creates a mission and starts one run", async () => {
    filledProfile();
    const res = await missionsRoute.POST(post("/api/missions", { company: " Acme " }));
    expect(res.status).toBe(200);
    const m = await res.json();
    expect(m.company).toBe("Acme");
    expect(m.goal).toBe("Break into Acme");
    expect(runMission).toHaveBeenCalledWith(m.id, { kind: "start" });
  });
});

describe("starting a mission with a website", () => {
  it("uses a domain typed as the company name as the website straight away", async () => {
    filledProfile();
    const mission = await (await missionsRoute.POST(post("/api/missions", { company: "superset.com" }))).json();
    expect(mission.domain).toBe("superset.com");
  });
  it("accepts an explicit website and tidies it", async () => {
    filledProfile();
    const mission = await (await missionsRoute.POST(post("/api/missions", { company: "Domino's Pizza", domain: "https://www.dominos.com/" }))).json();
    expect(mission.domain).toBe("dominos.com");
    expect(mission.company).toBe("Domino's Pizza");
  });
  it("leaves the website empty for a plain company name", async () => {
    filledProfile();
    expect((await (await missionsRoute.POST(post("/api/missions", { company: "Stripe" }))).json()).domain).toBeNull();
  });
});

describe("profile", () => {
  it("saves text exactly as typed and returns rule chips", async () => {
    const text = "Line one\nLine two — ünïcode ✓";
    const res = await profileRoute.PUT(new Request("http://x/api/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ products_text: text, icp_text: "i", playbook_text: "b" }) }));
    const saved = await res.json();
    expect(saved.products_text).toBe(text);
    expect(saved.chips).toHaveLength(2);
    const got = await (await profileRoute.GET()).json();
    expect(got.products_text).toBe(text);
  });
  it("keeps who the seller is, and does not lose it when a later save leaves it out", async () => {
    const put = (body: object) => profileRoute.PUT(new Request("http://x/api/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    await put({ products_text: "p", icp_text: "i", playbook_text: "b", seller_name: "Jo Park", seller_company: "Brightside", seller_intro: "We help sellers ramp." });
    expect(await (await profileRoute.GET()).json()).toMatchObject({ seller_name: "Jo Park", seller_company: "Brightside", seller_intro: "We help sellers ramp." });
    await put({ products_text: "p2", icp_text: "i", playbook_text: "b" });
    expect(await (await profileRoute.GET()).json()).toMatchObject({ products_text: "p2", seller_name: "Jo Park" });
    expect((await put({ products_text: "p", icp_text: "i", playbook_text: "b", seller_name: "x".repeat(81) })).status).toBe(400);
  });
  it("tells the UI when rule extraction fell back to defaults", async () => {
    (extractRulesWithStatus as any).mockResolvedValueOnce({ rules: DEFAULT_RULES, fallback: true });
    const res = await profileRoute.PUT(new Request("http://x/api/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ products_text: "p", icp_text: "i", playbook_text: "b" }) }));
    expect((await res.json()).fallback).toBe(true);
  });
});

describe("messages and resolve", () => {
  it("refuses a blank seller message", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await messagesRoute.POST(post(`/api/missions/${m.id}/messages`, { text: "  " }), params({ id: m.id }));
    expect(res.status).toBe(400);
    expect(runMission).not.toHaveBeenCalled();
  });
  it("answers a plain request for what is new, for a page behind a proxy that holds streams back", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = appendEvent(m.id, "agent.message", { text: "one" });
    appendEvent(m.id, "agent.message", { text: "two" });
    const res = await eventsRoute.GET(new Request(`http://x/api/missions/${m.id}/events?after=${a.seq}&once=1`), params({ id: m.id }));
    expect(res.headers.get("content-type")).toMatch(/json/);
    const body = await res.json();
    expect(body.events.map((e: any) => e.payload.text)).toEqual(["two"]);
  });
  it("carries where the seller was with their message", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const context = { kind: "touch", label: "Email 2 to Priya Nair", id: "t-9" };
    const res = await messagesRoute.POST(post(`/api/missions/${m.id}/messages`, { text: "Make it shorter", context }), params({ id: m.id }));
    expect(res.status).toBe(202);
    expect(runMission).toHaveBeenCalledWith(m.id, { kind: "seller_message", text: "Make it shorter", context });
  });
  it("refuses a context that names nothing", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await messagesRoute.POST(post(`/api/missions/${m.id}/messages`, { text: "Hi", context: { kind: "touch", label: "" } }), params({ id: m.id }));
    expect(res.status).toBe(400);
  });
  it("passes resolutions through to the runner", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    appendEvent(m.id, "approval.requested", { interruptId: "abc", kind: "approval" });
    const res = await resolveRoute.POST(post(`/api/missions/${m.id}/resolve`, { resolutions: { abc: { decision: "approve" } } }), params({ id: m.id }));
    expect(res.status).toBe(202);
    expect(resolveInterrupts).toHaveBeenCalledWith(m.id, { abc: { decision: "approve" } });
  });
});

describe("resolve safety", () => {
  it("refuses with 409 while a run is in flight instead of losing the decision", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    appendEvent(m.id, "approval.requested", { interruptId: "abc", kind: "approval" });
    (isRunning as any).mockReturnValueOnce(true);
    const res = await resolveRoute.POST(post(`/api/missions/${m.id}/resolve`, { resolutions: { abc: { decision: "approve" } } }), params({ id: m.id }));
    expect(res.status).toBe(409);
    expect(resolveInterrupts).not.toHaveBeenCalled();
  });
  it("refuses an interrupt id that is not pending", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await resolveRoute.POST(post(`/api/missions/${m.id}/resolve`, { resolutions: { nope: { decision: "approve" } } }), params({ id: m.id }));
    expect(res.status).toBe(404);
    expect(resolveInterrupts).not.toHaveBeenCalled();
  });
});

describe("GET /api/missions/[id]", () => {
  it("lists a pending interrupt until its resolution event exists", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    appendEvent(m.id, "approval.requested", { interruptId: "i1", kind: "approval", summary: "Email" });
    let snap = await (await missionRoute.GET(new Request("http://x"), params({ id: m.id }))).json();
    expect(snap.pendingInterrupts.map((p: any) => p.interruptId)).toEqual(["i1"]);
    appendEvent(m.id, "approval.resolved", { interruptId: "i1", decision: "approve" });
    snap = await (await missionRoute.GET(new Request("http://x"), params({ id: m.id }))).json();
    expect(snap.pendingInterrupts).toEqual([]);
    expect(snap.lastSeq).toBeGreaterThan(0);
  });
  it("returns 404 for an unknown mission", async () => {
    const res = await missionRoute.GET(new Request("http://x"), params({ id: "nope" }));
    expect(res.status).toBe(404);
  });
});

describe("SSE events", () => {
  it("replays only events after Last-Event-ID, once each, in order", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const a = appendEvent(m.id, "run.started", {});
    const b = appendEvent(m.id, "agent.message", { text: "one" });
    const c = appendEvent(m.id, "agent.message", { text: "two" });
    const ac = new AbortController();
    const res = await eventsRoute.GET(new Request("http://x", { headers: { "last-event-id": String(a.seq) }, signal: ac.signal }), params({ id: m.id }));
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    while (!text.includes(`id: ${c.seq}`)) text += dec.decode((await reader.read()).value);
    ac.abort();
    const ids = [...text.matchAll(/^id: (\d+)$/gm)].map((x) => Number(x[1]));
    expect(ids).toEqual([b.seq, c.seq]);
  });
});

describe("SSE cross-process events", () => {
  it("also delivers events written by another process, within a couple of seconds", async () => {
    const { getDb } = await import("@/store/db");
    const m = createMission({ company: "Acme", goal: "g" });
    const ac = new AbortController();
    const res = await eventsRoute.GET(new Request("http://x", { signal: ac.signal }), params({ id: m.id }));
    const reader = res.body!.getReader();
    // Written straight to the table, so the in-process event bus never hears about it.
    getDb().prepare("INSERT INTO event (mission_id,type,payload,is_demo,created_at) VALUES (?,?,?,?,?)").run(m.id, "agent.message", JSON.stringify({ text: "from elsewhere" }), 0, new Date().toISOString());
    const dec = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 3000;
    let pending = reader.read();
    while (!text.includes("from elsewhere") && Date.now() < deadline) {
      const r = await Promise.race([pending, new Promise<{ value?: Uint8Array }>((r2) => setTimeout(() => r2({}), 500))]);
      if (r.value) {
        text += dec.decode(r.value);
        pending = reader.read();
      }
    }
    ac.abort();
    expect(text).toContain("from elsewhere");
  }, 8000);
});

describe("stakeholders", () => {
  const base = { name: "Ada Lee", title: "VP Eng", role_hypothesis: "potential_champion", evidence: [], confidence: "low" as const, relationship_status: "identified" as const, is_missing_role: false, priority: 3, profile_url: null, rationale: null };
  it("rejects an illegal relationship jump with 400", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    const res = await stakeholderRoute.PATCH(new Request("http://x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ relationship_status: "confirmed_advocate" }) }), params({ id: s.id }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/stakeholders/[id]/enrich", () => {
  const base = { name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low" as const, relationship_status: "identified" as const, is_missing_role: false, priority: 3, profile_url: null, rationale: null };
  it("starts a lookup for a real person and answers right away", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    const res = await enrichRoute.POST(new Request("http://x", { method: "POST" }), params({ id: s.id }));
    expect(res.status).toBe(202);
    expect(enrichStakeholderEmail).toHaveBeenCalledWith(s.id);
  });
  it("refuses to look up a missing role", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id, name: "Not found yet", is_missing_role: true });
    const res = await enrichRoute.POST(new Request("http://x", { method: "POST" }), params({ id: s.id }));
    expect(res.status).toBe(400);
    expect(enrichStakeholderEmail).not.toHaveBeenCalled();
  });
  it("returns 404 for an unknown person", async () => {
    const res = await enrichRoute.POST(new Request("http://x", { method: "POST" }), params({ id: "nope" }));
    expect(res.status).toBe(404);
  });
});

describe("POST /api/missions/[id]/fit", () => {
  it("records the seller's decision to pursue a weak fit and tells Loki to carry on", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    saveFit(m.id, { verdict: "weak", reasons: ["r"], alternative: null, evidence: [] });
    const res = await fitRoute.POST(new Request("http://x", { method: "POST" }), params({ id: m.id }));
    expect(res.status).toBe(202);
    expect(getFit(m.id)!.overridden).toBe(true);
    expect(listEventsAfter(m.id, 0).some((e) => e.type === "fit.overridden")).toBe(true);
    expect(runMission).toHaveBeenCalledWith(m.id, expect.objectContaining({ kind: "seller_message" }));
  });
  it("has nothing to override before Loki has assessed the account", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await fitRoute.POST(new Request("http://x", { method: "POST" }), params({ id: m.id }));
    expect(res.status).toBe(400);
  });
  it("refuses while Loki is working, so the decision is not lost", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    saveFit(m.id, { verdict: "weak", reasons: ["r"], alternative: null, evidence: [] });
    (isRunning as any).mockReturnValueOnce(true);
    const res = await fitRoute.POST(new Request("http://x", { method: "POST" }), params({ id: m.id }));
    expect(res.status).toBe(409);
    expect(getFit(m.id)!.overridden).toBe(false);
  });
});

describe("POST /api/webhooks/heyreach", () => {
  const hook = (secret: string | null, payload: unknown) =>
    new Request(`http://x/api/webhooks/heyreach${secret === null ? "" : `?secret=${secret}`}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  it("rejects a call without the shared secret", async () => {
    process.env.HEYREACH_WEBHOOK_SECRET = "s3cret";
    expect((await heyreachHook.POST(hook(null, {}))).status).toBe(401);
    expect((await heyreachHook.POST(hook("wrong", {}))).status).toBe(401);
  });
  it("refuses everything when no secret is configured", async () => {
    delete process.env.HEYREACH_WEBHOOK_SECRET;
    expect((await heyreachHook.POST(hook("anything", {}))).status).toBe(503);
  });
  it("accepts an event it does not recognise without error, so HeyReach does not retry forever", async () => {
    process.env.HEYREACH_WEBHOOK_SECRET = "s3cret";
    const res = await heyreachHook.POST(hook("s3cret", { eventType: "who_knows", lead: { profileUrl: "https://linkedin.com/in/x" } }));
    expect(res.status).toBe(200);
    expect((await res.json()).handled).toBe(false);
  });
  it("rejects a body that is not JSON", async () => {
    process.env.HEYREACH_WEBHOOK_SECRET = "s3cret";
    const res = await heyreachHook.POST(new Request("http://x/api/webhooks/heyreach?secret=s3cret", { method: "POST", body: "not json" }));
    expect(res.status).toBe(400);
  });
});

describe("demo routes", () => {
  const base = { name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low" as const, relationship_status: "identified" as const, is_missing_role: false, priority: 4, profile_url: null, rationale: null };
  it("refuses a staged reply when nobody has been contacted", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await demoReply.POST(new Request("http://x", { method: "POST" }), params({ missionId: m.id }));
    expect(res.status).toBe(400);
  });
  it("stages a reply for the contacted person and moves them to replied", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    setRelationshipStatus(s.id, "contacted");
    const res = await demoReply.POST(new Request("http://x", { method: "POST" }), params({ missionId: m.id }));
    expect(res.status).toBe(200);
    expect(listEventsAfter(m.id, 0).some((e) => e.type === "reply.demo" && e.is_demo)).toBe(true);
  });
  it("tells the story of the mission's people, and stages a scenario from it", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const s = upsertStakeholder({ ...base, mission_id: m.id });
    const story = await (await demoScenarios.GET(new Request("http://x"), params({ missionId: m.id }))).json();
    expect(story).toMatchObject({ person: { name: "Ada Lee" }, stage: "first_touch" });
    const res = await demoScenarios.POST(post("/x", { id: "stop", text: "  Please take me off your list.  " }), params({ missionId: m.id }));
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out.event).toMatchObject({ type: "reply.demo", is_demo: true, payload: { from: "Ada Lee", text: "Please take me off your list.", scenario: "stop", person_id: s.id, label: "DEMO" } });
    expect(listStakeholders(m.id)[0].relationship_status).toBe("replied");
    // The only person asked to stop: the story has nobody left to follow.
    expect(out.story.person).toBeNull();
  });
  it("moves the person on when an update says so, and stages it as the seller's report", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    upsertStakeholder({ ...base, mission_id: m.id });
    await demoScenarios.POST(post("/x", { id: "meeting" }), params({ missionId: m.id }));
    await demoScenarios.POST(post("/x", { id: "call-booked" }), params({ missionId: m.id }));
    const res = await demoScenarios.POST(post("/x", { id: "call-went-well" }), params({ missionId: m.id }));
    const out = await res.json();
    expect(out.event).toMatchObject({ type: "signal.demo", payload: { source: "Reported by the seller", scenario: "call-went-well" } });
    expect(listStakeholders(m.id)[0].relationship_status).toBe("meeting_held");
    expect(out.story.stage).toBe("met");
  });
  it("feeds a scenario's facts to the graph once, and nothing for edited words or plain news", async () => {
    process.env.GRAPHITI_URL = "http://graph";
    try {
      saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES, seller_company: "Resend" });
      const m = createMission({ company: "Acme", goal: "g" });
      upsertStakeholder({ ...base, mission_id: m.id });
      upsertStakeholder({ ...base, name: "Bo Diaz", title: "CFO", role_hypothesis: "economic_buyer", priority: 5, mission_id: m.id });
      const stage = (id: string, text?: string) => demoScenarios.POST(post("/x", { id, ...(text ? { text } : {}) }), params({ missionId: m.id }));
      const facts = () => listOutbox(m.id).filter((r) => r.kind === "fact").map((r) => JSON.parse(r.payload));

      expect((await stage("podcast")).status).toBe(200);
      expect(facts()).toEqual([expect.objectContaining({ relation: "REPORTS_TO", source: { name: "Ada Lee", type: "Person" }, target: { name: "Bo Diaz", type: "Person" }, basis: "known", source_text: "Demo: podcast" })]);
      expect((await stage("meeting")).status).toBe(200);
      // The seller rewrote the words: the facts may no longer be what it says, so none go.
      expect((await stage("cc-manager", "Copying my colleague here.")).status).toBe(200);
      expect(facts()).toHaveLength(1);
      // As written: three facts, and the reporting line it shares with the podcast is not sent again.
      expect((await stage("cc-manager")).status).toBe(200);
      expect(facts().map((f) => f.relation).sort()).toEqual(["INTRODUCED", "OWNS", "REPORTS_TO"]);
      expect(facts().find((f) => f.relation === "OWNS")).toMatchObject({ target: { name: "Vendor budget", type: "Topic" }, source_text: "Demo: Ada's reply" });
      // News with no org fact in it adds nothing.
      const before = listOutbox(m.id).length;
      expect((await stage("went-quiet")).status).toBe(200);
      expect(listOutbox(m.id).length).toBe(before);
    } finally {
      delete process.env.GRAPHITI_URL;
    }
  });
  it("refuses a scenario that no longer fits where the story is", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    upsertStakeholder({ ...base, mission_id: m.id });
    const res = await demoScenarios.POST(post("/x", { id: "call-went-well" }), params({ missionId: m.id }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("stale");
    expect(listEventsAfter(m.id, 0).some((e) => e.type === "signal.demo")).toBe(false);
    who = "b";
    expect((await demoScenarios.GET(new Request("http://x"), params({ missionId: m.id }))).status).toBe(404);
  });
  it("stages a signal the seller typed, word for word, as something the seller reported", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await demoSignal.POST(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "  We met Xavier on Tuesday. He wants security to review it.  " }) }), params({ missionId: m.id }));
    expect(res.status).toBe(200);
    const ev = (await res.json()) as { is_demo: boolean; payload: Record<string, unknown> };
    expect(ev.is_demo).toBe(true);
    expect(ev.payload).toMatchObject({ summary: "We met Xavier on Tuesday. He wants security to review it.", source: "Reported by the seller" });
  });
  it("refuses a typed signal that is far too long", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await demoSignal.POST(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "x".repeat(1001) }) }), params({ missionId: m.id }));
    expect(res.status).toBe(400);
  });
  it("stages a signal that names the lowest-urgency known person and is marked demo", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    upsertStakeholder({ ...base, mission_id: m.id });
    const res = await demoSignal.POST(new Request("http://x", { method: "POST" }), params({ missionId: m.id }));
    const ev = await res.json();
    expect(ev.is_demo).toBe(true);
    expect(ev.payload.summary).toContain("Ada Lee");
    expect(ev.payload.label).toBe("DEMO");
  });
});

describe("importing accounts from a CSV", () => {
  const upload = (csv: string, name = "accounts.csv") => {
    const form = new FormData();
    form.set("file", new File([csv], name, { type: "text/csv" }));
    return new Request("http://x/api/missions/import", { method: "POST", body: form });
  };
  it("starts a mission for each account, with the website when the row had one", async () => {
    filledProfile();
    const res = await importRoute.POST(upload("company,website,linkedin\nKetch,https://www.ketch.com,\nNobilite,,https://www.linkedin.com/company/nobilite\n"));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.started.map((m: { company: string }) => m.company)).toEqual(["Ketch", "Nobilite"]);
    const missions = listMissions("demo");
    expect(missions.map((m) => [m.company, m.domain])).toEqual(expect.arrayContaining([["Ketch", "ketch.com"], ["Nobilite", null]]));
    expect(missions.find((m) => m.company === "Nobilite")!.goal).toMatch(/linkedin\.com\/company\/nobilite/);
  });
  it("starts the first ten and says nothing about the rest", async () => {
    filledProfile();
    const csv = "name\n" + Array.from({ length: 14 }, (_, i) => `Company ${i + 1}`).join("\n");
    const body = await (await importRoute.POST(upload(csv))).json();
    expect(body.started).toHaveLength(10);
    expect(JSON.stringify(body)).not.toMatch(/limit|cap|max|too many/i);
    expect(listMissions("demo")).toHaveLength(10);
  });
  it("needs the playbook first, a file, and at least one readable account", async () => {
    expect((await importRoute.POST(upload("name\nKetch"))).status).toBe(409);
    filledProfile();
    expect((await importRoute.POST(new Request("http://x/api/missions/import", { method: "POST", body: new FormData() }))).status).toBe(400);
    expect((await importRoute.POST(upload("name,notes\n,nothing here\n"))).status).toBe(400);
  });
});

describe("saving the rules", () => {
  it("starts the plays that were waiting for approval when Approve the play is switched off", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    const m = createMission({ company: "Acme", goal: "g" });
    upsertStakeholder({ mission_id: m.id, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
    applyPlanOps(m.id, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", why: "She leads platform.", touches: [{ day: 0, channel: "email", subject: "Hi", body: "Hello Ada" }, { day: 3, channel: "email", subject: "Again", body: "One more." }] }]);
    expect(getMission(m.id)!.play_approved_at).toBeNull();
    const put = (rules: { approve_play: boolean; approve_replies: boolean }) => profileRoute.PUT(new Request("http://x/api/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ products_text: "p", icp_text: "i", playbook_text: "b", rules }) }));
    await put({ approve_play: true, approve_replies: true });
    expect(getMission(m.id)!.play_approved_at).toBeNull();
    await put({ approve_play: false, approve_replies: true });
    expect(getMission(m.id)!.play_approved_at).toBeTruthy();
  });
});

describe("DELETE /api/missions/:id", () => {
  beforeEach(() => {
    // Removing a mission also drops the agent's saved conversation for it: keep that in memory too.
    process.env.LOKI_CHECKPOINT_PATH = ":memory:";
    resetCheckpointerForTests();
  });
  const del = (id: string) => missionRoute.DELETE(new Request("http://x", { method: "DELETE" }), params({ id }));
  it("removes the seller's own mission", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    const res = await del(m.id);
    expect(res.status).toBe(200);
    expect(getMission(m.id)).toBeNull();
  });
  it("will not remove a mission while a run is on it", async () => {
    const m = createMission({ company: "Acme", goal: "g" });
    (isRunning as any).mockReturnValueOnce(true);
    const res = await del(m.id);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("running");
    expect(getMission(m.id)).not.toBeNull();
  });
  it("treats someone else's mission as missing", async () => {
    const m = createMission({ company: "Acme", goal: "g", user_id: "a" });
    who = "b";
    expect((await del(m.id)).status).toBe(404);
    expect(getMission(m.id)).not.toBeNull();
  });
});

describe("another user's data", () => {
  const body = (b: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  it("is not found: mission, step, stakeholder and task", async () => {
    const m = createMission({ company: "Acme", goal: "g", user_id: "a" });
    const sh = upsertStakeholder({ name: "Ada Lee", title: "VP Eng", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 3, profile_url: null, rationale: null, mission_id: m.id });
    const step = insertStep({ mission_id: m.id, kind: "task", title: "Call", why: "w", state: "scheduled", edited_by: "agent" });
    const task = createHumanTask({ mission_id: m.id, person: "Ada", action: "x", why: "w", url: null, suggested_copy: null });
    who = "b";
    expect((await missionRoute.GET(new Request("http://x"), params({ id: m.id }))).status).toBe(404);
    expect((await stepRoute.DELETE(new Request("http://x", { method: "DELETE" }), params({ id: step.id }))).status).toBe(404);
    expect((await stakeholderRoute.PATCH(new Request("http://x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ relationship_status: "contacted" }) }), params({ id: sh.id }))).status).toBe(404);
    expect((await taskResolve.POST(new Request("http://x", body({ status: "done" })), params({ id: task.id }))).status).toBe(404);
    who = "a";
    expect((await missionRoute.GET(new Request("http://x"), params({ id: m.id }))).status).toBe(200);
  });
});
