import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/store/db";
import { listEventsAfter } from "@/store/events";
import { createMission, getMission, saveFit } from "@/store/missions";
import { upsertStakeholder } from "@/store/people";
import { DEFAULT_RULES, saveProfile } from "@/store/seller";
import { getStep, listDueSteps, listSteps, listTouches, updateStep } from "@/store/steps";
import { addBusinessDays, businessDaysBetween, nextBusinessDay } from "@/lib/business-days";
import { applyPlanOps, approvePlay, playApproved, touchCheck, dealClosed, describeDue, describePlan, markTouchDone, MAX_OPEN_STEPS, planMissing, rearmTouch, resolveProposal, sellerAddTask, sellerApprove, sellerApproveSequence, sellerApproveTouch, sellerEditStep, sellerRemoveStep, skipTouch, stopCadencesForReply, type PlanOp } from "@/agent/path";

// A Monday. Agent-side dates are checked against this clock; the seller's side uses the real one, so its dates are relative.
const NOW = Date.parse("2026-10-26T10:00:00.000Z");
let missionId: string;
const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const person = (name: string, title = "Director of Platform", over: Record<string, unknown> = {}) =>
  upsertStakeholder({ mission_id: missionId, name, title, role_hypothesis: "potential_champion", evidence: [], confidence: "medium", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: null, rationale: null, ...over });

const ops = (...o: PlanOp[]) => applyPlanOps(missionId, o, NOW);
const one = (o: PlanOp) => ops(o)[0];
const touches = (n = 3): NonNullable<PlanOp["touches"]> =>
  [
    { day: 0, channel: "email" as const, subject: "A note for you", body: "The Dallas hub news and a question about dock throughput.", ask: "20 minutes next week" },
    { day: 3, channel: "email" as const, subject: "A note for you", body: "One insight for her role, with a smaller ask." },
    { day: 8, channel: "email" as const, subject: "A note for you", body: "A short proof point from a similar hub." },
    { day: 13, channel: "email" as const, subject: "A note for you", body: "Close the loop and leave the door open." },
  ].slice(0, n);
const cadence = (who: string, over: Partial<PlanOp> = {}) => one({ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: who, touches: touches(), why: "She is closest to the pain.", ...over });
const task = (title: string, over: Partial<PlanOp> = {}) => one({ op: "add_task", summary: "A short sentence the seller can read.", title, done_when: "They agree or decline.", due: "2026-11-06", why: "Because the evidence says so.", ...over });

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
  saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
  missionId = createMission({ company: "Acme", goal: "Break into Acme" }).id;
  person("Priya Nair", "Director of Platform");
  person("Marcus Webb", "VP Engineering");
  person("Sam Cho", "Staff Engineer");
});

describe("business days", () => {
  it("counts weekdays only, and starts a weekend date on the Monday", () => {
    expect(nextBusinessDay("2026-10-24")).toBe("2026-10-26");
    expect(nextBusinessDay("2026-10-26")).toBe("2026-10-26");
    expect(addBusinessDays("2026-10-27", 0)).toBe("2026-10-27");
    expect(addBusinessDays("2026-10-27", 3)).toBe("2026-10-30");
    expect(addBusinessDays("2026-10-30", 1)).toBe("2026-11-02");
    expect(addBusinessDays("2026-10-24", 1)).toBe("2026-10-27");
    expect(businessDaysBetween("2026-10-27", "2026-11-03")).toBe(5);
  });
});

