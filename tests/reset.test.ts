import { beforeEach, describe, expect, it } from "vitest";
import { resetCheckpointerForTests } from "@/agent/agent";
import { resetDbForTests } from "@/store/db";
import { createTouch, getResource, listTouches, saveResource } from "@/store/linkedin";
import { createMission, getFit, listMissions, saveFit } from "@/store/missions";
import { deleteMission, resetDemo } from "@/store/reset";
import { appendEvent, listEventsAfter } from "@/store/events";
import { listStakeholders, upsertStakeholder } from "@/store/people";
import { insertStep, listSteps } from "@/store/steps";
import { createHumanTask, listHumanTasks } from "@/store/work";
import { addMemory, getProfile, listMemoriesFor, saveProfile } from "@/store/seller";
import { DEFAULT_RULES } from "@/store/seller";

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  process.env.LOKI_CHECKPOINT_PATH = ":memory:";
  resetDbForTests();
  resetCheckpointerForTests();
});

describe("resetDemo", () => {
  it("clears missions and LinkedIn touches but keeps the playbook and the hidden LinkedIn plumbing", async () => {
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
    const mission = createMission({ company: "Acme", goal: "g" });
    createTouch({ mission_id: mission.id, stakeholder_id: "s1", touch_type: "connect", target_url: "https://linkedin.com/in/me", intended_url: null, note: "Hi", followup: null, message: null, campaign_id: 42 });
    saveFit(mission.id, { verdict: "weak", reasons: ["r"], alternative: null, evidence: [] });
    saveResource("campaign:connect:v1", { list_id: 5, campaign_id: 42, version: 1, started: true });
    await resetDemo("demo");
    expect(listMissions("demo")).toHaveLength(0);
    expect(listTouches(mission.id)).toHaveLength(0);
    expect(getFit(mission.id)).toBeNull();
    expect(getProfile("demo").playbook_text).toBe("b");
    expect(getResource("campaign:connect:v1")).toMatchObject({ campaign_id: 42 });
  });
});

/** One mission with a record in every table that hangs off it. */
function busyMission(company: string, user_id = "demo") {
  const m = createMission({ company, goal: "g", user_id });
  upsertStakeholder({ name: "Ada Lee", title: "VP Eng", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 3, profile_url: null, rationale: null, mission_id: m.id });
  insertStep({ mission_id: m.id, kind: "task", title: "Call", why: "w", state: "scheduled", edited_by: "agent" });
  createHumanTask({ mission_id: m.id, person: "Ada", action: "x", why: "w", url: null, suggested_copy: null });
  createTouch({ mission_id: m.id, stakeholder_id: "s1", touch_type: "connect", target_url: "https://linkedin.com/in/me", intended_url: null, note: "Hi", followup: null, message: null, campaign_id: 42 });
  saveFit(m.id, { verdict: "weak", reasons: ["r"], alternative: null, evidence: [] });
  appendEvent(m.id, "run.started", {});
  return m;
}

describe("deleteMission", () => {
  it("removes one mission and everything in it, and leaves the others alone", async () => {
    const gone = busyMission("Acme");
    const kept = busyMission("Globex");
    await deleteMission(gone.id);
    expect(listMissions("demo").map((m) => m.company)).toEqual(["Globex"]);
    for (const id of [gone.id, kept.id]) {
      const n = id === gone.id ? 0 : 1;
      expect(listStakeholders(id)).toHaveLength(n);
      expect(listSteps(id)).toHaveLength(n);
      expect(listHumanTasks(id)).toHaveLength(n);
      expect(listTouches(id)).toHaveLength(n);
      expect(listEventsAfter(id, 0)).toHaveLength(n);
      expect(getFit(id) === null).toBe(n === 0);
    }
  });

  it("forgets what it learned about that account but keeps lessons for every future account", async () => {
    const gone = busyMission("Acme");
    const kept = busyMission("Globex");
    addMemory({ scope: "account", kind: "strategy", text: "Acme only buys in Q4", source_mission_id: gone.id });
    addMemory({ scope: "future", kind: "strategy", text: "Lead with the security review", source_mission_id: gone.id });
    await deleteMission(gone.id);
    expect(listMemoriesFor(kept.id).map((m) => m.text)).toEqual(["Lead with the security review"]);
  });

  it("keeps a lesson to one user", async () => {
    const mine = busyMission("Acme", "a");
    const theirs = busyMission("Globex", "b");
    addMemory({ scope: "future", kind: "strategy", text: "Lead with the security review", source_mission_id: mine.id });
    await deleteMission(mine.id);
    expect(listMemoriesFor(theirs.id)).toEqual([]);
    expect(listMemoriesFor(busyMission("Initech", "a").id).map((m) => m.text)).toEqual(["Lead with the security review"]);
  });

  it("does nothing for a mission that does not exist", async () => {
    busyMission("Acme");
    await deleteMission("nope");
    expect(listMissions("demo")).toHaveLength(1);
  });
});
