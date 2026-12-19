import { describe, expect, it } from "vitest";
import { buildStory, DEMO_TOPICS, STORY_STAGES, type StagedScenario } from "@/demo/scenarios";
import type { RelationshipStatus, Stakeholder } from "@/types";

let n = 0;
const person = (name: string, role: string, priority: number, extra: Partial<Stakeholder> = {}): Stakeholder => ({
  id: `s${++n}`, mission_id: "m", name, title: null, role_hypothesis: role, evidence: [], confidence: "low", relationship_status: "identified",
  is_missing_role: false, priority, prev_priority: null, profile_url: null, rationale: null, email: null, email_status: null, email_note: null, photo_url: null, updated_at: "",
  ...extra,
});

function team() {
  const bea = person("Bea Moreno", "economic_buyer", 5);
  const arun = person("Arun Mehta", "technical_evaluator", 4, { title: "Senior Director of Engineering" });
  const rafael = person("Rafael Ortiz", "business_user", 2);
  const gareth = person("Gareth Lind", "potential_champion", 1);
  const missing = person("Not found yet", "security_reviewer", 3, { is_missing_role: true });
  return { bea, arun, rafael, gareth, people: [bea, arun, rafael, gareth, missing] };
}
const at = (p: Stakeholder, status: RelationshipStatus) => Object.assign(p, { relationship_status: status });
const story = (people: Stakeholder[], history: StagedScenario[] = [], sequenced = ["Gareth Lind", "Rafael Ortiz"], sellerCompany = "Resend") =>
  buildStory({ company: "crustdata", people, sequenced, history, sellerCompany, now: new Date("2026-12-19T10:00:00Z") });
const ids = (s: ReturnType<typeof story>) => s.scenarios.map((x) => x.id);

describe("buildStory", () => {
  it("offers nothing before Aberto has found anyone real", () => {
    const s = story([person("Not found yet", "security_reviewer", 3, { is_missing_role: true })]);
    expect(s.scenarios).toEqual([]);
    expect(s.note).toMatch(/found people/);
  });

  it("starts with the first person Aberto is working, at the first touch, and stays about real people", () => {
    const t = team();
    const s = story(t.people);
    expect(s.person?.name).toBe("Gareth Lind");
    expect(s.stage).toBe("first_touch");
    expect(ids(s)).toEqual(expect.arrayContaining(["meeting", "referral", "not-now", "stop", "out-of-office", "bounced"]));
    for (const sc of s.scenarios) {
      expect(sc.about.name).toBe("Gareth Lind");
      expect(sc.text).not.toContain("Not found yet");
    }
    expect(s.scenarios.find((x) => x.id === "referral")?.text).toContain("Bea Moreno, who I report to, holds the vendor budget");
    expect(s.scenarios.find((x) => x.id === "out-of-office")?.text).toContain("until January 6");
  });

  it("walks the happy path one stage at a time, with exactly one next step at each", () => {
    const t = team();
    const history: StagedScenario[] = [];
    const walked: string[] = [];
    for (let guard = 0; guard < 10; guard++) {
      const s = story(t.people, history);
      if (s.stage === "signed") break;
      walked.push(s.stage!);
      const next = s.scenarios.filter((x) => x.next);
      expect(next).toHaveLength(1);
      expect(s.scenarios.some((x) => x.tone === "tough")).toBe(true);
      history.push({ scenario: next[0].id, person_id: t.gareth.id });
      if (next[0].kind === "reply") at(t.gareth, "replied");
      if (next[0].advances) at(t.gareth, next[0].advances);
    }
    expect(walked).toEqual(STORY_STAGES.map((x) => x.id));
    const done = story(t.people, history);
    expect(done.scenarios).toEqual([]);
    expect(done.note).toMatch(/whole story/);
  });

  it("offers what fits the stage: a call only once one is booked, a champion only after meeting", () => {
    const t = team();
    at(t.gareth, "replied");
    expect(ids(story(t.people))).not.toContain("call-went-well");
    expect(ids(story(t.people, [{ scenario: "call-booked", person_id: t.gareth.id }]))).toContain("call-went-well");
    expect(ids(story(t.people))).not.toContain("champion");
    at(t.gareth, "meeting_held");
    expect(ids(story(t.people))).toContain("champion");
  });

  it("moves on to the next person when someone asks to stop, bounces or leaves", () => {
    const t = team();
    at(t.gareth, "replied");
    const s = story(t.people, [{ scenario: "stop", person_id: t.gareth.id }]);
    expect(s.person?.name).toBe("Rafael Ortiz");
    expect(s.stage).toBe("first_touch");
  });

  it("follows the person a contact pointed to", () => {
    const t = team();
    at(t.gareth, "replied");
    const s = story(t.people, [{ scenario: "referral", person_id: t.gareth.id, to_id: t.bea.id }]);
    expect(s.person?.name).toBe("Bea Moreno");
    expect(s.stage).toBe("first_touch");
  });

  it("goes back to whoever handed off when the person they pointed to says no, and never names someone who is out", () => {
    const t = team();
    at(t.gareth, "replied");
    at(t.bea, "replied");
    const s = story(t.people, [{ scenario: "referral", person_id: t.gareth.id, to_id: t.bea.id }, { scenario: "stop", person_id: t.bea.id }]);
    expect(s.person?.name).toBe("Gareth Lind");
    for (const sc of s.scenarios) expect(sc.text).not.toContain("Bea");
  });

  it("says so when everyone has left the story", () => {
    const solo = person("Ada Lee", "influencer", 2);
    const s = story([solo], [{ scenario: "bounced", person_id: solo.id }], []);
    expect(s.person).toBeNull();
    expect(s.note).toMatch(/new mission/);
  });

  it("copes with a team of one", () => {
    const s = story([person("Ada Lee", "influencer", 2)], [], []);
    expect(ids(s)).not.toContain("referral");
    expect(s.scenarios.find((x) => x.id === "out-of-office")?.text).not.toContain("urgent requests");
  });
});

