import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@langchain/langgraph", async (orig) => ({ ...((await orig()) as object), interrupt: vi.fn(() => ({ decision: "reject" })) }));
import { interrupt } from "@langchain/langgraph";
import { resetDbForTests } from "@/store/db";
import { appendEvent, latestEventType, listRecentHistory } from "@/store/events";
import { createMission, updateMission } from "@/store/missions";
import { upsertStakeholder } from "@/store/people";
import { insertStep, saveBrief } from "@/store/steps";
import { DEFAULT_RULES, saveProfile } from "@/store/seller";
import { upsertAction, updateAction } from "@/store/work";
import { runTool, type Providers, type ToolContext } from "@/agent/tools";
import { backfillMissions } from "@/graph/backfill";
import { briefJobs, eventJob, evidenceSource, feedBrief, feedFinding, findingJobs, sentJob, tailEvents } from "@/graph/feed";
import { isBareApproval } from "@/graph/approval";
import { listOutbox, runOutboxOnce } from "@/graph/outbox";
import { deleteMission } from "@/store/reset";
import { createGraphClient } from "@/graph/client";
import type { Stakeholder } from "@/types";

let missionId: string;
const stakeholder = (over: Partial<Stakeholder> = {}): Stakeholder => ({
  id: "s1", mission_id: "m", name: "Priya Nair", title: "VP Platform", role_hypothesis: "potential_champion", evidence: [{ claim: "Spoke about migrations", source_url: "https://x/talk" }],
  confidence: "high", relationship_status: "identified", is_missing_role: false, priority: 1, prev_priority: null, profile_url: null, rationale: "Owns the migration", email: null, email_status: null, email_note: null, photo_url: null, updated_at: "2026-12-19T00:00:00.000Z", ...over,
});
const jobs = () => listOutbox(missionId).map((r) => ({ kind: r.kind, key: r.dedupe_key, payload: JSON.parse(r.payload) }));

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  process.env.GRAPHITI_URL = "http://graph";
  resetDbForTests();
  vi.mocked(interrupt).mockReset();
  vi.mocked(interrupt).mockImplementation((() => ({ decision: "reject" })) as any);
  saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: DEFAULT_RULES });
  missionId = createMission({ company: "Acme", goal: "g" }).id;
});

describe("findings", () => {
  it("makes a WORKS_AT fact and a finding episode, known when confidence is not low", () => {
    const [fact, episode] = findingJobs({ company: "Acme" }, stakeholder(), new Date("2026-12-19T10:00:00.000Z"));
    expect(fact.payload).toMatchObject({
      source: { name: "Priya Nair", type: "Person", attributes: { title: "VP Platform", role: "potential_champion", confidence: "high" } },
      target: { name: "Acme", type: "Company" },
      relation: "WORKS_AT", basis: "known", confidence: 0.9, source_text: "x",
    });
    expect(episode.payload).toMatchObject({ kind: "finding", name: "Finding · Priya Nair", source_description: "finding: Priya Nair", reference_time: "2026-12-19T10:00:00.000Z" });
    expect((episode.payload as any).default_basis).toBeUndefined();
    expect((episode.payload as any).body).toMatch(/Evidence:\n- Spoke about migrations \(https:\/\/x\/talk\)/);
  });
  it("marks low confidence as inferred at 0.4 on both the fact and the episode, and falls back on the source text", () => {
    const [fact, episode] = findingJobs({ company: "Acme" }, stakeholder({ confidence: "low", evidence: [] }));
    expect(fact.payload).toMatchObject({ basis: "inferred", confidence: 0.4, source_text: "Aberto's research" });
    expect((episode.payload as any).default_basis).toBe("inferred");
    expect(findingJobs({ company: "Acme" }, stakeholder({ confidence: "medium" }))[0].payload).toMatchObject({ basis: "known", confidence: 0.7 });
  });
  it("skips a missing role", () => {
    expect(findingJobs({ company: "Acme" }, stakeholder({ is_missing_role: true }))).toEqual([]);
  });
});

