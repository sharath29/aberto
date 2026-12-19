import { describe, expect, it } from "vitest";
import { applyEvent, initialView } from "@/lib/mission-state";
import { waitingOn } from "@/lib/path-model";
import type { LokiEvent, Mission, Stakeholder } from "@/types";

const mission: Mission = { id: "m", company: "Acme", domain: null, goal: "Break into Acme", status: "working", thread_id: "m", last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: "" };
let seq = 0;
const ev = (type: string, payload: Record<string, unknown> = {}, over: Partial<LokiEvent> = {}): LokiEvent => ({ seq: ++seq, mission_id: "m", type, payload, is_demo: false, processed_at: null, created_at: "2026-10-18T00:00:00Z", ...over });
const person = (over: Partial<Stakeholder> = {}): Stakeholder => ({ id: "s1", mission_id: "m", name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 3, prev_priority: null, profile_url: null, rationale: null, email: null, email_status: null, email_note: null, photo_url: null, updated_at: "", ...over });
const plan = (headline: string, trigger: number | null) => ({ id: seq + 100, mission_id: "m", headline, steps: [], reason: "r", trigger_event_id: trigger, created_at: "" });
const fresh = () => { seq = 0; return initialView({ mission }); };

describe("applyEvent", () => {
  it("ignores an event it has already applied (reconnect replay)", () => {
    let v = fresh();
    const e = ev("agent.message", { text: "hi" });
    v = applyEvent(v, e);
    const again = applyEvent(v, e);
    expect(again.feed).toHaveLength(1);
    expect(again.lastSeq).toBe(e.seq);
  });

  it("shows one feed row per tool call whose status changes when the result arrives", () => {
    let v = fresh();
    v = applyEvent(v, ev("tool.call", { actionId: "a1", tool: "find_people", why: "look for champions" }));
    expect(v.feed[0]).toMatchObject({ key: "a-a1", status: "running", title: "Looking for people", detail: "look for champions" });
    v = applyEvent(v, ev("tool.result", { actionId: "a1", tool: "find_people", status: "executed", summary: "Found 10 people via Crustdata" }));
    expect(v.feed).toHaveLength(1);
    expect(v.feed[0]).toMatchObject({ status: "executed", result: "Found 10 people via Crustdata" });
  });

  it("upserts stakeholders", () => {
    let v = fresh();
    v = applyEvent(v, ev("stakeholder.updated", { stakeholder: person() }));
    v = applyEvent(v, ev("stakeholder.updated", { stakeholder: person({ priority: 1, prev_priority: 3 }) }));
    expect(Object.keys(v.stakeholders)).toEqual(["s1"]);
    expect(v.stakeholders.s1.priority).toBe(1);
  });

  it("opens a replan only for a plan triggered by an event, and points at the stakeholder who moved", () => {
    let v = fresh();
    v = applyEvent(v, ev("plan.updated", { plan: plan("First plan", null) }));
    expect(v.replan).toBeNull();
    v = applyEvent(v, ev("run.started", { kind: "heartbeat" }));
    v = applyEvent(v, ev("stakeholder.updated", { stakeholder: person({ priority: 1, prev_priority: 5 }) }));
    v = applyEvent(v, ev("plan.updated", { plan: plan("Approach Ada first", 7) }));
    expect(v.plans.current?.headline).toBe("Approach Ada first");
    expect(v.plans.previous?.headline).toBe("First plan");
    expect(v.replan?.stakeholderId).toBe("s1");
  });

  it("tracks pending approvals until they are resolved", () => {
    let v = fresh();
    v = applyEvent(v, ev("approval.requested", { interruptId: "i1", kind: "approval", summary: "Email to Ada" }));
    expect(Object.keys(v.pending)).toEqual(["i1"]);
    v = applyEvent(v, ev("approval.resolved", { interruptId: "i1", decision: "approve" }));
    expect(v.pending).toEqual({});
  });

  it("follows run state and marks staged events as demo", () => {
    let v = fresh();
    v = applyEvent(v, ev("run.ended", { state: "awaiting_seller" }));
    expect(v.status).toBe("awaiting_seller");
    v = applyEvent(v, ev("signal.demo", { summary: "Ada spoke about migrations", source_url: "https://demo" }, { is_demo: true }));
    expect(v.feed.at(-1)).toMatchObject({ kind: "signal", isDemo: true });
    v = applyEvent(v, ev("run.started", { kind: "heartbeat" }));
    expect(v.status).toBe("working");
  });

  it("phrases a loaded preference the way the seller said it", () => {
    let v = fresh();
    v = applyEvent(v, ev("memory.loaded", { text: "No executives first." }));
    expect(v.feed[0].title).toBe("Applying your preference: No executives first.");
  });

  it("reports a failed run in plain words and returns control to the seller", () => {
    let v = fresh();
    v = applyEvent(v, ev("run.failed", { message: "model down" }));
    expect(v.status).toBe("awaiting_seller");
    expect(v.feed[0]).toMatchObject({ status: "failed", detail: "model down" });
  });

  it("removes a stakeholder that Loki cleared", () => {
    let v = fresh();
    v = applyEvent(v, ev("stakeholder.updated", { stakeholder: person() }));
    v = applyEvent(v, ev("stakeholder.removed", { id: "s1" }));
    expect(v.stakeholders).toEqual({});
  });

  it("words a system pause differently from the seller's own decision", () => {
    let v = fresh();
    v = applyEvent(v, ev("approval.resolved", { interruptId: "i1", decision: "defer", by: "system" }));
    expect(v.feed[0].title).toMatch(/something new/i);
    v = applyEvent(v, ev("approval.resolved", { interruptId: "i2", decision: "defer" }));
    expect(v.feed[1].title).toBe("You decided to handle it later");
  });

  it("tells the seller what a lookup found, missed, or could not do", () => {
    let v = fresh();
    v = applyEvent(v, ev("enrich.found", { name: "Ada Lee", email: "ada@acme.com", status: "HIGH_PROBABILITY" }));
    v = applyEvent(v, ev("enrich.not_found", { name: "Bo Chen" }));
    v = applyEvent(v, ev("enrich.failed", { name: "Cy Diaz", message: "credits exhausted" }));
    expect(v.feed[0].title).toContain("Ada Lee");
    expect(v.feed[0].detail).toContain("ada@acme.com");
    expect(v.feed[1].title).toMatch(/no email/i);
    expect(v.feed[2]).toMatchObject({ status: "failed", detail: "credits exhausted" });
  });

  it("shows each LinkedIn step as it really happens and remembers it per person", () => {
    let v = fresh();
    v = applyEvent(v, ev("linkedin.touch", { touchId: "t1", stakeholderId: "s1", name: "Ada Lee", status: "queued", label: "Queued" }));
    expect(v.feed[0]).toMatchObject({ title: "LinkedIn: Queued, Ada Lee", status: "queued" });
    v = applyEvent(v, ev("linkedin.touch", { touchId: "t1", stakeholderId: "s1", name: "Ada Lee", status: "connection_sent", label: "Connection request sent" }));
    expect(v.linkedin.s1).toEqual({ status: "connection_sent", label: "Connection request sent" });
    expect(v.feed[1]).toMatchObject({ status: "executed" });
  });
  it("shows a real LinkedIn reply without the DEMO badge", () => {
    let v = fresh();
    v = applyEvent(v, ev("reply.linkedin", { from: "Ada Lee", text: "Sure, Tuesday works.", via: "your test profile" }));
    expect(v.feed[0]).toMatchObject({ kind: "reply", title: "Reply from Ada Lee on LinkedIn", detail: "Sure, Tuesday works. (via your test profile)" });
    expect(v.feed[0].isDemo).toBeUndefined();
    expect(v.demoTriggers).toEqual([]);
  });

  it("shows the fit verdict, and that the seller chose to pursue anyway", () => {
    let v = fresh();
    expect(v.fit).toBeNull();
    v = applyEvent(v, ev("fit.assessed", { verdict: "weak", reasons: ["No sales team", "Tiny"], alternative: "its portfolio companies", overridden: false }));
    expect(v.fit).toEqual({ verdict: "weak", reasons: ["No sales team", "Tiny"], alternative: "its portfolio companies", overridden: false });
    expect(v.feed[0]).toMatchObject({ title: "Fit: weak", detail: "No sales team. Tiny" });
    v = applyEvent(v, ev("fit.overridden", {}));
    expect(v.fit!.overridden).toBe(true);
  });

  it("keeps a list of other companies Loki suggested starting a mission for, once each", () => {
    let v = fresh();
    v = applyEvent(v, ev("mission.suggested", { company: "Domino's Pizza", domain: "dominos.com", why: "You asked for a different account" }));
    v = applyEvent(v, ev("mission.suggested", { company: "Domino's Pizza", domain: "dominos.com", why: "again" }));
    expect(v.suggestions).toEqual([{ company: "Domino's Pizza", domain: "dominos.com", why: "You asked for a different account" }]);
    expect(v.feed).toEqual([]);
  });

  it("does not show the closing step as its own row, because the message already says it", () => {
    let v = fresh();
    v = applyEvent(v, ev("tool.call", { actionId: "z1", tool: "finish_run", why: "" }));
    v = applyEvent(v, ev("tool.result", { actionId: "z1", tool: "finish_run", status: "executed", summary: "The whole message again" }));
    expect(v.feed).toEqual([]);
    expect(v.lastSeq).toBeGreaterThan(0);
  });

  it("passes along a warning about a found email", () => {
    let v = fresh();
    v = applyEvent(v, ev("enrich.found", { name: "Ada Lee", email: "ada@acme.com", status: "DELIVERABLE", note: "FullEnrich says Ada now works at NewCo." }));
    expect(v.feed[0].detail).toContain("ada@acme.com");
    expect(v.feed[0].detail).toContain("now works at NewCo");
  });
});