describe("a cadence", () => {
  it("plans a person's whole outreach: a task with the touches below it, dated in business days", () => {
    const r = cadence("Priya Nair");
    expect(r).toMatchObject({ ok: true, outcome: "applied" });
    const parent = getStep(r.id!)!;
    expect(parent).toMatchObject({ kind: "outreach", owner: "agent", person: "Priya Nair", state: "scheduled", title: "Get a first conversation with Priya Nair" });
    expect(parent.done_when).toMatch(/meeting is booked/);
    const t = listTouches(parent.id);
    expect(t.map((x) => [x.touch_no, x.kind, x.at!.slice(0, 10), x.state])).toEqual([[1, "email", "2026-10-27", "scheduled"], [2, "email", "2026-10-30", "scheduled"], [3, "email", "2026-11-06", "scheduled"]]);
    expect(t[0]).toMatchObject({ message: { subject: "A note for you", body: "The Dallas hub news and a question about dock throughput." }, draft: "A note for you. The Dallas hub news and a question about dock throughput.", detail: "20 minutes next week", parent_id: parent.id });
    // After the last touch the agent decides what silence means, a few business days on.
    expect(parent.at!.slice(0, 10)).toBe("2026-11-11");
    expect(listEventsAfter(missionId, 0).filter((e) => e.type === "step.updated")).toHaveLength(4);
  });

  it("holds every message for the one approval of the play, whoever it is for", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(listTouches(parent.id).map((x) => x.approval)).toEqual(["needs_approval", "needs_approval", "needs_approval"]);
    const exec = getStep(cadence("Marcus Webb", { start: "2026-10-28" }).id!)!;
    expect(listTouches(exec.id).map((x) => x.approval)).toEqual(["needs_approval", "needs_approval", "needs_approval"]);
  });

  it("refuses a thin or padded cadence, a bad order, and a message that runs on", () => {
    expect(cadence("Priya Nair", { touches: touches(1) }).message).toMatch(/at least 2/);
    expect(cadence("Priya Nair", { touches: [...touches(4), ...touches(4), ...touches(4)].map((t, i) => ({ ...t, day: i * 2 })) }).message).toMatch(/at most 8/);
    expect(cadence("Priya Nair", { touches: [{ day: 0, channel: "email", subject: "A note for you", body: "x" }, { day: 0, channel: "email", subject: "A note for you", body: "y" }] }).message).toMatch(/in order/);
    expect(cadence("Priya Nair", { touches: [{ day: 0, channel: "email", subject: "A note for you", body: Array(230).fill("word").join(" ") }, { day: 3, channel: "email", subject: "A note for you", body: "y" }] }).message).toMatch(/keep it to 220/);
    expect(listSteps(missionId).filter((s) => s.kind === "outreach")).toHaveLength(0);
  });

  it("gives every sequence an angle the seller can read at a glance: required, short, and changeable", () => {
    expect(cadence("Priya Nair", { angle: undefined }).message).toMatch(/its angle/);
    expect(cadence("Priya Nair", { angle: "   " }).message).toMatch(/its angle/);
    expect(cadence("Priya Nair", { angle: Array(61).fill("word").join(" ") }).message).toMatch(/keep it to 60/);
    expect(listSteps(missionId).filter((s) => s.kind === "outreach")).toHaveLength(0);
    const made = cadence("Priya Nair", { angle: "Priya owns build speed. Lead with the Dallas news, then one proof point." });
    expect(made.outcome).toBe("applied");
    const row = listSteps(missionId).find((s) => s.kind === "outreach")!;
    expect(row.angle).toBe("Priya owns build speed. Lead with the Dallas news, then one proof point.");
    expect(one({ op: "update", id: row.id, angle: "Now lead with the security review she is facing.", why: "She mentioned it." }).outcome).toBe("applied");
    expect(getStep(row.id)!.angle).toBe("Now lead with the security review she is facing.");
    expect(one({ op: "update", id: row.id, angle: Array(61).fill("word").join(" "), why: "She mentioned it on the call." }).message).toMatch(/keep it to 60/);
  });

  it("counts days from the first touch however the agent numbered them: from day 1 gives the same dates as from day 0", () => {
    const parent = getStep(cadence("Priya Nair", { touches: [{ day: 1, channel: "email", subject: "A note for you", body: "a" }, { day: 4, channel: "email", subject: "A note for you", body: "b" }, { day: 9, channel: "email", subject: "A note for you", body: "c" }] }).id!)!;
    expect(listTouches(parent.id).map((t) => t.at!.slice(0, 10))).toEqual(["2026-10-27", "2026-10-30", "2026-11-06"]);
  });

  it("is for someone Aberto has recorded, and one live cadence per person", () => {
    expect(cadence("Nobody Known").message).toMatch(/Record Nobody Known/);
    expect(cadence("Priya Nair").ok).toBe(true);
    expect(cadence("Priya Nair", { start: "2026-11-02" }).message).toMatch(/already has a cadence/);
  });

  it("refuses a start date that has passed, and says what today is so the next guess is not another one", () => {
    const r = cadence("Priya Nair", { start: "2026-09-28" });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Today is 2026-10-26/);
    expect(r.message).toMatch(/next business day/);
  });

  it("plans LinkedIn steps in a cadence for Aberto to do, including a connection request with no note", () => {
    const r = cadence("Priya Nair", { touches: [{ day: 0, channel: "linkedin", body: "" }, { day: 3, channel: "email", subject: "A note for you", body: "Hi Priya, a question about your build times." }] });
    expect(r.ok).toBe(true);
    const [li] = listTouches(r.id!);
    expect(li).toMatchObject({ kind: "linkedin", message: { body: "" }, draft: "Like a recent post, then connect with no note" });
    const noted = cadence("Marcus Webb", { start: "2026-10-28", touches: [{ day: 0, channel: "linkedin", body: "Hi Marcus, I enjoyed your talk on build speed." }, { day: 3, channel: "email", subject: "A note for you", body: "Hi Marcus, a question." }] });
    expect(noted.ok).toBe(true);
  });

  it("refuses a LinkedIn follow-up when the request goes with no note, and a note over 300 characters", () => {
    expect(cadence("Priya Nair", { touches: [{ day: 0, channel: "linkedin", body: "", followup: "Thanks for connecting." }, { day: 3, channel: "email", subject: "A note for you", body: "Hi." }] }).message).toMatch(/follow-up after a request with no note/);
    expect(cadence("Priya Nair", { touches: [{ day: 0, channel: "linkedin", body: "x".repeat(301) }, { day: 3, channel: "email", subject: "A note for you", body: "Hi." }] }).message).toMatch(/300/);
  });

  it("never contacts two people at the company on the same day, and says which day to move", () => {
    expect(cadence("Priya Nair").ok).toBe(true);
    const clash = cadence("Sam Cho");
    expect(clash.ok).toBe(false);
    expect(clash.message).toMatch(/Priya Nair is already being contacted on 2026-10-27/);
    expect(cadence("Sam Cho", { start: "2026-10-28" }).ok).toBe(true);
  });

  it("is a proposal when Aberto is unsure, and the seller accepting it puts every touch in the plan", () => {
    const r = cadence("Priya Nair", { ask_seller: true });
    expect(r.outcome).toBe("proposed");
    const parent = getStep(r.id!)!;
    expect(parent.state).toBe("proposed");
    expect(listTouches(parent.id).every((t) => t.state === "proposed")).toBe(true);
    resolveProposal(parent.id, "accept");
    expect(listTouches(parent.id).every((t) => t.state === "scheduled")).toBe(true);
    expect(getStep(parent.id)!.state).toBe("scheduled");
  });
});