describe("the brief", () => {
  it("makes one episode per section carrying that section's basis", () => {
    const out = briefJobs({ company: "Acme" }, { headline: "Acme makes dock software", sections: [{ label: "What they do", text: "Docks.", basis: "known" }, { label: "Least sure about", text: "Budget.", basis: "unknown" }, { label: "How buying works", text: "Committee.", basis: "inferred" }] });
    expect(out.map((j) => [(j.payload as any).name, (j.payload as any).kind, (j.payload as any).default_basis])).toEqual([["Brief · What they do", "brief", "known"], ["Brief · Least sure about", "brief", "unknown"], ["Brief · How buying works", "brief", "inferred"]]);
    expect(new Set(out.map((j) => j.dedupeKey)).size).toBe(3);
  });
});

describe("conversations", () => {
  it("names sent messages by channel and day and carries the final words", () => {
    const email = sentJob({ actionId: "a1", channel: "email", recipient: "Priya Nair", recipientTitle: "VP Platform", subject: "Migrations", body: "Hi Priya, a thought.", at: new Date("2026-12-18T09:00:00.000Z") });
    expect(email.payload).toMatchObject({ name: "Email · Dec 18", kind: "sent_email", source_description: "sent_email: to Priya Nair via email", reference_time: "2026-12-18T09:00:00.000Z" });
    expect((email.payload as any).body).toBe('Aberto emailed Priya Nair (VP Platform) for the seller on Dec 18. Subject: "Migrations".\n\nHi Priya, a thought.');
    const li = sentJob({ actionId: "a2", channel: "linkedin", recipient: "Priya Nair", body: "", followup: "Thanks for connecting", at: new Date("2026-12-18T09:00:00.000Z") });
    expect(li.payload).toMatchObject({ name: "LinkedIn · Dec 18", kind: "sent_linkedin" });
    expect((li.payload as any).body).toMatch(/connection request.*\n\n\(no note\)\n\nOnce they accept, the follow-up is:\nThanks for connecting/);
  });
  it("makes replies and the seller's chat from events, at the event's own time", () => {
    const at = "2026-12-19T15:30:00.000Z";
    const reply = eventJob({ seq: 7, type: "reply.demo", payload: { from: "Priya Nair", text: "Happy to intro you." }, created_at: at })!;
    expect(reply.payload).toMatchObject({ name: "Reply · Dec 19", kind: "reply", source_description: "reply: Priya Nair via email", reference_time: at });
    expect(reply.dedupeKey).toBe("event:7");
    expect(eventJob({ seq: 8, type: "reply.linkedin", payload: { from: "Priya Nair", text: "Hi" }, created_at: at })!.payload).toMatchObject({ source_description: "reply: Priya Nair via LinkedIn" });
    expect(eventJob({ seq: 9, type: "seller.message", payload: { text: "Dana is the blocker" }, created_at: at })!.payload).toMatchObject({ name: "Chat · Dec 19", kind: "seller_chat", reference_time: at });
    expect(eventJob({ seq: 10, type: "signal.demo", payload: { text: "x" }, created_at: at })).toBeNull();
  });
  it("leaves out a chat message that only approves a suggestion", () => {
    const at = "2026-12-19T15:30:00.000Z";
    expect(eventJob({ seq: 11, type: "seller.message", payload: { text: "Yes, go with your suggestion." }, created_at: at })).toBeNull();
    expect(eventJob({ seq: 12, type: "seller.message", payload: { text: "Yes, but only email George" }, created_at: at })).not.toBeNull();
  });
});

describe("isBareApproval", () => {
  it("is true only when every word is part of an approval", () => {
    for (const t of ["Yes, go with your suggestion.", "ok thanks!", "Sounds good, go ahead", "Go with Aberto's suggestion", "👍", "Yes yes"]) expect(isBareApproval(t)).toBe(true);
    for (const t of ["Yes, but only email George", "Dana is the blocker", "go", "Okay, Thursday works", "no"]) expect(isBareApproval(t)).toBe(false);
  });
});

