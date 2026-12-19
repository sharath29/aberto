import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/agent/runner", () => ({ isRunning: vi.fn(() => false) }));
let who = "demo";
vi.mock("@/lib/owner", async (orig) => ({ ...((await orig()) as object), currentUserId: vi.fn(async () => who) }));

import { isRunning } from "@/agent/runner";
import { setPlayInvokeForTests } from "@/demo/story";
import { resetDbForTests } from "@/store/db";
import { listEventsAfter } from "@/store/events";
import { createMission } from "@/store/missions";
import { listStakeholders, setRelationshipStatus, upsertStakeholder } from "@/store/people";
import { DEFAULT_RULES, saveProfile } from "@/store/seller";
import { insertStep } from "@/store/steps";
import * as playRoute from "../app/api/demo/scenarios/[missionId]/play/route";
import * as scenariosRoute from "../app/api/demo/scenarios/[missionId]/route";

const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const post = (body: unknown) => new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const base = { title: "Head of GTM", evidence: [], confidence: "low" as const, relationship_status: "identified" as const, is_missing_role: false, profile_url: null, rationale: null };

const written = {
  scenarios: [
    { about: "Gareth Lind", kind: "update", tone: "good", label: "Call went well", text: "Had the call with Gareth. He wants Arun to run a test.", effect: "met", hands_to: null, step: "Hold first call with Gareth Thursday", happy_path: true, facts: [] },
    { about: "Gareth Lind", kind: "reply", tone: "tough", label: "Moved to January", text: "Thursday is Christmas Eve. Can we do the first week of January?", effect: "none", hands_to: null, step: "Hold first call with Gareth Thursday", happy_path: false, facts: [] },
    { about: "Arun Mehta", kind: "reply", tone: "good", label: "Arun replied", text: "Happy to look after the holidays.", effect: "replied", hands_to: null, step: null, happy_path: false, facts: [] },
  ],
};

function setup() {
  saveProfile("demo", { products_text: "Email API", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES, seller_name: "Sam Rivera", seller_company: "Resend" });
  const m = createMission({ company: "crustdata", goal: "g" });
  const gareth = upsertStakeholder({ ...base, name: "Gareth Lind", role_hypothesis: "potential_champion", priority: 3, mission_id: m.id });
  upsertStakeholder({ ...base, name: "Arun Mehta", title: "Director of Engineering", role_hypothesis: "technical_evaluator", priority: 4, mission_id: m.id });
  setRelationshipStatus(gareth.id, "contacted");
  setRelationshipStatus(gareth.id, "replied");
  insertStep({ mission_id: m.id, kind: "meeting", title: "Hold first call with Gareth Thursday", why: "w", state: "scheduled", edited_by: "agent", at: "2026-12-24T14:00:00Z" });
  return { m, gareth };
}
const getPlay = async (id: string) => (await playRoute.GET(new Request("http://x"), params({ missionId: id }))).json();

let calls: string[] = [];
beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
  who = "demo";
  calls = [];
  setPlayInvokeForTests(async (prompt) => {
    calls.push(prompt);
    return written;
  });
});
afterEach(() => setPlayInvokeForTests(null));

describe("scenarios written from the play", () => {
  it("writes them from the play once, and keeps them until it changes", async () => {
    const { m } = setup();
    const first = await getPlay(m.id);
    expect(first.status).toBe("play");
    expect(first.story).toMatchObject({ person: { name: "Gareth Lind" }, stage: "booked", from_play: true });
    expect(first.story.scenarios.map((s: { label: string }) => s.label)).toEqual(["Call went well", "Moved to January", "Arun replied"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('meeting: "Hold first call with Gareth Thursday"');
    expect(calls[0]).toContain("Thu, 24 Dec 2026");

    await getPlay(m.id);
    expect(calls).toHaveLength(1);

    // Aberto moves the call: the play changed, so the model writes again.
    insertStep({ mission_id: m.id, kind: "task", title: "Send Gareth a short agenda", why: "w", state: "scheduled", edited_by: "agent" });
    await getPlay(m.id);
    expect(calls).toHaveLength(2);
  });

  it("stages one, with what it does, and writes afresh for the next step", async () => {
    const { m, gareth } = setup();
    const { story } = await getPlay(m.id);
    const went = story.scenarios.find((s: { label: string }) => s.label === "Call went well");
    const res = await scenariosRoute.POST(post({ id: went.id }), params({ missionId: m.id }));
    expect(res.status).toBe(200);
    expect(listStakeholders(m.id).find((p) => p.id === gareth.id)?.relationship_status).toBe("meeting_held");
    expect(listEventsAfter(m.id, 0).find((e) => e.type === "signal.demo")?.payload).toMatchObject({ scenario: went.id, person_id: gareth.id, summary: went.text, label: "DEMO" });
    // Staged once, it no longer fits: Gareth has met.
    expect((await scenariosRoute.POST(post({ id: went.id }), params({ missionId: m.id }))).status).toBe(409);
    await getPlay(m.id);
    expect(calls).toHaveLength(2);
  });

  it("refuses one that no longer fits where the person is", async () => {
    const { m, gareth } = setup();
    const { story } = await getPlay(m.id);
    const went = story.scenarios.find((s: { label: string }) => s.label === "Call went well");
    setRelationshipStatus(gareth.id, "meeting_held");
    expect((await scenariosRoute.POST(post({ id: went.id }), params({ missionId: m.id }))).status).toBe(409);
  });

  it("stands the script in while Aberto works, and when the model cannot be reached, without keeping the failure", async () => {
    const { m } = setup();
    (isRunning as ReturnType<typeof vi.fn>).mockReturnValueOnce(true);
    const running = await getPlay(m.id);
    expect(running.status).toBe("running");
    expect(running.story.from_play).toBeUndefined();
    expect(calls).toHaveLength(0);

    setPlayInvokeForTests(async () => {
      throw new Error("overloaded");
    });
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const failed = await getPlay(m.id);
    expect(failed.status).toBe("script");
    expect(failed.story.scenarios.map((s: { id: string }) => s.id)).toContain("call-went-well");

    setPlayInvokeForTests(async () => written);
    expect((await getPlay(m.id)).status).toBe("play");
  });

  it("keeps the script when the model writes nothing usable, without asking again for the same play", async () => {
    const { m } = setup();
    setPlayInvokeForTests(async (p) => {
      calls.push(p);
      return { scenarios: [{ ...written.scenarios[0], about: "Somebody Else" }] };
    });
    expect((await getPlay(m.id)).status).toBe("script");
    expect((await getPlay(m.id)).status).toBe("script");
    expect(calls).toHaveLength(1);
  });

  it("is only for the mission's owner", async () => {
    const { m } = setup();
    who = "someone-else";
    expect((await playRoute.GET(new Request("http://x"), params({ missionId: m.id }))).status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});
