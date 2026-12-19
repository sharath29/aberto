import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/store/db";
import { appendEvent, listEventsAfter } from "@/store/events";
import { createMission, getMission, updateMission } from "@/store/missions";
import { getStakeholder, upsertStakeholder } from "@/store/people";
import { DEFAULT_RULES, saveProfile } from "@/store/seller";
import { getBrief, getStep, listSteps, listTouches } from "@/store/steps";
import { applyPlanOps, resolveProposal, sellerApproveSequence, sellerEditStep } from "@/agent/path";
import { buildSystemPrompt } from "@/agent/prompt";
import { runTool, type ToolContext } from "@/agent/tools";
import { tick, type TickDeps } from "@/heartbeat/tick";

// A Monday. The plan is made that morning; the heartbeat runs on Tuesday, the day of the first touch.
const MONDAY = Date.parse("2026-10-26T10:00:00.000Z");
const TUESDAY = new Date("2026-10-27T12:00:00.000Z");
let missionId: string;
const ctx = (): ToolContext => ({ missionId, triggerEventId: null, providers: {} as any, state: {} });
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const touches = [
  { day: 0, channel: "email", subject: "A note for you", body: "The Dallas hub news and a question about dock throughput.", ask: "20 minutes next week" },
  { day: 3, channel: "email", subject: "A note for you", body: "One insight for her role, with a smaller ask." },
  { day: 8, channel: "email", subject: "A note for you", body: "A short proof point from a similar hub." },
];
const person = (name: string, title = "Director of Platform") =>
  upsertStakeholder({ mission_id: missionId, name, title, role_hypothesis: "potential_champion", evidence: [], confidence: "medium", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: null, rationale: null });
const cadence = (who: string) => applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: who, touches: touches as any, why: "She is closest to the pain." }], MONDAY)[0];

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
  saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
  missionId = createMission({ company: "Acme", goal: "Break into Acme" }).id;
  updateMission(missionId, { play_approved_at: "2026-10-20T09:00:00.000Z" });
  person("Priya Nair");
});

describe("plan_work", () => {
  it("plans a person's whole cadence in one call, and reports each change, the refused ones too", async () => {
    const r: any = await runTool(ctx(), "plan_work", "t1", {
      ops: [
        { op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Priya Nair", touches, why: "She is closest to the pain.", start: day(2) },
        { op: "add_task", summary: "A short sentence the seller can read.", title: "Get a warm introduction", owner: "seller", done_when: "Dana agrees or declines.", due: day(5), prep: "Dana knows the CFO. Ask her for two lines. If she cannot, I will cold-email him.", why: "A warm path beats a cold one." },
        { op: "add_task", summary: "A short sentence the seller can read.", title: "Old news", done_when: "x", due: "2020-01-01", why: "Old." },
      ],
    });
    expect(r.status).toBe("executed");
    expect(r.data.results.map((x: any) => [x.op, x.ok])).toEqual([["add_cadence", true], ["add_task", true], ["add_task", false]]);
    expect(r.summary).toMatch(/2 of 3 plan changes made/);
    expect(r.summary).toMatch(/1 refused/);
    expect(listSteps(missionId).filter((s) => s.kind === "outreach")).toHaveLength(1);
  });

  it("is a failed call when every change is refused, so the agent sees why", async () => {
    const r: any = await runTool(ctx(), "plan_work", "t2", { ops: [{ op: "remove", id: "nope", why: "Gone." }] });
    expect(r.status).toBe("failed");
    expect(r.data.results[0].message).toMatch(/No such task/);
  });

  it("tells the agent what was proposed instead of applied when the seller shaped it", async () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    sellerEditStep(parent.id, { title: "Get Priya on a call" });
    const r: any = await runTool(ctx(), "plan_work", "t3", { ops: [{ op: "update", id: parent.id, title: "Open with Priya", why: "Sharper." }] });
    expect(r.data.results[0]).toMatchObject({ ok: true, outcome: "proposed" });
    expect(r.summary).toMatch(/1 waiting for the seller/);
  });
});