describe("what happened on the deal", () => {
  const at = "2026-12-19T10:46:13.000Z";
  const acme = { company: "Acme" };
  it("records a meeting, a win or a setback as an outcome the graph draws, at the event's time", () => {
    const meeting = eventJob({ seq: 20, type: "timeline.outcome", payload: { kind: "meeting", title: "First call held with Priya and Dana", detail: "Dana asked about SSO.", person: "Priya Nair" }, created_at: at }, acme)!;
    expect(meeting.dedupeKey).toBe("event:20");
    expect(meeting.payload).toMatchObject({ name: "Meeting · Dec 19", kind: "outcome", source_description: "outcome: meeting: First call held with Priya and Dana", reference_time: at });
    expect((meeting.payload as any).body).toBe("The seller had a meeting or call on Dec 19 with Priya Nair at Acme.\n\nFirst call held with Priya and Dana. Dana asked about SSO.");
    const win = eventJob({ seq: 21, type: "timeline.outcome", payload: { kind: "win", title: "Acme signed the contract.", detail: null, person: null }, created_at: at }, acme)!;
    expect(win.payload).toMatchObject({ name: "Win · Dec 19", kind: "outcome", source_description: "outcome: win: Acme signed the contract." });
    expect((win.payload as any).body).toBe("The deal with Acme moved forward on Dec 19.\n\nAcme signed the contract.");
    expect(eventJob({ seq: 22, type: "timeline.outcome", payload: { kind: "setback", title: "Budget frozen" }, created_at: at }, acme)!.payload).toMatchObject({ name: "Setback · Dec 19", kind: "outcome" });
  });
  it("records a plain fact as a note the graph does not draw, and skips an outcome with no title", () => {
    expect(eventJob({ seq: 23, type: "timeline.outcome", payload: { kind: "info", title: "Docs received" }, created_at: at }, acme)!.payload).toMatchObject({ name: "Note · Dec 19", kind: "note", source_description: "note: Docs received" });
    expect(eventJob({ seq: 24, type: "timeline.outcome", payload: { kind: "win", title: " " }, created_at: at }, acme)).toBeNull();
  });
  it("records the deal closing as a note", () => {
    const won = eventJob({ seq: 25, type: "mission.closed", payload: { outcome: "won" }, created_at: at }, acme)!;
    expect(won.payload).toMatchObject({ name: "Won · Dec 19", kind: "note", source_description: "note: Deal won", reference_time: at });
    expect((won.payload as any).body).toBe("The seller closed the deal with Acme on Dec 19.\n\nThe deal was won.");
    expect(eventJob({ seq: 26, type: "mission.closed", payload: { outcome: "lost" }, created_at: at }, acme)!.payload).toMatchObject({ source_description: "note: Deal lost" });
  });
  it("records a message the seller sent by hand from a task, once, and no other task", () => {
    const task = { id: "t1", mission_id: "m", person: "Priya Nair", action: "Send this email", why: "w", url: null, suggested_copy: "Hi Priya, Thursday works.", status: "done", created_at: at };
    const job = eventJob({ seq: 27, type: "task.updated", payload: { task }, created_at: at })!;
    expect(job.dedupeKey).toBe("sent:task-t1");
    expect(job.payload).toMatchObject({ name: "Email · Dec 19", kind: "sent_email", source_description: "sent_email: to Priya Nair via email", reference_time: at });
    expect((job.payload as any).body).toBe("The seller emailed Priya Nair on Dec 19, from Aberto's draft.\n\nHi Priya, Thursday works.");
    expect(eventJob({ seq: 28, type: "task.updated", payload: { task: { ...task, action: "Send a LinkedIn message" } }, created_at: at })!.payload).toMatchObject({ kind: "sent_linkedin" });
    expect(eventJob({ seq: 29, type: "task.updated", payload: { task: { ...task, status: "open" } }, created_at: at })).toBeNull();
    expect(eventJob({ seq: 30, type: "task.updated", payload: { task: { ...task, status: "dismissed" } }, created_at: at })).toBeNull();
    expect(eventJob({ seq: 31, type: "task.updated", payload: { task: { ...task, action: "Comment on Priya's post" } }, created_at: at })).toBeNull();
    for (const action of ["Reply to Priya's post", "Write a comment on Priya's post", "Send Priya a connection request", "Send a comment on her post"]) {
      expect(eventJob({ seq: 33, type: "task.updated", payload: { task: { ...task, action } }, created_at: at })).toBeNull();
    }
    expect(eventJob({ seq: 34, type: "task.updated", payload: { task: { ...task, action: "Send call recap to Priya" } }, created_at: at })!.payload).toMatchObject({ kind: "sent_email" });
    expect(eventJob({ seq: 35, type: "task.updated", payload: { task: { ...task, action: "Send Priya a note", url: "https://www.linkedin.com/in/priya" } }, created_at: at })!.payload).toMatchObject({ kind: "sent_linkedin" });
    expect(eventJob({ seq: 32, type: "task.updated", payload: { task: { ...task, suggested_copy: null } }, created_at: at })).toBeNull();
  });
});

