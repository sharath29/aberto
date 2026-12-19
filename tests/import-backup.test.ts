import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests, getDb } from "@/store/db";
import { listEventsAfter } from "@/store/events";
import { getBrief, listSteps } from "@/store/steps";
import { getFit, getMission } from "@/store/missions";
import { listStakeholders } from "@/store/people";
import { listHumanTasks } from "@/store/work";
import { applyEvent, initialView } from "@/lib/mission-state";
import { importBackup, type Backup } from "@/store/import-backup";

const id = "m1";
const step = (over: Record<string, unknown>) => ({ id: "s1", mission_id: id, kind: "outreach", title: "Get a first conversation with Ada", summary: "Four emails.", detail: null, person: "Ada Lee", at: "2026-10-28T09:00:00.000Z", condition: null, draft: null, owner: "agent", done_when: "A meeting is booked.", parent_id: null, touch_no: null, approval: null, stop_reason: null, message: null, angle: "Ada runs ramp.", why: "She is closest.", state: "scheduled", edited_by: "agent", proposal: null, outcome: null, woken_at: null, created_at: "2026-10-27T09:00:00.000Z", updated_at: "2026-10-27T09:00:00.000Z", _metadata: { thread: "x" }, ...over });
const ev = (type: string, payload: Record<string, unknown>, n: number) => ({ seq: n, mission_id: id, type, payload, is_demo: false, processed_at: null, created_at: `2026-10-27T10:0${n}:00.000Z` });
const person = { id: "p1", mission_id: id, name: "Ada Lee", title: "Director of Platform", role_hypothesis: "potential_champion", evidence: [{ claim: "Runs platform", source_url: "https://x" }], confidence: "medium", relationship_status: "meeting_held", is_missing_role: false, priority: 1, prev_priority: null, profile_url: "https://l/ada", rationale: null, email: "a@x.com", email_status: "found", email_note: null, photo_url: null, updated_at: "2026-10-27T09:30:00.000Z" };
const backup = (): Backup => ({
  missions: [{ id }],
  detail: {
    [id]: {
      snapshot: { mission: { id, company: "Acme", domain: "acme.com", goal: "Break into Acme", status: "awaiting_seller", thread_id: id, last_checked_at: null, next_check_at: "2026-10-27T11:00:00.000Z", follow_up_at: null, follow_up_note: null, summary: null, created_at: "2026-10-27T09:00:00.000Z", logo_url: "https://logo", play_approved_at: "2026-10-27T10:30:00.000Z", _metadata: { a: 1 } } as any, stakeholders: [person as any], tasks: [{ id: "t1", mission_id: id, person: "Ada Lee", action: "Call Ada", why: "She accepted", url: null, suggested_copy: null, status: "open", created_at: "2026-10-27T10:00:00.000Z", details: "Two lines." } as any] },
      events: [
        ev("stakeholder.updated", { stakeholder: person }, 1),
        ev("step.updated", { step: step({ state: "proposed" }) }, 2),
        ev("step.updated", { step: step({ state: "scheduled", title: "Get a first conversation with Ada Lee" }) }, 3),
        ev("brief.updated", { brief: { mission_id: id, headline: "A strong fit", sections: [{ label: "Why", text: "Hiring.", basis: "known" }], updated_at: "2026-10-27T10:00:00.000Z" } }, 4),
        ev("fit.assessed", { verdict: "strong", reasons: ["fits"], alternative: null, overridden: false }, 5),
        { ...ev("signal.demo", { summary: "Ada changed jobs" }, 6), is_demo: true },
      ] as any,
    },
  },
});

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
});

describe("importing saved missions into a database file", () => {
  it("brings back the mission, its people, plan steps, brief, fit and tasks, using the last version of each", () => {
    const r = importBackup(getDb(), backup());
    expect(r).toEqual({ imported: [id], skipped: [] });
    expect(getMission(id)).toMatchObject({ company: "Acme", logo_url: "https://logo", play_approved_at: "2026-10-27T10:30:00.000Z", next_check_at: "2026-10-27T11:00:00.000Z" });
    expect(listStakeholders(id)).toMatchObject([{ name: "Ada Lee", relationship_status: "meeting_held", email: "a@x.com", is_missing_role: false }]);
    expect(listStakeholders(id)[0].evidence).toEqual([{ claim: "Runs platform", source_url: "https://x" }]);
    expect(listSteps(id)).toMatchObject([{ id: "s1", state: "scheduled", title: "Get a first conversation with Ada Lee", angle: "Ada runs ramp." }]);
    expect(getBrief(id)).toMatchObject({ headline: "A strong fit" });
    expect(getFit(id)).toMatchObject({ verdict: "strong" });
    expect(listHumanTasks(id)).toMatchObject([{ action: "Call Ada", status: "open", details: "Two lines." }]);
  });

  it("keeps the events whole and in order, so the screens replay exactly as they did, and leaves none waiting to wake the agent", () => {
    importBackup(getDb(), backup());
    const events = listEventsAfter(id, 0);
    expect(events.map((e) => e.type)).toEqual(["stakeholder.updated", "step.updated", "step.updated", "brief.updated", "fit.assessed", "signal.demo"]);
    expect(events.every((e) => e.processed_at)).toBe(true);
    const view = events.reduce(applyEvent, initialView({ mission: getMission(id)! }));
    const original = backup().detail[id].events.reduce(applyEvent, initialView({ mission: getMission(id)! }));
    expect(Object.keys(view.steps)).toEqual(Object.keys(original.steps));
    expect(Object.keys(view.stakeholders)).toEqual(Object.keys(original.stakeholders));
    expect(view.brief?.headline).toBe("A strong fit");
  });

  it("leaves a mission that is already in the file alone, so running it twice changes nothing", () => {
    importBackup(getDb(), backup());
    const again = importBackup(getDb(), backup());
    expect(again).toEqual({ imported: [], skipped: [id] });
    expect(listEventsAfter(id, 0)).toHaveLength(6);
    expect(listSteps(id)).toHaveLength(1);
  });
});
