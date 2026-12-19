import { describe, expect, it } from "vitest";
import { applyEvent, initialView } from "@/lib/mission-state";
import { pendingItems } from "@/lib/pending";
import type { HumanTask, LokiEvent, Mission, PathStep } from "@/types";

const mission: Mission = { id: "m", company: "Acme", domain: null, goal: "Break into Acme", status: "awaiting_seller", thread_id: "m", last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: "2026-10-20T09:00:00.000Z" };
let seq = 0;
const ev = (type: string, payload: Record<string, unknown>): LokiEvent => ({ seq: ++seq, mission_id: "m", type, payload, is_demo: false, processed_at: null, created_at: "2026-10-26T10:00:00.000Z" });
const step = (over: Partial<PathStep>): PathStep => ({ id: "s1", mission_id: "m", kind: "outreach", title: "Get a first conversation with Dana", summary: null, angle: null, detail: null, person: "Dana", message: null, at: "2026-10-28T09:00:00.000Z", condition: null, draft: null, owner: "agent", done_when: null, parent_id: null, touch_no: null, approval: null, stop_reason: null, why: "w", state: "scheduled", edited_by: "agent", proposal: null, outcome: null, woken_at: null, created_at: "2026-10-24T09:00:00.000Z", updated_at: "2026-10-24T09:00:00.000Z", ...over });
const run = (events: LokiEvent[], over: Partial<Mission> = {}) => events.reduce(applyEvent, initialView({ mission: { ...mission, ...over } }));
const task: HumanTask = { id: "t1", mission_id: "m", person: "Priya", action: "Like her recent posts", why: "w", url: null, suggested_copy: null, status: "open", created_at: "" };

describe("what is waiting on the seller in a mission", () => {
  it("is empty when nothing needs them", () => {
    expect(pendingItems(run([], { status: "awaiting_signal" }))).toEqual([]);
  });
  it("lists approvals, tasks, written messages to approve and proposed changes, each with the key of its row on the path", () => {
    const v = run([
      ev("play.approved", { at: "2026-10-25T09:00:00.000Z" }),
      ev("approval.requested", { interruptId: "i1", kind: "approval", summary: "Email to Ada" }),
      ev("task.created", { task }),
      ev("step.updated", { step: step({ id: "c", state: "proposed", proposal: { kind: "add", why: "A new signal." } }) }),
      ev("step.updated", { step: step({ id: "c2", title: "Cadence two", person: "Sam" }) }),
      ev("step.updated", { step: step({ id: "t1x", kind: "email", parent_id: "c2", touch_no: 1, person: "Sam", approval: "needs_approval", message: { subject: "Hello", body: "Hi Sam" } }) }),
    ]);
    const items = pendingItems(v);
    expect(items.map((i) => [i.kind, i.key])).toEqual([["approval", "p-i1"], ["task", "t-t1"], ["proposal", "s-c"], ["sequence", "s-c2"]]);
    expect(items.find((i) => i.kind === "task")).toMatchObject({ title: "Like her recent posts", person: "Priya" });
    expect(items.find((i) => i.kind === "sequence")).toMatchObject({ title: "Approve the new messages for Sam", person: "Sam" });
    expect(items.find((i) => i.kind === "sequence")!.detail).toMatch(/1 message written/);
  });
  it("leads with the one approval for the whole play until it is approved, and then never lists the sequences' messages one by one", () => {
    const events = [ev("step.updated", { step: step({ id: "c2", title: "Cadence two", person: "Sam" }) }), ev("step.updated", { step: step({ id: "t1x", kind: "email", parent_id: "c2", touch_no: 1, person: "Sam", approval: "needs_approval", message: { subject: "Hello", body: "Hi Sam" } }) })];
    const before = pendingItems(run(events));
    expect(before.map((i) => [i.kind, i.key])).toEqual([["play", "play"]]);
    expect(before[0]).toMatchObject({ title: "Approve the play for Acme" });
    expect(before[0].detail).toMatch(/1 sequence · 1 message/);
    expect(pendingItems(run([...events, ev("play.approved", { at: "2026-10-25T09:00:00.000Z" })])).map((i) => i.kind)).toEqual(["sequence"]);
  });
  it("is empty for a mission that has closed", () => {
    expect(pendingItems(run([ev("task.created", { task }), ev("mission.closed", { outcome: "lost" })]))).toEqual([]);
  });
});
