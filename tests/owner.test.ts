import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/agent/agent", () => ({ getCheckpointer: () => ({}) }));

import { resetDbForTests } from "@/store/db";
import { ownedMission, ownedMissionOf } from "@/lib/owner";
import { createMission, listMissions } from "@/store/missions";
import { upsertStakeholder } from "@/store/people";
import { resetDemo } from "@/store/reset";
import { addMemory, listMemoriesFor, profileForMission, saveProfile } from "@/store/seller";
import { insertStep } from "@/store/steps";
import { createHumanTask } from "@/store/work";

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
});

const texts = { products_text: "p", icp_text: "i", playbook_text: "b" };
function seed(user: string) {
  const m = createMission({ company: `Co-${user}`, goal: "g", user_id: user });
  const stakeholder = upsertStakeholder({ name: "Ada", title: "VP", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 3, profile_url: null, rationale: null, mission_id: m.id });
  const step = insertStep({ mission_id: m.id, kind: "task", title: "Call", why: "w", state: "scheduled", edited_by: "agent" });
  const task = createHumanTask({ mission_id: m.id, person: "Ada", action: "x", why: "w", url: null, suggested_copy: null });
  return { m, stakeholder, step, task };
}

describe("per-user data", () => {
  it("hides a user's mission, step, stakeholder and task from another user", () => {
    const a = seed("a");
    expect(ownedMission("a", a.m.id)).not.toBeNull();
    expect(ownedMission("b", a.m.id)).toBeNull();
    expect(ownedMissionOf("b", "path_step", a.step.id)).toBeNull();
    expect(ownedMissionOf("b", "stakeholder", a.stakeholder.id)).toBeNull();
    expect(ownedMissionOf("b", "human_task", a.task.id)).toBeNull();
    expect(ownedMissionOf("a", "human_task", a.task.id)?.id).toBe(a.m.id);
    expect(ownedMissionOf("a", "human_task", "nope")).toBeNull();
  });
  it("lists only the user's missions", () => {
    seed("a");
    seed("b");
    expect(listMissions("a").map((m) => m.company)).toEqual(["Co-a"]);
    expect(listMissions("nobody")).toEqual([]);
  });
  it("keeps another user's future memories out", () => {
    const a = seed("a");
    const b = seed("b");
    addMemory({ scope: "future", kind: "preference", text: "A's habit", source_mission_id: a.m.id });
    expect(listMemoriesFor(a.m.id)).toHaveLength(1);
    expect(listMemoriesFor(b.m.id)).toHaveLength(0);
  });
  it("resets only the caller's missions", async () => {
    const a = seed("a");
    seed("b");
    await resetDemo("b");
    expect(listMissions("b")).toHaveLength(0);
    expect(listMissions("a").map((m) => m.id)).toEqual([a.m.id]);
    expect(ownedMissionOf("a", "path_step", a.step.id)).not.toBeNull();
  });
  it("gives a mission its owner's rules", () => {
    const a = seed("a");
    const b = seed("b");
    saveProfile("a", { ...texts, rules: { approve_play: false, approve_replies: true } });
    saveProfile("b", { ...texts, rules: { approve_play: true, approve_replies: true } });
    expect(profileForMission(a.m.id).rules.approve_play).toBe(false);
    expect(profileForMission(b.m.id).rules.approve_play).toBe(true);
  });
});