describe("exit rules", () => {
  it("a reply ends that person's cadence at once, and nothing else of theirs goes out", () => {
    const a = getStep(cadence("Priya Nair").id!)!;
    const b = getStep(cadence("Sam Cho", { start: "2026-10-28" }).id!)!;
    expect(stopCadencesForReply(missionId, "Priya Nair")).toBe(1);
    expect(getStep(a.id)).toMatchObject({ state: "stopped", stop_reason: "They replied" });
    expect(listTouches(a.id).every((t) => t.state === "stopped")).toBe(true);
    expect(getStep(b.id)!.state).toBe("scheduled");
    expect(listDueSteps(missionId, "2026-12-31T00:00:00.000Z").filter((s) => s.person === "Priya Nair")).toHaveLength(0);
  });

  it("matches the replying person by first name or full name, and ignores a stranger", () => {
    cadence("Priya Nair");
    expect(stopCadencesForReply(missionId, "Someone Else")).toBe(0);
    expect(stopCadencesForReply(missionId, "Priya")).toBe(1);
  });

  it("marks the touch that went out as done, by channel, so the plan matches what happened", () => {
    const parent = getStep(cadence("Priya Nair", { touches: [{ day: 0, channel: "email", subject: "A note for you", body: "a" }, { day: 2, channel: "linkedin", subject: "A note for you", body: "b" }, { day: 5, channel: "email", subject: "A note for you", body: "c" }] }).id!)!;
    expect(markTouchDone(missionId, "Priya Nair", "linkedin")!.touch_no).toBe(2);
    expect(markTouchDone(missionId, "Priya Nair", "email")!.touch_no).toBe(1);
    expect(listTouches(parent.id).map((t) => t.state)).toEqual(["done", "done", "scheduled"]);
    expect(markTouchDone(missionId, "Nobody", "email")).toBeNull();
  });

  it("pauses for an out-of-office with an end date, then resumes with the same spacing from a new start", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(one({ op: "pause", id: parent.id, reason: "Out of office" }).message).toMatch(/resume/);
    expect(one({ op: "pause", id: parent.id, reason: "Out of office", until: "2026-11-09" }).ok).toBe(true);
    expect(getStep(parent.id)).toMatchObject({ state: "paused", stop_reason: "Out of office (until 2026-11-09)" });
    // Nothing is sent while it is paused, but the agent is woken when the pause ends, so the cadence is never left dead.
    expect(listDueSteps(missionId, "2026-11-08T00:00:00.000Z")).toHaveLength(0);
    const ended = listDueSteps(missionId, "2026-11-10T00:00:00.000Z");
    expect(ended.map((s) => s.id)).toEqual([parent.id]);
    expect(describeDue(ended)).toMatch(/pause on the cadence for Priya Nair has ended/);
    expect(one({ op: "resume", id: parent.id, start: "2026-11-09" }).ok).toBe(true);
    expect(listTouches(parent.id).map((t) => t.at!.slice(0, 10))).toEqual(["2026-11-09", "2026-11-12", "2026-11-19"]);
    expect(getStep(parent.id)!.state).toBe("scheduled");
  });

  it("uses the summary as the reason when a new sequence or task has none, instead of refusing it", () => {
    const made = cadence("Priya Nair", { why: undefined, summary: "Four short emails over three weeks to Priya. It stops if she replies." });
    expect(made.ok).toBe(true);
    expect(getStep(made.id!)!.why).toBe("Four short emails over three weeks to Priya. It stops if she replies.");
    const t = task("Get a warm introduction", { why: "", summary: "Ask Dana for a two-line intro to the CFO." });
    expect(t.ok).toBe(true);
    expect(getStep(t.id!)!.why).toBe("Ask Dana for a two-line intro to the CFO.");
    // Changing something that exists still has to say why.
    expect(one({ op: "update", id: made.id, title: "Get Priya on a call" }).message).toMatch(/Say why/);
  });

  it("stops a cadence on a bounce or a request to stop, and says why", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(one({ op: "stop", id: parent.id }).message).toMatch(/Say why/);
    expect(one({ op: "stop", id: parent.id, reason: "Asked to stop" }).ok).toBe(true);
    expect(getStep(parent.id)).toMatchObject({ state: "stopped", stop_reason: "Asked to stop" });
    expect(one({ op: "stop", id: parent.id, reason: "again" }).ok).toBe(false);
  });

  it("completing the task ends its cadence, so no touch goes out for a task that is done", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(one({ op: "complete", id: parent.id }).ok).toBe(true);
    expect(getStep(parent.id)!.state).toBe("done");
    expect(listTouches(parent.id).every((t) => t.state === "stopped")).toBe(true);
  });

  it("wakes the agent for the touch that is due with its written message, and for the end of a cadence with no reply", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const due = listDueSteps(missionId, "2026-10-27T12:00:00.000Z");
    expect(due.map((s) => s.touch_no)).toEqual([1]);
    expect(describeDue(due)).toContain("touch 1 of 3 to Priya Nair by email");
    expect(describeDue(due)).toContain("dock throughput");
    const end = listDueSteps(missionId, "2026-11-12T00:00:00.000Z").find((s) => s.id === parent.id)!;
    expect(describeDue([end])).toMatch(/reached its end with no reply/);
  });
});

describe("tasks", () => {
  it("is an outcome with an owner, a done-when and a by-when, never an action", () => {
    expect(task("Get a warm introduction to the CFO", { owner: "seller", prep: "Dana, your former colleague, knows the CFO. Ask: two lines. If she cannot, I will cold-email him in week 3." }).outcome).toBe("applied");
    const [s] = listSteps(missionId).filter((x) => x.kind === "task");
    expect(s).toMatchObject({ owner: "seller", state: "scheduled", at: "2026-11-06T09:00:00.000Z" });
    expect(s.detail).toMatch(/Dana/);
    expect(one({ op: "add_task", summary: "A short sentence the seller can read.", due: "2026-11-06", done_when: "x", why: "w" }).message).toMatch(/outcome/);
    expect(task("Evaluate", { done_when: undefined }).message).toMatch(/what done looks like/);
    expect(task("Evaluate", { due: undefined }).message).toMatch(/by-when/);
    expect(task("Get an intro", { owner: "seller" }).message).toMatch(/prepare it for them/);
  });

  it("can wait for something instead of a date, because a date for a later stage would be made up", () => {
    const r = task("Agree an evaluation with the VP", { due: undefined, condition: "Priya becomes a champion" });
    expect(r.ok).toBe(true);
    expect(getStep(r.id!)).toMatchObject({ at: null, condition: "Priya becomes a champion" });
  });

  it("is not for reaching a person: that is a cadence", () => {
    expect(task("Email Priya", { kind: "email" }).message).toMatch(/add_cadence/);
  });

  it("refuses a date in the past, a duplicate, and a plan past its cap", () => {
    expect(task("Old news", { due: "2026-10-01" }).message).toMatch(/passed/);
    task("Call the CFO");
    expect(task("Call the CFO").message).toMatch(/already in the plan/);
    for (let i = 0; i < MAX_OPEN_STEPS - 1; i++) expect(task(`Outcome ${i}`).ok).toBe(true);
    expect(task("One too many").message).toMatch(new RegExp(`already has ${MAX_OPEN_STEPS}`));
  });
});