describe("a message that goes out is a touch that is done", () => {
  it("marks the touch done by itself when send_message reports it went out, and not when it failed", async () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const providers = { sendTestEmail: async () => ({ provider_id: "m1", sent_to: "me@example.com" }), emailTransportReady: () => true } as any;
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    sellerApproveSequence(parent.id);
    const [first, second] = listTouches(parent.id);
    const send = (id: string, t: typeof first) => ({ recipient_name: "Priya Nair", channel: "email", subject: t.message!.subject, body: t.message!.body, why: id });
    const out: any = await runTool({ ...ctx(), providers }, "send_message", "s1", send("Touch 1.", first));
    expect(out.status).toBe("executed");
    expect(listTouches(parent.id).map((t) => t.state)).toEqual(["done", "scheduled", "scheduled"]);
    await runTool({ ...ctx(), providers: { ...providers, sendTestEmail: async () => { throw new Error("down"); } } }, "send_message", "s2", send("Touch 2.", second));
    expect(listTouches(parent.id).map((t) => t.state)).toEqual(["done", "scheduled", "scheduled"]);
  });
});

describe("set_brief", () => {
  const section = (text: string) => ({ label: "Why they fit", text, basis: "known" });
  it("saves the brief and tells the room", async () => {
    const r = await runTool(ctx(), "set_brief", "b1", { headline: "A freight network opening a Dallas hub", sections: [section("About 600 staff and 12 depots.")] });
    expect(r.status).toBe("executed");
    expect(getBrief(missionId)).toMatchObject({ headline: "A freight network opening a Dallas hub", sections: [{ basis: "known" }] });
    expect(listEventsAfter(missionId, 0).map((e) => e.type)).toContain("brief.updated");
  });
  it("refuses a section that is too long, and keeps the last good brief", async () => {
    await runTool(ctx(), "set_brief", "b2", { headline: "Short", sections: [section("Fine.")] });
    const r = await runTool(ctx(), "set_brief", "b3", { headline: "Short again", sections: [section(Array(70).fill("word").join(" "))] });
    expect(r.status).toBe("failed");
    expect(getBrief(missionId)!.headline).toBe("Short");
  });
});

describe("record_outcome", () => {
  it("only adds to the history", async () => {
    await runTool(ctx(), "record_outcome", "o1", { kind: "setback", title: "Dana: not this quarter", person: "Dana" });
    const e = listEventsAfter(missionId, 0).find((x) => x.type === "timeline.outcome")!;
    expect(e.payload).toMatchObject({ kind: "setback", title: "Dana: not this quarter" });
  });
  it("moves someone to meeting held when the seller met them, through the steps before it", async () => {
    const scott = person("Scott Kirtland", "Enterprise Account Executive");
    await runTool(ctx(), "record_outcome", "o2", { kind: "meeting", title: "Call with Scott", person: "Scott Kirtland" });
    expect(getStakeholder(scott.id)!.relationship_status).toBe("meeting_held");
    const moves = listEventsAfter(missionId, 0).filter((x) => x.type === "stakeholder.updated").map((x) => (x.payload.stakeholder as { relationship_status: string }).relationship_status);
    expect(moves).toEqual(["contacted", "replied", "meeting_held"]);
  });
  it("leaves the relationship alone for a setback, for someone further along, and for a name it does not know", async () => {
    const dana = person("Dana Kim", "VP Sales");
    await runTool(ctx(), "record_outcome", "o3", { kind: "setback", title: "Dana: not this quarter", person: "Dana Kim" });
    expect(getStakeholder(dana.id)!.relationship_status).toBe("identified");
    await runTool(ctx(), "record_outcome", "o4", { kind: "meeting", title: "Call with someone", person: "Nobody Known" });
    expect(getStakeholder(dana.id)!.relationship_status).toBe("identified");
  });
});

