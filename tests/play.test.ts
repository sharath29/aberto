import { describe, expect, it } from "vitest";
import { buildPlayPrompt, shapePlayScenarios, type PlayContext, type PlaySuggestions } from "@/demo/play";
import { buildStory, stageOf, type StagedScenario } from "@/demo/scenarios";
import type { RelationshipStatus, Stakeholder } from "@/types";

let n = 0;
const person = (name: string, role: string, priority: number, extra: Partial<Stakeholder> = {}): Stakeholder => ({
  id: `p${++n}`, mission_id: "m", name, title: null, role_hypothesis: role, evidence: [], confidence: "low", relationship_status: "identified",
  is_missing_role: false, priority, prev_priority: null, profile_url: null, rationale: null, email: null, email_status: null, email_note: null, photo_url: null, updated_at: "",
  ...extra,
});
function team(status: RelationshipStatus = "replied") {
  const gareth = person("Gareth Lind", "potential_champion", 1, { relationship_status: status });
  const arun = person("Arun Mehta", "technical_evaluator", 4);
  const bea = person("Bea Moreno", "economic_buyer", 5);
  const missing = person("Not found yet", "security_reviewer", 3, { is_missing_role: true });
  return { gareth, arun, bea, people: [gareth, arun, bea, missing] };
}

type Raw = PlaySuggestions["scenarios"][number];
const raw = (x: Partial<Raw>): Raw => ({ about: "Gareth Lind", kind: "update", tone: "good", label: "Something", text: "Gareth said something.", effect: "none", hands_to: null, step: null, happy_path: false, facts: [], ...x });
const shape = (scenarios: Raw[], t = team(), history: StagedScenario[] = [], meetings = [{ person: null, title: "Hold first call with Gareth Thursday" }]) =>
  shapePlayScenarios({ scenarios }, { people: t.people, history, meetings, stepTitles: ["Hold first call with Gareth Thursday", "Get a first conversation with Arun Mehta"], sellerCompany: "Resend", idPrefix: "play-abc" });

describe("where a person's story stands", () => {
  it("counts a call on the play as booked, even before the status says they replied", () => {
    const t = team("contacted");
    expect(stageOf(t.gareth, [])).toBe("first_touch");
    expect(stageOf(t.gareth, [], [{ person: null, title: "Hold first call with Gareth Thursday" }])).toBe("booked");
    expect(stageOf(t.gareth, [], [{ person: "Arun Mehta", title: "Intro call" }])).toBe("first_touch");
  });

  it("reads the stages a scenario marked, as well as the script's own", () => {
    const t = team("confirmed_advocate");
    expect(stageOf(t.gareth, [{ scenario: "play-x-1", person_id: t.gareth.id, marks: "yes" }])).toBe("yes");
    expect(stageOf(t.gareth, [{ scenario: "buyer-yes", person_id: t.gareth.id }, { scenario: "play-y-2", person_id: t.gareth.id, marks: "signed" }])).toBe("signed");
  });

  it("moves the tracker to Call booked when Aberto put the call on the play", () => {
    const t = team("replied");
    const s = buildStory({ company: "crustdata", people: t.people, sequenced: [], history: [], meetings: [{ person: null, title: "Hold first call with Gareth Thursday" }] });
    expect(s.stage).toBe("booked");
    expect(s.scenarios.find((x) => x.next)?.id).toBe("call-went-well");
  });
});