describe("the seller's judgment wins", () => {
  it("turns a change to what the seller shaped into a proposal, and applies nothing", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const second = listTouches(parent.id)[1];
    sellerEditStep(second.id, { at: d(10) });
    const r = one({ op: "update", id: second.id, at: "2026-10-29", why: "She replied to a colleague." });
    expect(r).toMatchObject({ ok: true, outcome: "proposed" });
    expect(getStep(second.id)!.at).toBe(`${d(10)}T09:00:00.000Z`);
    resolveProposal(second.id, "accept");
    expect(getStep(second.id)).toMatchObject({ at: "2026-10-29T09:00:00.000Z", proposal: null, edited_by: "seller" });
  });

  it("changes its own touches freely, and re-arms the wake-up when the day moves", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const first = listTouches(parent.id)[0];
    expect(listDueSteps(missionId, "2026-10-27T12:00:00.000Z")).toHaveLength(1);
    expect(one({ op: "update", id: first.id, at: "2026-11-02", subject: "A note for you", body: "A new angle after the news.", why: "New signal." }).outcome).toBe("applied");
    expect(getStep(first.id)).toMatchObject({ message: { subject: "A note for you", body: "A new angle after the news." }, draft: "A note for you. A new angle after the news." });
    expect(listDueSteps(missionId, "2026-10-27T12:00:00.000Z")).toHaveLength(0);
  });

  it("removes a whole cadence with its touches, and a new one for the same person goes to the seller as a proposal", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    sellerRemoveStep(parent.id);
    expect(getStep(parent.id)).toMatchObject({ state: "removed", edited_by: "seller" });
    expect(listTouches(parent.id).every((t) => t.state === "removed")).toBe(true);
    const again = cadence("Priya Nair", { start: "2026-11-09" });
    expect(again).toMatchObject({ ok: true, outcome: "proposed" });
    expect(again.id).not.toBe(parent.id);
    expect(again.message).toMatch(/seller removed this cadence earlier/);
    expect(getStep(parent.id)!.state).toBe("removed");
    const fresh = getStep(again.id!)!;
    expect(fresh.state).toBe("proposed");
    expect(listTouches(fresh.id).every((t) => t.state === "proposed" && t.at!.slice(0, 10) >= "2026-11-09")).toBe(true);
    resolveProposal(fresh.id, "accept");
    expect(getStep(fresh.id)!.state).toBe("scheduled");
    expect(listTouches(fresh.id).every((t) => t.state === "scheduled")).toBe(true);
  });

  it("brings an old cadence back only if the seller says so, and starts it afresh when its days have gone", () => {
    // The plan's days are around 26 Oct 2026; the seller accepts it well after them.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    try {
    const parent = getStep(cadence("Priya Nair").id!)!;
    sellerRemoveStep(parent.id);
    const r = one({ op: "update", id: parent.id, title: "Open with Priya", why: "She replied to a colleague." });
    expect(r.outcome).toBe("proposed");
    resolveProposal(parent.id, "accept");
    expect(getStep(parent.id)).toMatchObject({ state: "scheduled", edited_by: "seller", title: "Open with Priya" });
    // The plan was made on a Monday in the past, so the days have gone: nothing is due all at once.
    const days = listTouches(parent.id).map((t) => t.at!.slice(0, 10));
    expect(days[0] >= d(1)).toBe(true);
    expect(days[1] > days[0]).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("asks before removing what the seller shaped, and lets them decline", () => {
    const id = task("Call the CFO").id!;
    sellerEditStep(id, { title: "Call the CFO's chief of staff" });
    expect(one({ op: "remove", id, why: "Not needed." }).outcome).toBe("proposed");
    expect(getStep(id)!.state).toBe("scheduled");
    resolveProposal(id, "reject");
    expect(getStep(id)).toMatchObject({ state: "scheduled", proposal: null });
  });

  it("will not touch what is done, and the seller cannot rewrite the past either", () => {
    const id = task("Call the CFO").id!;
    one({ op: "complete", id });
    for (const o of [{ op: "update", id, due: "2026-11-09", why: "Moving it." }, { op: "remove", id, why: "Not needed." }, { op: "complete", id }] as PlanOp[]) expect(one(o).ok).toBe(false);
    expect(() => sellerEditStep(id, { at: d(30) })).toThrow(/past/);
    expect(() => sellerRemoveStep(id)).toThrow(/past/);
  });

  it("lets the seller add a task of their own, and refuses a date that has passed", () => {
    const s = sellerAddTask(missionId, { title: "Coffee with Priya", at: `${d(12)}T15:00:00.000Z` });
    expect(s).toMatchObject({ owner: "seller", edited_by: "seller", state: "scheduled" });
    expect(() => sellerAddTask(missionId, { title: "Old", at: "2020-01-01" })).toThrow(/passed/);
  });

  it("closes the deal only when the seller confirms, and then nothing else runs", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const r = one({ op: "propose_close", outcome: "lost", why: "The CFO said there is no budget this year." });
    expect(r.outcome).toBe("proposed");
    expect(getMission(missionId)!.status).not.toBe("closed");
    resolveProposal(r.id!, "accept");
    expect(getStep(r.id!)).toMatchObject({ state: "done", outcome: "lost" });
    expect(getStep(parent.id)!.state).toBe("stopped");
    expect(listTouches(parent.id).every((t) => t.state === "stopped")).toBe(true);
    expect(getMission(missionId)!.status).toBe("closed");
    expect(one({ op: "propose_close", outcome: "won", why: "Changed my mind." }).ok).toBe(false);
  });
});

describe("whether the plan has been laid", () => {
  it("is missing while there are people to work and nothing planned, and not once a cadence or a seller task exists", () => {
    expect(planMissing(missionId)).toBe(true);
    task("Agree an evaluation", { due: undefined, condition: "Priya becomes a champion" });
    expect(planMissing(missionId)).toBe(true); // a task for Aberto alone is not a plan for reaching anyone
    cadence("Priya Nair");
    expect(planMissing(missionId)).toBe(false);
  });
  it("counts a task for the seller as a plan, because the first move may be theirs", () => {
    task("Get a warm introduction", { owner: "seller", prep: "Dana knows the CFO. Ask her for two lines. If she cannot, I will cold-email." });
    expect(planMissing(missionId)).toBe(false);
  });
  it("stays laid once laid, even after every task is done or removed", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    one({ op: "complete", id: parent.id });
    expect(planMissing(missionId)).toBe(false);
  });
  it("is not required when outreach is on hold, nobody is found, or the deal is closed", () => {
    saveFit(missionId, { verdict: "weak", reasons: ["r"], alternative: null, evidence: [] });
    expect(planMissing(missionId)).toBe(false);
    const empty = createMission({ company: "Beta", goal: "g" }).id;
    expect(planMissing(empty)).toBe(false);
  });
});

