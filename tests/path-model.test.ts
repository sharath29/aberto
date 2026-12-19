import { describe, expect, it } from "vitest";
import { applyEvent, initialView } from "@/lib/mission-state";
import { buildPath, collapseHistory, splitTaskTitle, defaultSelectedKey, firstAttentionKey, needsYouCount, proposals, withTouches, calendarItems, playToApprove } from "@/lib/path-model";
import type { HumanTask, LokiEvent, Mission, PathStep } from "@/types";

const mission: Mission = { id: "m", company: "Acme", domain: null, goal: "Break into Acme", status: "awaiting_signal", thread_id: "m", last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: "2026-10-20T09:00:00.000Z" };
let seq = 0;
const ev = (type: string, payload: Record<string, unknown>): LokiEvent => ({ seq: ++seq, mission_id: "m", type, payload, is_demo: false, processed_at: null, created_at: `2026-10-2${Math.min(seq, 9)}T10:00:00.000Z` });
const step = (over: Partial<PathStep>): PathStep => ({ id: "s1", mission_id: "m", kind: "email", title: "Follow up with Dana", summary: null, angle: null, detail: null, person: "Dana", message: null, at: "2026-10-28T09:00:00.000Z", condition: null, draft: null, owner: "agent", done_when: null, parent_id: null, touch_no: null, approval: null, stop_reason: null, why: "w", state: "scheduled", edited_by: "agent", proposal: null, outcome: null, woken_at: null, created_at: "2026-10-24T09:00:00.000Z", updated_at: "2026-10-24T09:00:00.000Z", ...over });
const run = (events: LokiEvent[]) => events.reduce(applyEvent, initialView({ mission }));