describe("scenarios written from the play", () => {
  it("keeps what fits and turns each effect into what staging does", () => {
    const out = shape([
      raw({ label: "Call went well", effect: "met", happy_path: true, step: "hold first call with gareth thursday", text: "Had the call with Gareth. He wants Arun to test it." }),
      raw({ label: "Moved to January", tone: "tough", kind: "reply", text: "Can we push to the first week of January?" }),
      raw({ about: "Arun Mehta", label: "Arun replied", kind: "reply", effect: "replied", text: "Happy to look at it after the holidays." }),
      raw({ label: "Gareth left", tone: "tough", effect: "left", text: "Gareth has left crustdata." }),
    ])!;
    expect(out.map((x) => x.label)).toEqual(["Call went well", "Moved to January", "Arun replied", "Gareth left"]);
    expect(out[0]).toMatchObject({ id: "play-abc-1", next: true, advances: "meeting_held", from_play: { effect: "met", step: "Hold first call with Gareth Thursday" }, about: { name: "Gareth Lind" } });
    expect(out[1]).toMatchObject({ kind: "reply", from_play: { effect: "none", step: null } });
    expect(out[1].advances).toBeUndefined();
    expect(out[2]).toMatchObject({ advances: "replied", about: { name: "Arun Mehta" } });
    expect(out[3]).toMatchObject({ ends: true, graph_note: true });
    expect(out.filter((x) => x.next)).toHaveLength(1);
  });

  it("drops anyone Aberto did not find, effects their stage cannot take, bad hand-offs and repeats", () => {
    const out = shape([
      raw({ label: "Good one", effect: "met" }),
      raw({ about: "Priya Shah", label: "Unknown person" }),
      raw({ about: "Not found yet", label: "Missing role" }),
      raw({ label: "Too early", effect: "champion" }),
      raw({ about: "Arun Mehta", label: "Arun met", effect: "met" }),
      raw({ label: "Points nowhere", effect: "handed_off", hands_to: "Someone Else" }),
      raw({ label: "Points to self", effect: "handed_off", hands_to: "Gareth Lind" }),
      raw({ label: "good one", tone: "tough" }),
      raw({ label: "A label that goes on far too long for any button at all" }),
      raw({ label: "Points to boss", kind: "reply", effect: "handed_off", hands_to: "Bea Moreno", text: "Bea owns this, I will introduce you." }),
      raw({ label: "Plain news", tone: "tough" }),
    ])!;
    expect(out.map((x) => x.label)).toEqual(["Good one", "Points to boss", "Plain news"]);
    expect(out[1].refers_to).toMatchObject({ name: "Bea Moreno" });
  });

  it("leaves out anyone the story is done with", () => {
    const t = team();
    const out = shape([raw({ label: "One" }), raw({ about: "Arun Mehta", label: "Two" }), raw({ label: "Three" }), raw({ label: "Four" })], t, [{ scenario: "stop", person_id: t.arun.id }]);
    expect(out?.map((x) => x.label)).toEqual(["One", "Three", "Four"]);
  });

  it("keeps only facts the text states, between people and things the graph already has", () => {
    const out = shape([
      raw({
        label: "Copied manager",
        kind: "reply",
        text: "Copying Bea, my manager, who holds the vendor budget.",
        facts: [
          { from: "Gareth Lind", relation: "REPORTS_TO", to: "Bea Moreno", fact: "Gareth reports to Bea.", guess: false },
          { from: "Bea Moreno", relation: "OWNS", to: "vendor budget", fact: "Bea holds the vendor budget", guess: false },
        ],
      }),
      raw({
        label: "Arun is wary",
        tone: "tough",
        text: "Arun asked whether they could build it in-house.",
        facts: [
          { from: "Arun Mehta", relation: "CAN_BLOCK", to: "resend", fact: "Arun may push to build it", guess: true },
          { from: "Arun Mehta", relation: "OWNS", to: "Data platform", fact: "Arun owns the data platform", guess: false },
        ],
      }),
      raw({
        label: "Unsaid",
        text: "Gareth is keen.",
        facts: [
          { from: "Gareth Lind", relation: "REPORTS_TO", to: "Bea Moreno", fact: "Gareth reports to Bea", guess: false },
          { from: "Gareth Lind", relation: "CHAMPIONS", to: "Acme Corp", fact: "Gareth champions Acme", guess: false },
        ],
      }),
    ])!;
    expect(out[0].graph).toEqual([
      { from: { name: "Gareth Lind", type: "Person" }, relation: "REPORTS_TO", to: { name: "Bea Moreno", type: "Person" }, fact: "Gareth reports to Bea", basis: "known", confidence: 0.85 },
      { from: { name: "Bea Moreno", type: "Person" }, relation: "OWNS", to: { name: "Vendor budget", type: "Topic" }, fact: "Bea holds the vendor budget", basis: "known", confidence: 0.85 },
    ]);
    expect(out[1].graph).toEqual([{ from: { name: "Arun Mehta", type: "Person" }, relation: "CAN_BLOCK", to: { name: "Resend", type: "Company" }, fact: "Arun may push to build it", basis: "inferred", confidence: 0.5 }]);
    expect(out[2].graph).toBeUndefined();
  });

  it("picks one step on the happy path even when the model marks none, or a tough one", () => {
    const out = shape([raw({ label: "Bad", tone: "tough", happy_path: true }), raw({ label: "Fine" }), raw({ label: "Forward", effect: "met" })])!;
    expect(out.filter((x) => x.next).map((x) => x.label)).toEqual(["Forward"]);
    expect(out[0].label).toBe("Forward");
  });

  it("puts a step that moves the lead on ahead of a pleasant one that does not", () => {
    const out = shape([raw({ label: "Confirms the time", kind: "reply", happy_path: true }), raw({ label: "Call went well", effect: "met" }), raw({ label: "Plain", tone: "tough" })])!;
    expect(out.find((x) => x.next)?.label).toBe("Call went well");
  });

  it("gives up, so the script stands in, when too little fits or nothing is good", () => {
    expect(shape([raw({ label: "One" }), raw({ about: "Nobody", label: "Two" })])).toBeNull();
    expect(shape([raw({ label: "A", tone: "tough" }), raw({ label: "B", tone: "tough" }), raw({ label: "C", tone: "tough" })])).toBeNull();
    expect(shapePlayScenarios({ nonsense: true }, { people: [], history: [], meetings: [], stepTitles: [], sellerCompany: "", idPrefix: "x" })).toBeNull();
  });
});

describe("what the model is told", () => {
  const ctx: PlayContext = {
    company: "crustdata",
    today: "Saturday 19 December 2026",
    seller: { name: "Sam Rivera", company: "Resend", sells: "Email API" },
    lead: { name: "Gareth Lind", stage: "booked" },
    people: [
      { name: "Gareth Lind", title: "Head of GTM", role: "potential_champion", status: "replied", stage: "booked", out: false },
      { name: "Rafael Ortiz", title: null, role: "business_user", status: "replied", stage: "replied", out: true },
    ],
    play: [{ when: "Thu, 24 Dec 2026", who: "the seller", kind: "meeting", title: "Hold first call with Gareth Thursday", person: null, condition: null }],
    waiting: ["Approve: Email to Gareth Lind"],
    recent: [{ when: "Sat, 19 Dec 2026", what: "Gareth Lind replied: Could you do Thursday?" }],
    brief: { headline: "Crustdata is a data API.", buying: null, unsure: "What they send email with today." },
  };
  it("gives the play, the people still in it and what each may become", () => {
    const p = buildPlayPrompt(ctx);
    expect(p).toContain('Thu, 24 Dec 2026 · the seller · meeting: "Hold first call with Gareth Thursday"');
    expect(p).toContain("Gareth Lind, Head of GTM (likely potential champion; replied). Effects allowed: none, met, handed_off, out, left");
    expect(p).not.toContain("Rafael Ortiz");
    expect(p).toContain("Approve: Email to Gareth Lind");
    expect(p).toContain("What they send email with today.");
    expect(p).toContain('to "Resend"');
    expect(p).toContain("so its effect is met");
  });
});