describe("what the agent reads", () => {
  it("lists tasks with ids and owners, each cadence with its touches and what its rules mean, and what the seller shaped", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    sellerEditStep(parent.id, { title: "Get Priya on a call" });
    task("Get a warm introduction", { owner: "seller", prep: "Dana knows the CFO. Ask her for two lines. If she cannot, I will cold-email." });
    const text = describePlan(listSteps(missionId));
    expect(text).toContain(parent.id);
    expect(text).toMatch(/Get Priya on a call \(Priya Nair\) \| owner agent \| decide on 2026-11-11/);
    expect(text).toMatch(/touch 1 email 2026-10-27 \[scheduled; written, needs the seller's approval\]/);
    expect(text).toMatch(/touch 2 email 2026-10-30 \[scheduled; written, needs the seller's approval\]/);
    expect(text).toMatch(/owner seller/);
    expect(text).toMatch(/the seller shaped this/);
  });
  it("shows the start of each written message, so a rewrite begins from what is there", () => {
    cadence("Priya Nair", { touches: [{ day: 0, channel: "linkedin", body: "" }, { day: 3, channel: "email", subject: "dallas hub", body: "Hi Priya, the Dallas hub news made me think of dock throughput and how you plan peak weeks. Is it a problem for your team today, or already handled well enough that nobody is thinking about it?" }] });
    const text = describePlan(listSteps(missionId));
    expect(text).toContain("| connection request with no note");
    expect(text).toContain('| "dallas hub": Hi Priya, the Dallas hub news made me think of dock throughput and how you plan peak weeks. Is it a problem…');
  });
  it("leaves finished and stopped work out", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    stopCadencesForReply(missionId, "Priya Nair");
    expect(describePlan(listSteps(missionId))).not.toContain(parent.id);
  });
});

describe("the edges a careful reviewer found", () => {
  it("counts a message already sent today, and a proposal, as taking that day; a proposal to the seller may still ask for a shared day", () => {
    const a = getStep(cadence("Priya Nair").id!)!;
    markTouchDone(missionId, "Priya Nair", "email");
    updateStep(listTouches(a.id)[0].id, { at: "2026-10-28T09:00:00.000Z" }); // sent on the 28th
    expect(cadence("Sam Cho", { start: "2026-10-28" }).message).toMatch(/Priya Nair is already being contacted on 2026-10-28/);
    const proposed = cadence("Sam Cho", { start: "2026-11-02", ask_seller: true });
    expect(proposed.outcome).toBe("proposed");
    expect(cadence("Marcus Webb", { start: "2026-11-02" }).message).toMatch(/Sam Cho is already being contacted on 2026-11-02/);
    const asked = cadence("Marcus Webb", { start: "2026-11-02", ask_seller: true });
    expect(asked.outcome).toBe("proposed");
  });

  it("checks every day a resumed cadence will use, not only its first", () => {
    const a = getStep(cadence("Priya Nair").id!)!;
    one({ op: "pause", id: a.id, reason: "Out of office", until: "2026-11-09" });
    cadence("Sam Cho", { start: "2026-11-12" }); // Sam is contacted on the 12th, which would be Priya's second touch
    expect(one({ op: "resume", id: a.id, start: "2026-11-09" }).message).toMatch(/Sam Cho is already being contacted on 2026-11-12/);
  });

  it("starts a cadence afresh when it is accepted after its days have gone, so nothing is due all at once", () => {
    const longAgo = Date.parse("2026-10-05T10:00:00.000Z");
    const r = applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Priya Nair", touches: touches(), why: "Closest to the pain.", ask_seller: true }], longAgo)[0];
    expect(r.outcome).toBe("proposed");
    resolveProposal(r.id!, "accept");
    const days = listTouches(r.id!).map((t) => t.at!.slice(0, 10));
    expect(days[0] >= d(1) && days[0] > new Date().toISOString().slice(0, 10)).toBe(true);
    expect(businessDaysBetween(days[0], days[1])).toBe(3);
    expect(businessDaysBetween(days[0], days[2])).toBe(8);
    expect(getStep(r.id!)!.at!.slice(0, 10) > days[2]).toBe(true);
    expect(listDueSteps(missionId, new Date().toISOString())).toHaveLength(0);
  });

  it("ends a cadence on a reply whatever state it is in: running, paused, or waiting for the seller", () => {
    const running = getStep(cadence("Priya Nair").id!)!;
    const paused = getStep(cadence("Sam Cho", { start: "2026-10-28" }).id!)!;
    one({ op: "pause", id: paused.id, reason: "Out of office", until: "2026-11-09" });
    const waiting = getStep(cadence("Marcus Webb", { start: "2026-10-29", ask_seller: true }).id!)!;
    expect(stopCadencesForReply(missionId, "Sam Cho")).toBe(1);
    expect(stopCadencesForReply(missionId, "Marcus Webb")).toBe(1);
    expect(stopCadencesForReply(missionId, "Priya Nair")).toBe(1);
    for (const p of [running, paused, waiting]) {
      expect(getStep(p.id)!.state).toBe("stopped");
      expect(listTouches(p.id).every((t) => t.state === "stopped")).toBe(true);
    }
    expect(() => resolveProposal(waiting.id, "accept")).toThrow();
  });

  it("lets Aberto stop a paused cadence when the person asks to stop", () => {
    const a = getStep(cadence("Priya Nair").id!)!;
    one({ op: "pause", id: a.id, reason: "Out of office", until: "2026-11-09" });
    expect(one({ op: "stop", id: a.id, reason: "Asked to stop" }).ok).toBe(true);
    expect(getStep(a.id)!.state).toBe("stopped");
  });

  it("marks the touch that was actually woken as sent, and a rejected message skips its touch and lets the cadence carry on", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const [t1, t2, t3] = listTouches(parent.id);
    expect(skipTouch(missionId, "Priya Nair", "email", "You rejected it")!.id).toBe(t1.id);
    updateStep(t3.id, { woken_at: "2026-11-06T09:00:00.000Z" });
    expect(markTouchDone(missionId, "Priya Nair", "email")!.id).toBe(t3.id);
    expect(listTouches(parent.id).map((t) => t.state)).toEqual(["stopped", "scheduled", "done"]);
    expect(getStep(t1.id)!.stop_reason).toBe("You rejected it");
    expect(getStep(t2.id)!.state).toBe("scheduled");
  });

  it("offers a draft's touch to the agent again when the draft was set aside for something new", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const [t1] = listTouches(parent.id);
    updateStep(t1.id, { woken_at: "2026-10-27T12:00:00.000Z" });
    expect(listDueSteps(missionId, "2026-10-28T00:00:00.000Z").some((s) => s.id === t1.id)).toBe(false);
    rearmTouch(missionId, "Priya Nair", "email");
    expect(listDueSteps(missionId, "2026-10-28T00:00:00.000Z").some((s) => s.id === t1.id)).toBe(true);
  });

  it("keeps a cadence with one person: its person cannot be changed, and its touches follow it", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(one({ op: "update", id: parent.id, person: "Sam Cho", why: "Wrong person." }).message).toMatch(/belongs to one person/);
    sellerEditStep(parent.id, { person: "Sam Cho" });
    expect(getStep(parent.id)!.person).toBe("Priya Nair");
    expect(listTouches(parent.id).every((t) => t.person === "Priya Nair")).toBe(true);
  });

  it("moves the day Aberto decides what silence means when a touch moves past it", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const last = listTouches(parent.id)[2];
    expect(getStep(parent.id)!.at!.slice(0, 10)).toBe("2026-11-11");
    one({ op: "update", id: last.id, at: "2026-11-16", why: "Give her a week more." });
    expect(getStep(parent.id)!.at!.slice(0, 10)).toBe("2026-11-19");
    sellerEditStep(listTouches(parent.id)[1].id, { at: d(40) });
    expect(getStep(parent.id)!.at!.slice(0, 10) > d(40)).toBe(true);
  });

  it("proposes removing a cadence, instead of removing it, when the seller reworded or moved one of its touches", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    sellerEditStep(listTouches(parent.id)[1].id, { message: { body: "My own wording for the follow-up." } });
    const r = one({ op: "remove", id: parent.id, why: "Priya replied elsewhere." });
    expect(r.outcome).toBe("proposed");
    expect(getStep(parent.id)!.state).toBe("scheduled");
    expect(listTouches(parent.id).every((t) => t.state === "scheduled")).toBe(true);
  });

  it("proposes a change to a touch the seller shaped even when its cadence is paused", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const second = listTouches(parent.id)[1];
    sellerEditStep(second.id, { message: { body: "My wording." } });
    one({ op: "pause", id: parent.id, reason: "Out of office", until: "2026-11-09" });
    expect(one({ op: "update", id: second.id, subject: "A note for you", body: "Aberto's wording.", why: "Better." }).outcome).toBe("proposed");
    expect(getStep(second.id)!.message?.body).toBe("My wording.");
  });

  it("does not wake Aberto for a task the seller added for themselves", () => {
    sellerAddTask(missionId, { title: "Coffee with Priya", at: new Date().toISOString().slice(0, 10) });
    expect(listDueSteps(missionId, new Date(Date.now() + 86_400_000).toISOString())).toHaveLength(0);
  });

  it("knows when the deal is closed", () => {
    expect(dealClosed(missionId)).toBe(false);
    const r = one({ op: "propose_close", outcome: "lost", why: "They said no." });
    resolveProposal(r.id!, "accept");
    expect(dealClosed(missionId)).toBe(true);
  });
});