describe("the history of a deal", () => {
  it("is built from what happened, in order, and names the people", () => {
    const v = run([
      ev("tool.call", { actionId: "a1", tool: "find_people", args: {} }),
      ev("tool.result", { actionId: "a1", tool: "find_people", status: "executed", summary: "Found 6 people via Crustdata" }),
      ev("tool.call", { actionId: "a2", tool: "send_message", args: { recipient_name: "Dana Reyes", channel: "email", subject: "Hello" } }),
      ev("tool.result", { actionId: "a2", tool: "send_message", status: "executed", summary: "sent" }),
      ev("signal.demo", { summary: "Dallas hub announced" }),
      ev("timeline.outcome", { kind: "setback", title: "Dana: not this quarter" }),
    ]);
    const nodes = buildPath(v).filter((n) => n.phase === "past");
    // Finding the people and judging the fit are one moment, "Researched", and only once there is something to say.
    expect(nodes.map((n) => n.title)).toEqual(["Emailed Dana Reyes", "New signal", "Dana: not this quarter"]);
    expect(nodes.every((n) => n.locked)).toBe(true);
    expect(nodes[1]).toMatchObject({ tone: "signal", isDemo: true });
    expect(nodes[2]).toMatchObject({ tone: "setback", kind: "setback" });
  });

  it("records a meeting as a meeting, neutral, not a win", () => {
    const v = run([ev("timeline.outcome", { kind: "meeting", title: "Met Chris Boylan; meeting Wednesday", person: "Chris Boylan" })]);
    expect(buildPath(v).find((n) => n.title.startsWith("Met Chris"))).toMatchObject({ kind: "meeting", tone: "normal", locked: true });
  });

  it("does not record a draft that was handed off or never sent", () => {
    const v = run([
      ev("tool.call", { actionId: "a1", tool: "send_message", args: { recipient_name: "Dana", channel: "email" } }),
      ev("tool.result", { actionId: "a1", tool: "send_message", status: "handed_off", summary: "task" }),
    ]);
    expect(buildPath(v).filter((n) => n.phase === "past")).toHaveLength(0);
  });

  it("folds finding the people and judging the fit into one moment that says what Aberto found", () => {
    const person = { id: "p1", mission_id: "m", name: "Dana", title: "VP", role_hypothesis: "champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 1, prev_priority: null, profile_url: null, rationale: null, email: null, email_status: null, email_note: null, updated_at: "" };
    const v = run([
      ev("tool.call", { actionId: "a1", tool: "find_people", args: {} }),
      ev("tool.result", { actionId: "a1", tool: "find_people", status: "executed", summary: "Found 6 people" }),
      ev("stakeholder.updated", { stakeholder: person }),
      ev("stakeholder.updated", { stakeholder: { ...person, id: "p2", name: "Priya" } }),
      ev("fit.assessed", { verdict: "strong", reasons: ["fits"], alternative: null, overridden: false }),
    ]);
    const past = buildPath(v).filter((n) => n.phase === "past");
    expect(past).toHaveLength(1);
    expect(past[0]).toMatchObject({ key: "researched", title: "Researched Acme", detail: "2 people found · strong fit", locked: true });
  });
});

describe("the road", () => {
  it("runs past, then what needs the seller, then scheduled steps by time, then the close", () => {
    const task: HumanTask = { id: "t1", mission_id: "m", person: "Priya", action: "Comment on her post", why: "w", url: null, suggested_copy: null, status: "open", created_at: "" };
    const v = run([
      ev("task.created", { task }),
      ev("step.updated", { step: step({ id: "b", title: "Ask Priya for 20 minutes", at: "2026-11-06T09:00:00.000Z", created_at: "2026-10-24T09:01:00.000Z" }) }),
      ev("step.updated", { step: step({ id: "a", title: "Follow up with Dana", at: "2026-10-28T09:00:00.000Z" }) }),
      ev("step.updated", { step: step({ id: "c", title: "Gone", state: "removed" }) }),
    ]);
    const nodes = buildPath(v);
    expect(nodes.map((n) => `${n.phase}:${n.title}`)).toEqual(["now:Comment on her post", "ahead:Follow up with Dana", "ahead:Ask Priya for 20 minutes", "close:Close"]);
    expect(nodes.filter((n) => n.here)).toHaveLength(1);
    expect(nodes.find((n) => n.phase === "now")!.here).toBe(true);
  });

  it("puts the marker on a resting node when nothing needs the seller", () => {
    const nodes = buildPath(run([]));
    expect(nodes.find((n) => n.here)).toMatchObject({ kind: "here", title: "Watching for signals" });
  });

  it("shows the outcome on the close node and stops waiting for anyone once the deal is closed", () => {
    const v = run([ev("step.updated", { step: step({ id: "x", kind: "close", title: "Close", at: null, state: "done", outcome: "lost" }) }), ev("mission.closed", { outcome: "lost" })]);
    const nodes = buildPath(v);
    expect(nodes.at(-1)).toMatchObject({ title: "Closed lost", tone: "lost", locked: true });
    expect(nodes.some((n) => n.here)).toBe(false);
    expect(v.status).toBe("closed");
  });

  it("shows a step Aberto proposed, in amber, where it would go; a restore ghost too; a declined one never", () => {
    const v = run([
      ev("step.updated", { step: step({ id: "a", title: "Intro via Dana", state: "proposed", at: "2026-10-27T09:00:00.000Z", proposal: { kind: "add", why: "Dana replied" } }) }),
      ev("step.updated", { step: step({ id: "b", title: "Call Priya", state: "removed", edited_by: "seller", proposal: { kind: "restore", why: "She replied" } }) }),
      ev("step.updated", { step: step({ id: "c", title: "Declined idea", state: "dismissed" }) }),
      ev("step.updated", { step: step({ id: "d", title: "Plain removal", state: "removed", edited_by: "seller" }) }),
    ]);
    const ahead = buildPath(v).filter((n) => n.phase === "ahead");
    expect(ahead.map((n) => [n.title, n.tone])).toEqual([["Intro via Dana", "proposal"], ["Call Priya", "proposal"]]);
  });

  it("opens to the first thing waiting on the seller, then to a proposal, else to nothing", () => {
    const task: HumanTask = { id: "t1", mission_id: "m", person: "Priya", action: "Comment", why: "w", url: null, suggested_copy: null, status: "open", created_at: "" };
    expect(firstAttentionKey(buildPath(run([ev("task.created", { task })])))).toBe("t-t1");
    expect(firstAttentionKey(buildPath(run([ev("step.updated", { step: step({ proposal: { kind: "change", why: "w", patch: { at: "2026-10-26T09:00:00.000Z" } } }) })])))).toBe("s-s1");
    expect(firstAttentionKey(buildPath(run([])))).toBeNull();
  });

  it("shows placeholders while Aberto is still laying out the sequence, and not once it has", () => {
    const working = { ...run([]), status: "working" as const };
    expect(buildPath(working).filter((n) => n.skeleton)).toHaveLength(3);
    const laid = run([ev("step.updated", { step: step({}) })]);
    expect(buildPath({ ...laid, status: "working" }).some((n) => n.skeleton)).toBe(false);
  });

  it("counts proposals as things that need the seller, and marks the step they are about", () => {
    const v = run([ev("play.approved", { at: "2026-10-25T09:00:00.000Z" }), ev("step.updated", { step: step({ proposal: { kind: "change", why: "Dana replied", patch: { at: "2026-10-26T09:00:00.000Z" } } }) })]);
    expect(proposals(v)).toHaveLength(1);
    expect(needsYouCount(v)).toBe(1);
    expect(buildPath(v).find((n) => n.phase === "ahead")!.proposalKind).toBe("change");
  });
});

describe("tasks and cadences on the road", () => {
  const cadence = (id: string, over: Partial<PathStep> = {}) => step({ id, kind: "outreach", title: "Get a first conversation with Priya", person: "Priya", at: "2026-11-11T09:00:00.000Z", ...over });
  const touch = (id: string, parent: string, n: number, at: string, state: PathStep["state"] = "scheduled") => step({ id, parent_id: parent, kind: "email", touch_no: n, at, state, title: `Email ${n}` });

  it("is one node for a person's whole cadence, saying how many touches, how many went out, and when the next is", () => {
    const v = run([
      ev("step.updated", { step: cadence("c") }),
      ev("step.updated", { step: touch("t1", "c", 1, "2026-10-27T09:00:00.000Z", "done") }),
      ev("step.updated", { step: touch("t2", "c", 2, "2026-10-30T09:00:00.000Z") }),
      ev("step.updated", { step: touch("t3", "c", 3, "2026-11-06T09:00:00.000Z") }),
    ]);
    const ahead = buildPath(v).filter((n) => n.phase === "ahead");
    expect(ahead).toHaveLength(1);
    expect(ahead[0]).toMatchObject({ kind: "outreach", title: "Get a first conversation with Priya", detail: "3 touches · 1 sent · next Oct 30", touches: { total: 3, sent: 1 }, at: "2026-10-30T09:00:00.000Z" });
  });

  it("lists a cadence's touches as lines of their own, in order, leaving out skipped ones and keeping them off the main list", () => {
    const v = run([
      ev("step.updated", { step: cadence("c") }),
      ev("step.updated", { step: touch("t1", "c", 1, "2026-10-27T09:00:00.000Z", "done") }),
      ev("step.updated", { step: touch("t3", "c", 3, "2026-11-06T09:00:00.000Z") }),
      ev("step.updated", { step: touch("t2", "c", 2, "2026-10-30T09:00:00.000Z", "removed") }),
    ]);
    const nodes = buildPath(v);
    const seq = nodes.find((n) => n.kind === "outreach")!;
    expect(nodes.some((n) => n.key.startsWith("x-"))).toBe(false);
    expect(seq.children?.map((c) => c.key)).toEqual(["x-t1", "x-t3"]);
    expect(seq.children?.[0]).toMatchObject({ title: "Email 1 of 2", locked: true, ref: { type: "touch", id: "t1" }, touch: { no: 1, total: 2, state: "done", parentKey: "s-c" } });
    expect(withTouches(nodes).map((n) => n.key)).toContain("x-t3");
  });

  it("orders the road by when each task next needs attention, with tasks that wait for something last", () => {
    const v = run([
      ev("step.updated", { step: step({ id: "w", kind: "meeting", title: "Agree an evaluation", at: null, condition: "Priya becomes a champion" }) }),
      ev("step.updated", { step: step({ id: "s", kind: "task", owner: "seller", title: "Get an intro", at: "2026-10-29T09:00:00.000Z" }) }),
      ev("step.updated", { step: cadence("c") }),
      ev("step.updated", { step: touch("t1", "c", 1, "2026-10-27T09:00:00.000Z") }),
    ]);
    expect(buildPath(v).filter((n) => n.phase === "ahead").map((n) => n.title)).toEqual(["Get a first conversation with Priya", "Get an intro", "Agree an evaluation"]);
    expect(buildPath(v).find((n) => n.title === "Get an intro")).toMatchObject({ owner: "seller" });
  });

  it("keeps a paused cadence on the road with its reason, and takes a stopped one off", () => {
    const paused = run([ev("step.updated", { step: cadence("c", { state: "paused", stop_reason: "Out of office (until 2026-11-09)" }) }), ev("step.updated", { step: touch("t1", "c", 1, "2026-10-27T09:00:00.000Z", "paused") })]);
    expect(buildPath(paused).find((n) => n.kind === "outreach")).toMatchObject({ note: "Out of office (until 2026-11-09)" });
    const stopped = run([ev("step.updated", { step: cadence("c", { state: "stopped", stop_reason: "They replied" }) })]);
    expect(buildPath(stopped).some((n) => n.kind === "outreach")).toBe(false);
  });

  it("never puts a touch on the road by itself", () => {
    const v = run([ev("step.updated", { step: cadence("c") }), ev("step.updated", { step: touch("t1", "c", 1, "2026-10-27T09:00:00.000Z") })]);
    expect(buildPath(v).some((n) => n.title.startsWith("Email "))).toBe(false);
  });
});

describe("folding old history", () => {
  const withMoments = (n: number) => run(Array.from({ length: n }, (_, i) => ev("timeline.outcome", { kind: "info", title: `Moment ${i + 1}` })));
  it("keeps the last few moments in view and folds the rest into one row that says how many", () => {
    const nodes = collapseHistory(buildPath(withMoments(8)), false);
    const past = nodes.filter((n) => n.phase === "past");
    expect(past.map((n) => n.title)).toEqual(["5 earlier moments", "Moment 6", "Moment 7", "Moment 8"]);
    expect(past[0]).toMatchObject({ kind: "earlier", locked: true });
  });
  it("does not fold a short history, or one the seller asked to see", () => {
    expect(collapseHistory(buildPath(withMoments(2)), false).some((n) => n.kind === "earlier")).toBe(false);
    expect(collapseHistory(buildPath(withMoments(8)), true).some((n) => n.kind === "earlier")).toBe(false);
  });
  it("leaves what is happening now and ahead alone", () => {
    const nodes = collapseHistory(buildPath(withMoments(8)), false);
    expect(nodes.at(-1)!.phase).toBe("close");
    expect(nodes.some((n) => n.phase === "now")).toBe(true);
  });
});

describe("the resting node", () => {
  it("is calm unless something really waits on the seller", () => {
    const v = { ...run([]), status: "awaiting_seller" as const };
    expect(buildPath(v).find((n) => n.here)).toMatchObject({ kind: "here", tone: "normal", title: "Aberto finished and is waiting for your reply in the chat" });
  });
});

describe("the task that is always selected on the timeline", () => {
  const task: HumanTask = { id: "t1", mission_id: "m", person: "Priya", action: "Comment", why: "w", url: null, suggested_copy: null, status: "open", created_at: "" };
  it("is what is waiting on the seller first", () => {
    expect(defaultSelectedKey(buildPath(run([ev("task.created", { task }), ev("step.updated", { step: step({}) })])))).toBe("t-t1");
  });
  it("is the next thing coming when nothing waits on the seller", () => {
    const v = run([ev("step.updated", { step: step({ id: "b", title: "Later", at: "2026-11-09T09:00:00.000Z" }) }), ev("step.updated", { step: step({ id: "a", title: "Sooner", at: "2026-10-29T09:00:00.000Z" }) })]);
    expect(defaultSelectedKey(buildPath(v))).toBe("s-a");
  });
  it("is the last thing that happened when nothing is ahead, and the close when nothing has happened", () => {
    const happened = run([ev("timeline.outcome", { kind: "info", title: "One" }), ev("timeline.outcome", { kind: "info", title: "Two" })]);
    expect(buildPath(happened).find((n) => n.key === defaultSelectedKey(buildPath(happened)))!.title).toBe("Two");
    expect(defaultSelectedKey(buildPath(run([])))).toBe("close");
  });
  it("is the outcome itself once the deal has closed", () => {
    const v = run([ev("timeline.outcome", { kind: "setback", title: "Budget gone" }), ev("step.updated", { step: step({ id: "x", kind: "close", title: "Close", at: null, state: "done", outcome: "lost" }) }), ev("mission.closed", { outcome: "lost" })]);
    expect(defaultSelectedKey(buildPath(v))).toBe("close");
  });
  it("is never the resting marker, a fold of old moments, or a loading placeholder", () => {
    const working = { ...run([]), status: "working" as const };
    expect(buildPath(working).filter((n) => n.skeleton)).toHaveLength(3);
    expect(defaultSelectedKey(buildPath(working))).toBe("close");
  });
});

describe("a task for the seller", () => {
  it("keeps a short title as it is", () => {
    expect(splitTaskTitle("Like Priya's recent posts")).toEqual({ title: "Like Priya's recent posts", rest: null });
  });
  it("cuts an old paragraph-long title at a word, and keeps the whole text", () => {
    const long = "LinkedIn wave 1: like one or two recent public posts, then send a connection request with NO note.";
    const r = splitTaskTitle(long);
    expect(r.title).toBe("LinkedIn wave 1: like one or two recent…");
    expect(r.rest).toBe(long);
  });
});

describe("the path on a calendar", () => {
  const cadence = step({ id: "c", kind: "outreach", title: "Get a first conversation with Priya", person: "Priya" });
  const touch = (id: string, n: number, at: string, state: PathStep["state"] = "scheduled") => step({ id, kind: "email", parent_id: "c", touch_no: n, at, state, person: "Priya", title: `Email ${n}` });

  it("puts each touch on its day instead of the sequence, what waits on the seller on today, and what has no day apart", () => {
    const task: HumanTask = { id: "t1", mission_id: "m", person: "Priya", action: "Like her posts", why: "w", url: null, suggested_copy: null, status: "open", created_at: "" };
    const v = run([
      ev("timeline.outcome", { kind: "setback", title: "Budget frozen" }),
      ev("task.created", { task }),
      ev("step.updated", { step: cadence }),
      ev("step.updated", { step: touch("a", 1, "2026-10-28T09:00:00.000Z") }),
      ev("step.updated", { step: touch("b", 2, "2026-11-02T09:00:00.000Z") }),
      ev("step.updated", { step: step({ id: "w", kind: "meeting", title: "Agree an evaluation", at: null, condition: "Priya becomes a champion" }) }),
    ]);
    const { byDay, undated } = calendarItems(buildPath(v), "2026-10-26");
    expect(byDay["2026-10-28"].map((n) => n.key)).toEqual(["x-a"]);
    expect(byDay["2026-11-02"].map((n) => n.key)).toEqual(["x-b"]);
    expect(byDay["2026-10-26"].some((n) => n.key === "t-t1")).toBe(true);
    expect(Object.values(byDay).flat().some((n) => n.kind === "outreach")).toBe(false);
    expect(undated.map((n) => n.title)).toContain("Agree an evaluation");
  });
});

describe("one approval for a whole sequence", () => {
  const cadence = step({ id: "c", kind: "outreach", title: "Get a first conversation with Priya", person: "Priya" });
  const written = (id: string, n: number, approval: PathStep["approval"]) => step({ id, kind: "email", parent_id: "c", touch_no: n, person: "Priya", approval, message: { subject: "Hi", body: "Hello" }, at: `2026-10-2${7 + n}T09:00:00.000Z` });

  it("counts a sequence once however many messages wait, selects it first, and marks its row, once the play is approved", () => {
    const v = run([ev("play.approved", { at: "2026-10-25T09:00:00.000Z" }), ev("step.updated", { step: cadence }), ev("step.updated", { step: written("a", 1, "needs_approval") }), ev("step.updated", { step: written("b", 2, "needs_approval") }), ev("step.updated", { step: written("c3", 3, "auto") })]);
    expect(needsYouCount(v)).toBe(1);
    const nodes = buildPath(v);
    expect(nodes.find((n) => n.kind === "outreach")).toMatchObject({ key: "s-c", toApprove: { waiting: 2, total: 3 } });
    expect(firstAttentionKey(nodes)).toBe("s-c");
  });
  it("counts nothing once the sequence is approved", () => {
    const v = run([ev("play.approved", { at: "2026-10-25T09:00:00.000Z" }), ev("step.updated", { step: cadence }), ev("step.updated", { step: written("a", 1, "approved") }), ev("step.updated", { step: written("b", 2, "auto") })]);
    expect(needsYouCount(v)).toBe(0);
    expect(buildPath(v).find((n) => n.kind === "outreach")!.toApprove).toBeUndefined();
  });
});

describe("the play waiting for its one approval", () => {
  const cadence = step({ id: "c", kind: "outreach", title: "Get a first conversation with Priya", person: "Priya" });
  const touch = (id: string, n: number, kind: PathStep["kind"] = "email") => step({ id, kind, parent_id: "c", touch_no: n, person: "Priya", approval: "needs_approval", message: { subject: "Hi", body: "Hello" }, at: `2026-10-2${7 + n}T09:00:00.000Z` });
  const laid = () => run([ev("step.updated", { step: cadence }), ev("step.updated", { step: touch("a", 1, "linkedin") }), ev("step.updated", { step: touch("b", 2) }), ev("step.updated", { step: step({ id: "t", kind: "task", owner: "seller", title: "Take Priya to lunch", at: "2026-11-02T09:00:00.000Z" }) })]);

  it("summarises what the play holds, and counts as one thing waiting however much is in it", () => {
    const play = playToApprove(laid());
    expect(play).toMatchObject({ sequences: 1, messages: 2, linkedinActions: 1, tasksForYou: 1, tasksForAgent: 0, people: 1, firstDay: "2026-10-28T09:00:00.000Z" });
    expect(needsYouCount(laid())).toBe(1);
  });
  it("lists each sequence's angle, so the seller can approve the play at a glance", () => {
    const v = run([ev("step.updated", { step: { ...cadence, angle: "Priya owns build speed. Lead with the numbers." } }), ev("step.updated", { step: touch("a", 1) })]);
    expect(playToApprove(v)!.angles).toEqual([{ person: "Priya", title: "Get a first conversation with Priya", angle: "Priya owns build speed. Lead with the numbers." }]);
  });
  it("is nothing while Aberto is still working, once approved, when closed, and when there is no play", () => {
    expect(playToApprove({ ...laid(), status: "working" as const })).toBeNull();
    expect(playToApprove({ ...laid(), mission: { ...mission, play_approved_at: "2026-10-26T09:00:00.000Z" } })).toBeNull();
    expect(playToApprove({ ...laid(), status: "closed" as const })).toBeNull();
    expect(playToApprove(run([]))).toBeNull();
  });
  it("turns into the approval of new sequences only after the play is approved", () => {
    expect(buildPath(laid()).find((n) => n.kind === "outreach")!.toApprove).toBeUndefined();
    const approved = run([ev("play.approved", { at: "2026-10-26T09:00:00.000Z" }), ev("step.updated", { step: cadence }), ev("step.updated", { step: touch("a", 1) })]);
    expect(buildPath(approved).find((n) => n.kind === "outreach")!.toApprove).toMatchObject({ waiting: 1 });
  });
});