describe("what the demo teaches the graph", () => {
  // Every scenario at every stage, for a lead who has been through each one.
  function everyScenario(t = team(), sellerCompany = "Resend") {
    const all = [];
    for (const [status, history] of [
      ["identified", []],
      ["replied", []],
      ["replied", [{ scenario: "call-booked", person_id: t.gareth.id }]],
      ["meeting_held", []],
      ["confirmed_advocate", []],
      ["confirmed_advocate", [{ scenario: "buyer-yes", person_id: t.gareth.id }]],
    ] as [RelationshipStatus, StagedScenario[]][]) {
      at(t.gareth, status);
      all.push(...story(t.people, history, undefined, sellerCompany).scenarios);
    }
    return all;
  }

  it("only ever names the people Aberto found, the seller's company and the two shared topics", () => {
    const t = team();
    const allowed = new Set([...t.people.filter((p) => !p.is_missing_role).map((p) => p.name), "Resend", DEMO_TOPICS.budget, DEMO_TOPICS.security]);
    const facts = everyScenario(t).flatMap((sc) => sc.graph ?? []);
    expect(facts.length).toBeGreaterThan(5);
    for (const f of facts) {
      expect(allowed).toContain(f.from.name);
      expect(allowed).toContain(f.to.name);
      expect(["REPORTS_TO", "OWNS", "INTRODUCED", "CHAMPIONS", "CAN_BLOCK"]).toContain(f.relation);
      expect(f.confidence).toBeGreaterThan(0);
      expect(f.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("keeps a few facts per scenario, and none for news with no org fact in it", () => {
    const all = everyScenario();
    for (const sc of all) expect((sc.graph ?? []).length).toBeLessThanOrEqual(3);
    for (const id of ["meeting", "no-show", "went-quiet", "out-of-office", "bounced", "budget-freeze", "signed"]) {
      const sc = all.find((x) => x.id === id);
      expect(sc?.graph ?? []).toEqual([]);
      expect(sc?.graph_note).toBeFalsy();
    }
  });

  it("states each fact in the scenario's own words, and marks a guess as inferred", () => {
    const all = everyScenario();
    // A reply is in the sender's own voice, so they are "I" rather than their name.
    const named = (sc: (typeof all)[number], name: string) => sc.text.includes(name) || (sc.kind === "reply" && name === sc.about.name);
    for (const sc of all) for (const f of sc.graph ?? []) {
      expect(named(sc, f.from.name)).toBe(true);
      if (f.to.type === "Person") expect(named(sc, f.to.name)).toBe(true);
    }
    const buildIt = all.find((x) => x.id === "build-it")!.graph![0];
    expect(buildIt).toMatchObject({ relation: "CAN_BLOCK", basis: "inferred", from: { name: "Arun Mehta" }, to: { name: "Resend", type: "Company" } });
    expect(all.find((x) => x.id === "champion")!.graph![0]).toMatchObject({ relation: "CHAMPIONS", basis: "known", from: { name: "Gareth Lind" } });
  });

  it("stands the deal for a seller with no company name on a single topic", () => {
    const champion = everyScenario(team(), "").find((x) => x.id === "champion")!;
    expect(champion.graph![0].to).toEqual({ name: "Your product", type: "Topic" });
  });

  it("sends someone leaving to the graph's own reading, which can end their old job", () => {
    const left = everyScenario().filter((x) => x.id === "left");
    expect(left.length).toBeGreaterThan(0);
    for (const sc of left) expect(sc.graph_note).toBe(true);
  });
});