describe("what the second review found", () => {
  it("keeps the day a pause ends when a touch of the paused cadence is moved", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    one({ op: "pause", id: parent.id, reason: "Out of office", until: "2026-11-20" });
    const third = listTouches(parent.id)[2];
    sellerEditStep(third.id, { at: d(40) });
    expect(getStep(parent.id)!.at!.slice(0, 10)).toBe("2026-11-20");
    expect(listDueSteps(missionId, "2026-11-19T00:00:00.000Z").some((s) => s.id === parent.id)).toBe(false);
  });

  it("brings back a cadence the seller declined, when Aberto asks again with something new", () => {
    const r = cadence("Priya Nair", { ask_seller: true });
    resolveProposal(r.id!, "reject");
    expect(getStep(r.id!)!.state).toBe("dismissed");
    expect(one({ op: "update", id: r.id, title: "Open with Priya", why: "She replied to a colleague." }).outcome).toBe("proposed");
    resolveProposal(r.id!, "accept");
    expect(getStep(r.id!)).toMatchObject({ state: "scheduled", proposal: null });
    expect(listTouches(r.id!).every((t) => t.state === "scheduled")).toBe(true);
  });

  it("still hands the seller a task Aberto made for them after they move its date, but not one they added themselves", () => {
    const mine = one({ op: "add_task", summary: "A short sentence the seller can read.", title: "Ask Dana for an intro", owner: "seller", prep: "Dana knows the CFO. Ask her for two lines. If she cannot, I will cold-email him.", done_when: "Dana agrees or declines.", due: d(1), why: "A warm path beats a cold one." });
    sellerEditStep(mine.id!, { at: d(2) });
    sellerAddTask(missionId, { title: "Coffee with Priya", at: d(2) });
    const due = listDueSteps(missionId, new Date(Date.now() + 5 * 86_400_000).toISOString());
    expect(due.map((s) => s.title)).toEqual(["Ask Dana for an intro"]);
  });

  it("accepts an update that repeats a cadence's own person", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(one({ op: "update", id: parent.id, person: "Priya Nair", title: "Open with Priya", why: "Sharper." }).ok).toBe(true);
    expect(getStep(parent.id)!.title).toBe("Open with Priya");
  });
});