describe("the agent's tools feed the outbox", () => {
  const ctx = (p: Partial<Providers> = {}): ToolContext => ({ missionId, triggerEventId: null, providers: { emailTransportReady: () => true, sendTestEmail: vi.fn(async () => ({ provider_id: "1", sent_to: "me@x.com" })), linkedinTransportReady: () => false, ...p } as any, state: {} });
  const brief = () => saveBrief(missionId, "h", [{ label: "What they do", text: "Docks.", basis: "known" }]);

  it("queues the fact and the episode for save_account_finding, and nothing when GRAPHITI_URL is unset", async () => {
    brief();
    await runTool(ctx(), "save_account_finding", "f1", { name: "Priya Nair", title: "VP", role_hypothesis: "potential_champion", evidence: [{ claim: "c" }], confidence: "low", priority: 1, why: "found" });
    expect(jobs().map((j) => [j.kind, j.payload.basis ?? j.payload.default_basis])).toEqual([["fact", "inferred"], ["episode", "inferred"]]);
    delete process.env.GRAPHITI_URL;
    await runTool(ctx(), "save_account_finding", "f2", { name: "Dana Kim", role_hypothesis: "blocker", evidence: [], confidence: "high", priority: 2, why: "found" });
    expect(jobs()).toHaveLength(2);
  });
  it("queues each brief section once, and again only when one changes", async () => {
    const args = { headline: "Acme makes docks", sections: [{ label: "What they do", text: "Docks.", basis: "known" }, { label: "Fit", text: "Maybe.", basis: "inferred" }], why: "first brief" };
    await runTool(ctx(), "set_brief", "b1", args);
    await runTool(ctx(), "set_brief", "b2", { ...args, sections: [args.sections[0], { label: "Fit", text: "Likely.", basis: "inferred" }] });
    expect(jobs().map((j) => j.payload.name)).toEqual(["Brief · What they do", "Brief · Fit", "Brief · Fit"]);
  });
  it("queues an email with the final words after the seller's edits at approval", async () => {
    brief();
    saveProfile("demo", { products_text: "p", icp_text: "i", playbook_text: "b", rules: { approve_play: true, approve_replies: true } });
    updateMission(missionId, { play_approved_at: "2026-10-20T09:00:00.000Z" });
    insertStep({ mission_id: missionId, kind: "task", title: "Get a warm introduction", owner: "seller", done_when: "They agree.", at: "2099-01-01T09:00:00.000Z", why: "Seeded", state: "scheduled", edited_by: "agent" });
    upsertStakeholder({ mission_id: missionId, name: "Tomas Berg", title: "CTO", role_hypothesis: "executive_sponsor", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 5, profile_url: null, rationale: null });
    vi.mocked(interrupt).mockReturnValueOnce({ decision: "approve", edits: { subject: "Edited subject", body: "Edited body" } });
    const out: any = await runTool(ctx(), "send_message", "s1", { recipient_name: "Tomas Berg", channel: "email", subject: "Hi", body: "Original body", why: "intro", is_reply_to_inbound: true });
    expect(out.status).toBe("executed");
    const [job] = jobs().filter((j) => j.payload.kind === "sent_email");
    expect(job.payload.body).toContain("Edited body");
    expect(job.payload.body).toContain('Subject: "Edited subject"');
    expect(job.payload.body).not.toContain("Original body");
    expect(job.key).toMatch(/^sent:/);
  });
  it("never lets a failure in the graph reach the tool", async () => {
    brief();
    process.env.GRAPHITI_URL = "http://graph";
    const out: any = await runTool(ctx(), "save_account_finding", "f3", { name: "Priya Nair", role_hypothesis: "x", evidence: [], confidence: "high", priority: 1, why: "found" });
    expect(out.status).toBe("executed");
  });
});