describe("the agent's instructions", () => {
  const profile = { products_text: "We sell CodeFlow.", icp_text: "Series B dev tool buyers.", playbook_text: "Ask me first.", rules: DEFAULT_RULES, updated_at: "" };
  it("carry the plan as it stands, with who owns each task, each cadence's touches, and what the seller shaped", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    sellerEditStep(parent.id, { title: "Get Priya on a call" });
    const p = buildSystemPrompt({ mission: getMission(missionId)!, profile, memories: [], steps: listSteps(missionId) });
    expect(p).toContain(parent.id);
    expect(p).toMatch(/owner agent/);
    expect(p).toMatch(/touch 1 email 2026-10-27 \[scheduled; written, needs the seller's approval\]/);
    expect(p).toMatch(/the seller shaped this/);
  });
  it("say how a sales agent works: tasks with owners, cadences not single emails, silence as part of the plan", () => {
    const p = buildSystemPrompt({ mission: getMission(missionId)!, profile, memories: [] });
    expect(p).toMatch(/A task is an outcome with an owner/);
    expect(p).toMatch(/OUTREACH IS A CADENCE, NEVER ONE EMAIL/);
    expect(p).toMatch(/Silence at the end means a decision/);
    expect(p).toMatch(/Never fake a capability/);
    expect(p).toMatch(/YOUR FIRST PIECE OF WORK: THE PLAY/);
    expect(p).toMatch(/one approval/i);
  });
  it("map the behaviour onto the tools, and say the tools refuse before there is a plan", () => {
    const p = buildSystemPrompt({ mission: getMission(missionId)!, profile, memories: [] });
    expect(p).toMatch(/add_cadence/);
    expect(p).toMatch(/add_task/);
    expect(p).toMatch(/refuse to send, hand off or finish until a plan exists/);
    expect(p).toMatch(/propose_close/);
  });
});

describe("the plan runs on its own", () => {
  const run = vi.fn(async () => ({ state: "awaiting_signal" as const, pending: [] }));
  const deps = (): TickDeps => ({ run: run as any, now: () => TUESDAY, isRunning: () => false });
  beforeEach(() => {
    run.mockClear();
    updateMission(missionId, { status: "awaiting_signal", next_check_at: "2026-10-27T11:00:00.000Z" });
  });

  it("does not wake the agent for anything that is due until the seller has approved the play", async () => {
    cadence("Priya Nair");
    updateMission(missionId, { play_approved_at: null });
    expect((await tick({}, deps()))[0].outcome).toBe("checked_nothing_new");
    expect(run).not.toHaveBeenCalled();
    updateMission(missionId, { play_approved_at: "2026-10-20T09:00:00.000Z", next_check_at: "2026-10-27T11:00:00.000Z" });
    expect((await tick({}, deps()))[0].outcome).toBe("resumed");
  });

  it("wakes the agent once for the touch that is due, with its written message, and then lets it be", async () => {
    cadence("Priya Nair");
    expect((await tick({}, deps()))[0].outcome).toBe("resumed");
    const note = String(((run.mock.calls[0] as any[])[1] as any).note);
    expect(note).toContain("touch 1 of 3 to Priya Nair by email");
    expect(note).toContain("dock throughput");
    updateMission(missionId, { next_check_at: "2026-10-27T11:00:00.000Z" });
    expect((await tick({}, deps()))[0].outcome).toBe("checked_nothing_new");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("ends a person's cadence when they reply, before the agent reads it, so no follow-up goes out after it", async () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    appendEvent(missionId, "reply.demo", { from: "Priya Nair", text: "Interested, let's talk." }, { isDemo: true });
    await tick({}, deps());
    expect(getStep(parent.id)).toMatchObject({ state: "stopped", stop_reason: "They replied" });
    expect(listTouches(parent.id).every((t) => t.state === "stopped")).toBe(true);
    const asked = ((run.mock.calls[0] as any[])[1] as any).events;
    expect(asked[0].type).toBe("reply.demo");
  });

  it("does not set aside a decision the seller has not made, for a touch that came due", async () => {
    cadence("Priya Nair");
    updateMission(missionId, { status: "awaiting_seller" });
    appendEvent(missionId, "approval.requested", { interruptId: "i9", kind: "approval", summary: "Email to Priya Nair", draft: {}, reason: "r" });
    expect((await tick({}, deps()))[0].outcome).toBe("checked_nothing_new");
    expect(run).not.toHaveBeenCalled();
  });

  it("still wakes for a touch when the mission is only awaiting the seller because the last run ended with a question", async () => {
    cadence("Priya Nair");
    updateMission(missionId, { status: "awaiting_seller" });
    expect((await tick({}, deps()))[0].outcome).toBe("resumed");
    expect(String(((run.mock.calls[0] as any[])[1] as any).note)).toContain("touch 1 of 3");
  });

  it("keeps the interrupted note when Wake now also offers what came due", async () => {
    cadence("Priya Nair");
    await tick({}, deps());
    run.mockClear();
    appendEvent(missionId, "run.started", { kind: "follow_up" });
    appendEvent(missionId, "run.failed", { message: "model timed out" });
    updateMission(missionId, { next_check_at: "2026-10-27T11:00:00.000Z" });
    await tick({ missionId }, deps());
    const note = String(((run.mock.calls[0] as any[])[1] as any).note);
    expect(note).toMatch(/interrupted before it finished/);
    expect(note).toContain("touch 1 of 3");
  });

  it("offers again, on Wake now, what Aberto was woken for and did not handle, but not on its own timer", async () => {
    cadence("Priya Nair");
    await tick({}, deps());
    run.mockClear();
    updateMission(missionId, { next_check_at: "2026-10-27T11:00:00.000Z" });
    expect((await tick({}, deps()))[0].outcome).toBe("checked_nothing_new");
    expect((await tick({ missionId }, deps()))[0].outcome).toBe("resumed");
    expect(String(((run.mock.calls[0] as any[])[1] as any).note)).toContain("touch 1 of 3");
  });

  it("does not wake a closed deal", async () => {
    const [close] = applyPlanOps(missionId, [{ op: "propose_close", outcome: "lost", why: "They said no." }]);
    resolveProposal(close.id!, "accept");
    appendEvent(missionId, "signal.demo", { summary: "News" }, { isDemo: true });
    expect(await tick({ missionId }, deps())).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it("restarts a first run that stopped before it was done when the seller presses Wake now: nothing was recorded and no fit was judged", async () => {
    // Something is planned, so what is missing is not the play: it is the work before it (no fit was ever judged).
    applyPlanOps(missionId, [{ op: "add_task", summary: "A short sentence the seller can read.", title: "Get a warm introduction", owner: "seller", done_when: "They agree.", due: "2026-11-06", prep: "Dana knows the CFO. Ask her for two lines. If she cannot, I will cold-email him.", why: "A warm way in." }], Date.parse("2026-10-26T10:00:00.000Z"));
    updateMission(missionId, { status: "awaiting_signal", last_checked_at: "2026-10-27T09:50:53.000Z", next_check_at: "2026-10-27T11:00:00.000Z" });
    expect((await tick({ missionId }, deps()))[0].outcome).toBe("resumed");
    expect(String(((run.mock.calls[0] as any[])[1] as any).note)).toMatch(/first run stopped before it finished/);
  });

  it("plans a mission that has people and no plan when the seller presses Wake now, unless a decision is waiting", async () => {
    expect((await tick({ missionId }, deps()))[0].outcome).toBe("resumed");
    expect(String(((run.mock.calls[0] as any[])[1] as any).note)).toMatch(/not laid out the play yet/);
    run.mockClear();
    updateMission(missionId, { status: "awaiting_seller" });
    appendEvent(missionId, "approval.requested", { interruptId: "i1", kind: "approval", summary: "Email to Priya Nair", draft: {}, reason: "r" });
    expect((await tick({ missionId }, deps()))[0].outcome).toBe("checked_nothing_new");
    expect(run).not.toHaveBeenCalled();
  });
});