describe("a title and one plain sentence", () => {
  const words = (n: number) => Array(n).fill("word").join(" ");
  it("needs a summary the seller can read at a glance, for a task and for a cadence", () => {
    expect(task("Get a warm introduction", { summary: undefined }).message).toMatch(/one plain sentence/);
    expect(cadence("Priya Nair", { summary: undefined }).message).toMatch(/one plain sentence/);
    expect(task("Get a warm introduction", { summary: words(40) }).message).toMatch(/keep it to 25/);
    expect(cadence("Priya Nair", { summary: words(40) }).message).toMatch(/keep it to 25/);
    expect(listSteps(missionId).filter((s) => s.kind !== "close")).toHaveLength(0);
  });

  it("keeps the title short: it is the outcome, and the detail goes in the summary", () => {
    expect(task(words(12)).message).toMatch(/keep it to 8/);
    expect(cadence("Priya Nair", { title: words(12) }).message).toMatch(/keep it to 8/);
    expect(one({ op: "add_task", title: "Get a warm introduction to the CFO", summary: "Dana knows him, so ask her first.", done_when: "x", due: "2026-11-06", why: "Dana is the shortest path." }).ok).toBe(true);
  });

  it("stores the summary with the task and shows it on a cadence too", () => {
    const parent = getStep(cadence("Priya Nair", { summary: "Four short emails over three weeks. It stops if she replies." }).id!)!;
    expect(parent.summary).toBe("Four short emails over three weeks. It stops if she replies.");
    expect(listTouches(parent.id).every((t) => t.summary === null)).toBe(true);
    expect(one({ op: "update", id: parent.id, summary: "Three emails now, then I will decide.", why: "Shorter." }).ok).toBe(true);
    expect(getStep(parent.id)!.summary).toBe("Three emails now, then I will decide.");
    expect(one({ op: "update", id: parent.id, summary: words(40), why: "Longer." }).ok).toBe(false);
  });
});

describe("messages written ahead of time", () => {
  const sendOf = (t: { message: { subject?: string; body: string; followup?: string } | null; kind: string }, over: Record<string, unknown> = {}) => ({ recipient_name: "Priya Nair", channel: t.kind as "email" | "linkedin", subject: t.message?.subject, body: t.message!.body, followup: t.message?.followup, ...over });

  it("stores every touch with its subject and body, and a line for the timeline", () => {
    const first = listTouches(getStep(cadence("Priya Nair").id!)!.id)[0];
    expect(first.message).toEqual({ subject: "A note for you", body: "The Dallas hub news and a question about dock throughput." });
    expect(first.approval).toBe("needs_approval");
  });

  it("refuses an email with no subject, a message with a blank in it, and a note too long for LinkedIn", () => {
    const two = (first: NonNullable<PlanOp["touches"]>[number]) => [first, { day: 3, channel: "email" as const, subject: "A note for you", body: "Fine." }];
    expect(cadence("Priya Nair", { touches: two({ day: 0, channel: "email", body: "No subject here." }) }).message).toMatch(/needs a subject/);
    expect(cadence("Priya Nair", { touches: two({ day: 0, channel: "email", subject: "Hello", body: "Hi [Seller name], quick question." }) }).message).toMatch(/placeholder, "\[Seller name\]"/);
    expect(cadence("Priya Nair", { touches: two({ day: 0, channel: "linkedin", body: "x".repeat(301) }) }).message).toMatch(/300/);
    expect(cadence("Priya Nair", { touches: [{ day: 0, channel: "email", subject: "Hello" } as any, { day: 3, channel: "email", subject: "Hello", body: "Fine." }] }).message).toMatch(/written out in full/);
    expect(listSteps(missionId).filter((s) => s.kind === "outreach")).toHaveLength(0);
  });

  it("lets the seller approve a single message on its own, and approving it again changes nothing", () => {
    const [first, second] = listTouches(getStep(cadence("Priya Nair").id!)!.id);
    expect(sellerApproveTouch(first.id).approval).toBe("approved");
    expect(sellerApproveTouch(first.id).approval).toBe("approved");
    expect(getStep(second.id)!.approval).toBe("needs_approval");
  });

  it("approves a whole sequence at once, and only once", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(listTouches(parent.id).map((t) => t.approval)).toEqual(["needs_approval", "needs_approval", "needs_approval"]);
    sellerApproveSequence(parent.id);
    expect(listTouches(parent.id).map((t) => t.approval)).toEqual(["approved", "approved", "approved"]);
    expect(() => sellerApproveSequence(parent.id)).toThrow(/nothing in this sequence waiting/);
  });

  it("sends the approve button to the sequence for a sequence and to the message for a message", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(sellerApprove(parent.id).kind).toBe("outreach");
    expect(listTouches(parent.id)[0].approval).toBe("approved");
    const other = getStep(cadence("Marcus Webb", { start: "2026-11-02" }).id!)!;
    const [m1] = listTouches(other.id);
    sellerApprove(m1.id);
    expect(getStep(m1.id)!.approval).toBe("approved");
  });

  it("will not approve the messages of a sequence the seller has not yet accepted into the plan", () => {
    const parent = getStep(cadence("Priya Nair", { ask_seller: true }).id!)!;
    expect(parent.state).toBe("proposed");
    expect(() => sellerApproveSequence(parent.id)).toThrow(/Accept the sequence/);
  });

  it("tells an approved send from a new one, a changed one, and one outside the play", () => {
    const first = listTouches(getStep(cadence("Priya Nair").id!)!.id)[0];
    expect(touchCheck(missionId, sendOf(first))).toBe("unapproved");
    sellerApproveTouch(first.id);
    expect(touchCheck(missionId, sendOf(getStep(first.id)!))).toBe("approved");
    expect(touchCheck(missionId, sendOf(first, { body: "A different message entirely." }))).toBe("changed");
    expect(touchCheck(missionId, sendOf(first, { subject: "Another subject" }))).toBe("changed");
    expect(touchCheck(missionId, sendOf(first, { recipient_name: "Marcus Webb" }))).toBe("none");
  });

  it("asks for approval again when Aberto changes the words, but not when the seller does", () => {
    const [first] = listTouches(getStep(cadence("Priya Nair").id!)!.id);
    sellerApproveTouch(first.id);
    sellerEditStep(first.id, { message: { body: "My own sharper note." } });
    expect(getStep(first.id)).toMatchObject({ approval: "approved", message: { subject: "A note for you", body: "My own sharper note." } });
    // The seller shaped this one, so Aberto only proposes. Once it is Aberto's again, its new words are new to the seller.
    const fresh = listTouches(getStep(cadence("Marcus Webb", { start: "2026-11-02" }).id!)!.id)[0];
    sellerApproveTouch(fresh.id);
    expect(one({ op: "update", id: fresh.id, body: "New facts, new words.", why: "A new signal." }).outcome).toBe("applied");
    expect(getStep(fresh.id)).toMatchObject({ approval: "needs_approval", message: { body: "New facts, new words." } });
  });

  it("tells the agent, when a touch is due, the exact words and whether the seller approved them", () => {
    const first = listTouches(getStep(cadence("Priya Nair").id!)!.id)[0];
    expect(describeDue([first])).toMatch(/has not approved it yet/);
    sellerApproveTouch(first.id);
    const text = describeDue([getStep(first.id)!]);
    expect(text).toMatch(/approved exactly this text/);
    expect(text).toContain("Subject: A note for you");
    expect(text).toContain("dock throughput");
  });
});