describe("whether Aberto is still working", () => {
  const draft = (v: ReturnType<typeof fresh>) => {
    v = applyEvent(v, ev("run.started", { kind: "heartbeat" }));
    v = applyEvent(v, ev("tool.call", { actionId: "a1", tool: "send_message", why: "Mira asked for Thursday; drafting a reply" }));
    v = applyEvent(v, ev("approval.requested", { interruptId: "i1", kind: "approval", actionId: "a1", tool: "send_message", summary: "Email to Mira Kaur" }));
    return applyEvent(v, ev("run.ended", { state: "awaiting_seller" }));
  };

  it("shows a message waiting for approval as waiting, not as still being written, once the run ends", () => {
    const v = draft(fresh());
    expect(v.status).toBe("awaiting_seller");
    expect(v.feed.find((f) => f.key === "a-a1")).toMatchObject({ status: "awaiting", result: "Waiting for your approval" });
    expect(waitingOn(v)).toBe("approve the email to Mira Kaur");
  });

  it("follows the seller's decision on it", () => {
    let v = draft(fresh());
    v = applyEvent(v, ev("approval.resolved", { interruptId: "i1", decision: "approve" }));
    expect(v.feed.find((f) => f.key === "a-a1")).toMatchObject({ status: "running", result: "Approved, sending" });
    expect(v.feed.at(-1)).toMatchObject({ kind: "system", title: "You approved it" });
    v = applyEvent(v, ev("tool.result", { actionId: "a1", tool: "send_message", status: "executed", summary: "Sent to the test inbox" }));
    expect(v.feed.find((f) => f.key === "a-a1")).toMatchObject({ status: "executed", result: "Sent to the test inbox" });

    let w = draft(fresh());
    w = applyEvent(w, ev("approval.resolved", { interruptId: "i1", by: "system" }));
    expect(w.feed.find((f) => f.key === "a-a1")).toMatchObject({ status: "deferred", result: "Set aside because something new came in" });
    expect(waitingOn(w)).toBeNull();
  });

  it("leaves nothing marked as under way after a run stops or fails", () => {
    let v = fresh();
    v = applyEvent(v, ev("run.started", { kind: "heartbeat" }));
    v = applyEvent(v, ev("tool.call", { actionId: "a2", tool: "find_people" }));
    v = applyEvent(v, ev("run.ended", { state: "awaiting_signal" }));
    expect(v.feed.find((f) => f.key === "a-a2")?.status).toBe("deferred");

    let w = fresh();
    w = applyEvent(w, ev("run.started", { kind: "heartbeat" }));
    w = applyEvent(w, ev("tool.call", { actionId: "a3", tool: "find_people" }));
    w = applyEvent(w, ev("run.failed", { message: "boom" }));
    expect(w.feed.find((f) => f.key === "a-a3")).toMatchObject({ status: "failed", result: "Stopped when the run failed" });
  });

  it("keeps a name's own capitals when it says what to approve", () => {
    let v = fresh();
    v = applyEvent(v, ev("approval.requested", { interruptId: "i2", kind: "approval", summary: "LinkedIn note to Ada Lee" }));
    expect(waitingOn(v)).toBe("approve the LinkedIn note to Ada Lee");
    v = applyEvent(v, ev("scope.requested", { interruptId: "i3", kind: "scope", text: "Keep this for every account?" }));
    expect(waitingOn(v)).toBe("approve the LinkedIn note to Ada Lee");
  });
});

describe("graph.updated", () => {
  it("bumps graphVersion without adding to the feed or the history", () => {
    let v = fresh();
    expect(v.graphVersion).toBe(0);
    const before = { feed: v.feed.length, history: v.history.length };
    v = applyEvent(v, ev("graph.updated", { kind: "episode", nodes: 2, edges: 1 }));
    v = applyEvent(v, ev("graph.updated", { kind: "fact", nodes: 1, edges: 1 }));
    expect(v.graphVersion).toBe(2);
    expect(v.feed).toHaveLength(before.feed);
    expect(v.history).toHaveLength(before.history);
  });

  it("graph.sync (writes queued, or one failed) also bumps graphVersion, so the graph asks how many writes are under way", () => {
    let v = fresh();
    const before = { feed: v.feed.length, history: v.history.length };
    v = applyEvent(v, ev("graph.sync", { pending: 2 }));
    expect(v.graphVersion).toBe(1);
    expect(v.feed).toHaveLength(before.feed);
    expect(v.history).toHaveLength(before.history);
  });
});