describe("tailing the event table", () => {
  it("starts at the newest event, so history is left to the backfill", () => {
    appendEvent(missionId, "reply.demo", { from: "Priya", text: "old" });
    expect(tailEvents()).toBe(0);
    expect(jobs()).toEqual([]);
  });
  it("then picks up replies and seller messages once each, from any route, and ignores other events", () => {
    tailEvents();
    appendEvent(missionId, "reply.demo", { from: "Priya Nair", text: "Yes" });
    appendEvent(missionId, "tool.call", { x: 1 });
    appendEvent(missionId, "seller.message", { text: "Focus on Priya" });
    appendEvent(missionId, "reply.linkedin", { from: "Dana Kim", text: "Hello" });
    expect(tailEvents()).toBe(3);
    expect(tailEvents()).toBe(0);
    expect(jobs().map((j) => j.payload.kind)).toEqual(["reply", "seller_chat", "reply"]);
    appendEvent(missionId, "reply.demo", { from: "Priya Nair", text: "Again" });
    expect(tailEvents()).toBe(1);
  });
  it("picks up outcomes, finished message tasks and the deal closing, naming the mission's company", () => {
    tailEvents();
    const task = { id: "t9", mission_id: missionId, person: "Priya Nair", action: "Send this email", why: "w", url: null, suggested_copy: "Hi", status: "done", created_at: "2026-12-19T00:00:00.000Z" };
    appendEvent(missionId, "timeline.outcome", { kind: "meeting", title: "Call with Priya", detail: null, person: "Priya Nair" });
    appendEvent(missionId, "task.updated", { task });
    appendEvent(missionId, "task.updated", { task });
    appendEvent(missionId, "seller.message", { text: "Sounds good" });
    appendEvent(missionId, "mission.closed", { outcome: "won" });
    expect(tailEvents()).toBe(3);
    expect(jobs().map((j) => j.payload.source_description)).toEqual(["outcome: meeting: Call with Priya", "sent_email: to Priya Nair via email", "note: Deal won"]);
    expect(jobs()[0].payload.body).toContain("at Acme");
  });
  it("does not queue anything for a mission that no longer exists", () => {
    tailEvents();
    appendEvent("gone", "reply.demo", { from: "P", text: "x" });
    expect(tailEvents()).toBe(0);
  });
});

describe("graph.* events", () => {
  it("do not count as the latest event, so the heartbeat's 'checked' line is not repeated, and never reach the agent's history", () => {
    appendEvent(missionId, "heartbeat.checked", {});
    appendEvent(missionId, "graph.updated", { kind: "episode" });
    expect(latestEventType(missionId)).toBe("heartbeat.checked");
    expect(listRecentHistory(missionId).map((e) => e.type)).toEqual([]);
  });
});