describe("the play's one approval", () => {
  it("approves every message in every sequence at once, and starts the play", () => {
    cadence("Priya Nair");
    cadence("Marcus Webb", { start: "2026-10-28" });
    expect(playApproved(missionId)).toBe(false);
    const r = approvePlay(missionId, NOW);
    expect(r.approvedMessages).toBe(6);
    expect(playApproved(missionId)).toBe(true);
    expect(listSteps(missionId).filter((s) => s.parent_id).every((t) => t.approval === "approved")).toBe(true);
    expect(listEventsAfter(missionId, 0).some((e) => e.type === "play.approved")).toBe(true);
    // A second approval changes nothing.
    expect(approvePlay(missionId, NOW).approvedMessages).toBe(0);
  });
  it("needs a play to approve", () => {
    expect(() => approvePlay(missionId, NOW)).toThrow(/no play to approve/);
  });
  it("starts a sequence afresh when its days went by while it waited, instead of firing everything at once", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    const later = Date.parse("2026-11-20T10:00:00.000Z");
    approvePlay(missionId, later);
    const days = listTouches(parent.id).map((t) => t.at!.slice(0, 10));
    expect(days[0] >= "2026-11-21").toBe(true);
    expect(days[1] > days[0] && days[2] > days[1]).toBe(true);
  });
  it("makes whatever Aberto adds afterwards ask on its own: a task becomes a proposal, a message needs approval", () => {
    cadence("Priya Nair");
    approvePlay(missionId, NOW);
    expect(task("Get an introduction to the CFO", { owner: "agent", due: "2026-11-06" }).outcome).toBe("proposed");
    const later = getStep(cadence("Marcus Webb", { start: "2026-10-28" }).id!)!;
    expect(listTouches(later.id).every((t) => t.approval === "needs_approval")).toBe(true);
  });
  it("never schedules research for later: it is done now", () => {
    const r = task("Research the finance team", { kind: "research", owner: "agent", due: "2026-11-06" });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/do it now/i);
  });
});

describe("with Approve the play switched off", () => {
  beforeEach(() => saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: { approve_play: false, approve_replies: true } }));

  it("starts a play the moment it is laid out, with every message already approved", () => {
    const parent = getStep(cadence("Priya Nair").id!)!;
    expect(playApproved(missionId)).toBe(true);
    expect(listTouches(parent.id).map((t) => t.approval)).toEqual(["approved", "approved", "approved"]);
    expect(listEventsAfter(missionId, 0).some((e) => e.type === "play.approved")).toBe(true);
  });
  it("lets Aberto add to it without asking: a task is scheduled, not proposed", () => {
    cadence("Priya Nair");
    expect(task("Get an introduction to the CFO", { owner: "agent", due: "2026-11-06" }).outcome).toBe("applied");
  });
  it("sets nothing going when there is no play yet", () => {
    expect(playApproved(missionId)).toBe(false);
  });
});

describe("LinkedIn in a sequence: one request, then messages", () => {
  const li = (day: number, body: string, extra: Record<string, unknown> = {}) => ({ day, channel: "linkedin" as const, body, ...extra });
  const em = (day: number) => ({ day, channel: "email" as const, subject: "A note for you", body: "Hi, a question about your build times." });

  it("reads the first LinkedIn touch as the connection request and a later one as a message to someone who has accepted", () => {
    const r = cadence("Priya Nair", { touches: [li(0, ""), em(3), li(8, "Hi Priya, good to be connected. Enjoy the week."), em(12)] });
    expect(r.ok).toBe(true);
    const t = listTouches(r.id!);
    expect(t.map((x) => x.message?.kind ?? "email")).toEqual(["connect", "email", "message", "email"]);
    expect(t[2].message).toEqual({ body: "Hi Priya, good to be connected. Enjoy the week.", kind: "message" });
  });
  it("refuses a second connection request to the same person, however it is worded", () => {
    const r = cadence("Priya Nair", { touches: [li(0, ""), em(3), li(8, "Hi Priya, a note.", { linkedin: "connect" })] });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/already gets a connection request/);
  });
  it("refuses a LinkedIn message with no request before it, and one with no words", () => {
    expect(cadence("Priya Nair", { touches: [li(0, "Hi Priya.", { linkedin: "message" }), em(3)] }).message).toMatch(/needs the connection request before it/);
    expect(cadence("Priya Nair", { touches: [li(0, ""), li(5, "")] }).message).toMatch(/needs its words/);
  });
  it("keeps a message a message when the seller edits it, and lets the message be as long as a message is", () => {
    const parent = getStep(cadence("Priya Nair", { touches: [li(0, ""), em(3), li(8, "Hi Priya, good to be connected.")] }).id!)!;
    const msg = listTouches(parent.id)[2];
    const long = "word ".repeat(120).trim();
    expect(sellerEditStep(msg.id, { message: { body: long } }).message).toEqual({ body: long, kind: "message" });
  });
});