describe("the backfill", () => {
  it("queues people, the brief, sends and replies once, however often it runs, and agrees with the live feed", async () => {
    saveBrief(missionId, "h", [{ label: "What they do", text: "Docks.", basis: "known" }]);
    upsertStakeholder({ mission_id: missionId, name: "Priya Nair", title: "VP", role_hypothesis: "potential_champion", evidence: [{ claim: "c" }], confidence: "high", relationship_status: "identified", is_missing_role: false, priority: 1, profile_url: null, rationale: null });
    upsertStakeholder({ mission_id: missionId, name: "Not found yet", title: null, role_hypothesis: "economic_buyer", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: true, priority: 2, profile_url: null, rationale: null });
    const sent = upsertAction({ mission_id: missionId, tool_call_id: "t1", tool: "send_message", arguments: { recipient_name: "Priya Nair", channel: "email", subject: "Hi", body: "Hello" }, why: "w", status: "planned" }).action;
    updateAction(sent.id, { status: "executed" });
    const held = upsertAction({ mission_id: missionId, tool_call_id: "t2", tool: "send_message", arguments: { recipient_name: "Priya Nair", channel: "email", subject: "Hi", body: "Hello" }, why: "w", status: "planned" }).action;
    updateAction(held.id, { status: "handed_off" });
    appendEvent(missionId, "reply.demo", { from: "Priya Nair", text: "Yes" });
    appendEvent(missionId, "seller.message", { text: "Focus on Priya" });
    appendEvent(missionId, "seller.message", { text: "ok" });
    appendEvent(missionId, "timeline.outcome", { kind: "win", title: "Acme signed", detail: null, person: null });
    appendEvent(missionId, "mission.closed", { outcome: "won" });
    expect(backfillMissions()).toEqual({ missions: 1, queued: 8 });
    expect(backfillMissions(missionId).queued).toBe(0);
    expect(jobs().map((j) => j.kind)).toEqual(["fact", "episode", "episode", "episode", "episode", "episode", "episode", "episode"]);
    expect(jobs().slice(-2).map((j) => j.payload.source_description)).toEqual(["outcome: win: Acme signed", "note: Deal won"]);
    // Once sent, running it again still adds nothing.
    await runOutboxOnce({ client: createGraphClient({ baseUrl: "http://graph", fetch: (async () => new Response(JSON.stringify({ edge: {}, nodes: [], edges: [] }))) as any }) });
    expect(backfillMissions().queued).toBe(0);
  });
});

describe("demo reset", () => {
  it("drops what was waiting for the mission and leaves a single clear job, leaving other missions' jobs alone", async () => {
    const other = createMission({ company: "Globex", goal: "g" }).id;
    feedBrief(missionId, { mission_id: missionId, headline: "h", sections: [{ label: "L", text: "t", basis: "known" }], updated_at: "2026-12-19T00:00:00.000Z" });
    feedFinding(missionId, stakeholder());
    feedFinding(other, stakeholder());
    expect(jobs().length).toBe(3);
    await deleteMission(missionId);
    expect(jobs().map((j) => j.kind)).toEqual(["clear"]);
    expect(listOutbox(other)).toHaveLength(2);
  });
});

describe("evidenceSource", () => {
  it("names the site of the first linked claim, LinkedIn by name, else Aberto's research", () => {
    expect(evidenceSource([{ claim: "Staff Engineer" }, { claim: "Profile", source_url: "https://www.linkedin.com/in/priya" }])).toBe("LinkedIn");
    expect(evidenceSource([{ claim: "Talk", source_url: "https://www.northwind.dev/blog/ci" }])).toBe("northwind.dev");
    expect(evidenceSource([{ claim: "Bad link", source_url: "not a url" }])).toBe("Aberto's research");
    expect(evidenceSource([])).toBe("Aberto's research");
  });
});
