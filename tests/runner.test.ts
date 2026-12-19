import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetCheckpointerForTests } from "@/agent/agent";
import { applyPlanOps, resolveProposal } from "@/agent/path";
import { defaultRunDeps, getPendingInterrupts, RECURSION_LIMIT, isRunning, resolveInterrupts, runMission, type RunDeps } from "@/agent/runner";
import { ProviderError } from "@/providers/crustdata";
import type { Providers } from "@/agent/tools";
import { resetDbForTests } from "@/store/db";
import { listEventsAfter } from "@/store/events";
import { createMission, getMission, updateMission } from "@/store/missions";
import { listStakeholders, setRelationshipStatus, upsertStakeholder } from "@/store/people";
import { pendingInterrupts } from "@/lib/snapshot";
import { DEFAULT_RULES, listMemoriesFor, saveProfile } from "@/store/seller";
import { listActions, listHumanTasks } from "@/store/work";
import { listSteps, saveBrief } from "@/store/steps";
import { ScriptedModel } from "./support/scripted-model";

const call = (id: string, name: string, args: object) => new AIMessage({ content: "", tool_calls: [{ id, name, args }] });
const say = (text: string) => new AIMessage({ content: text });
const soon = () => new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
/** A first run must plan the work before it can send, hand off or finish. */
const lay = (id = "lay") => call(id, "plan_work", { ops: [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", start: soon(), why: "She leads platform.", touches: [{ day: 0, channel: "email", subject: "A note for you", body: "Short note about build speed.", ask: "A reply" }, { day: 4, channel: "email", subject: "A note for you", body: "One insight for her role." }, { day: 9, channel: "email", subject: "A note for you", body: "A short proof point." }] }] });

const ada = { name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [{ claim: "leads platform" }], confidence: "low", priority: 2, why: "fits the pain" };
/** A reply to someone who wrote in: the one kind of message that still waits for the seller one at a time. */
const reply = { recipient_name: "Ada Lee", recipient_title: "Staff Engineer", channel: "email", subject: "Re: Hi", body: "Thanks Ada", why: "reply", is_reply_to_inbound: true };
const email = { recipient_name: "Ada Lee", recipient_title: "Staff Engineer", channel: "email", subject: "Hi", body: "Hello", why: "intro" };

function providers(over: Partial<Providers> = {}): Providers {
  return {
    searchPeople: vi.fn(async () => []),
    enrichCompany: vi.fn(async () => null),
    peopleSearch: vi.fn(async () => []),
    webSearch: vi.fn(async () => [{ title: "T", url: "https://u", excerpt: "e", date: null }]),
    sendTestEmail: vi.fn(async () => ({ provider_id: "m1", sent_to: "me@example.com" })),
    emailTransportReady: () => true,
    enrichWorkEmail: vi.fn(async () => null),
    linkedinTransportReady: () => false,
    queueLinkedInTouch: vi.fn(async () => ({ touchId: "t", sentTo: "x" })),
    ...over,
  };
}

let missionId: string;
const deps = (model: ScriptedModel, p: Providers): RunDeps => ({ model: () => model, providers: p });
const types = () => listEventsAfter(missionId, 0).map((e) => e.type);

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  process.env.LOKI_CHECKPOINT_PATH = path.join(os.tmpdir(), `loki-ck-${randomUUID()}.db`);
  resetDbForTests();
  resetCheckpointerForTests();
  saveProfile("demo", { products_text: "We sell CodeFlow.", icp_text: "Series B dev tool buyers.", playbook_text: "Ask me before first emails.", rules: DEFAULT_RULES });
  missionId = createMission({ company: "Acme", goal: "Break into Acme" }).id;
  updateMission(missionId, { play_approved_at: "2026-10-20T09:00:00.000Z" });
  // Most runs here start with the general brief written, as the rules require; the order itself is tested in tools.test.ts.
  saveBrief(missionId, "Acme makes dock software", [{ label: "What they do", text: "Dock scheduling software for warehouses.", basis: "known" }]);
});

const recordAda = () => upsertStakeholder({ mission_id: missionId, name: "Ada Lee", title: "Staff Engineer", role_hypothesis: "potential_champion", evidence: [], confidence: "low", relationship_status: "identified", is_missing_role: false, priority: 2, profile_url: null, rationale: null });
/** Ada is known and her cadence is already planned, so a test about sending is not about planning. */
function seedAda() {
  const ada = recordAda();
  applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", why: "She leads platform.", touches: [{ day: 0, channel: "email", subject: "A note for you", body: "Note." }, { day: 4, channel: "email", subject: "A note for you", body: "Follow-up." }] }]);
  return ada;
}

describe("runMission", () => {
  it("runs a start cycle: records a finding and a plan, then ends in the state the agent chose", async () => {
    const model = new ScriptedModel([
      call("c1", "save_account_finding", ada),
      call("f1", "assess_fit", { verdict: "strong", reasons: ["fits"], why: "fit check" }),
      lay(),
      call("c3", "finish_run", { state: "awaiting_signal", summary: "Watching for signals" }),
      say("Plan is set."),
    ]);
    const out = await runMission(missionId, { kind: "start" }, deps(model, providers()));
    expect(out.state).toBe("awaiting_signal");
    expect(listStakeholders(missionId)).toHaveLength(1);
    expect(types()).toEqual(expect.arrayContaining(["run.started", "tool.call", "tool.result", "stakeholder.updated", "step.updated", "agent.message", "run.ended"]));
    expect(getMission(missionId)!.status).toBe("awaiting_signal");
    expect(getMission(missionId)!.next_check_at).not.toBeNull();
  });

  it("lays the plan and the brief in one run, with the Close step in place from the start", async () => {
    const model = new ScriptedModel([
      call("c1", "save_account_finding", ada),
      call("f1", "assess_fit", { verdict: "strong", reasons: ["fits"], why: "fit check" }),
      call("b1", "set_brief", { headline: "A dev-tools company", sections: [{ label: "Why they fit", text: "Series B.", basis: "known" }], why: "first read" }),
      lay(),
      call("c3", "finish_run", { state: "awaiting_signal", summary: "Watching for signals" }),
      say("Done."),
    ]);
    await runMission(missionId, { kind: "start" }, deps(model, providers()));
    const steps = listEventsAfter(missionId, 0).filter((e) => e.type === "step.updated").map((e) => (e.payload.step as any).title);
    expect(steps).toEqual(expect.arrayContaining(["Close", "Get a first conversation with Ada Lee", "Email to Ada Lee"]));
    expect(types()).toContain("brief.updated");
  });

  describe("nothing is sent, handed off or finished before the plan exists", () => {
    const finish = call("fin", "finish_run", { state: "awaiting_signal", summary: "Watching for signals" });
    const fit = (verdict: string) => call("f1", "assess_fit", { verdict, reasons: ["r"], why: "fit check" });
    const resultOf = (tool: string, n = 0) => listEventsAfter(missionId, 0).filter((e) => e.type === "tool.result" && e.payload.tool === tool)[n].payload;

    it("refuses to finish with people found and no plan, and says what the plan is", async () => {
      const model = new ScriptedModel([call("c1", "save_account_finding", ada), fit("strong"), finish, say("ok")]);
      await runMission(missionId, { kind: "start" }, deps(model, providers()));
      expect(resultOf("finish_run").status).toBe("failed");
      expect(String(resultOf("finish_run").summary)).toMatch(/Lay out the play first/);
    });

    it("refuses to send a first message before the plan exists, so a run cannot pause for approval without having planned", async () => {
      const p = providers();
      const model = new ScriptedModel([call("c1", "save_account_finding", ada), fit("strong"), call("m1", "send_message", email), say("ok")]);
      const out = await runMission(missionId, { kind: "start" }, deps(model, p));
      expect(resultOf("send_message").status).toBe("failed");
      expect(String(resultOf("send_message").summary)).toMatch(/Lay out the play first/);
      expect(out.pending).toHaveLength(0);
      expect(p.sendTestEmail).not.toHaveBeenCalled();
    });

    it("refuses to hand a task to the seller before the plan exists", async () => {
      const model = new ScriptedModel([call("c1", "save_account_finding", ada), call("h1", "create_human_task", { person: "Ada Lee", action: "Comment on her post", why: "Warm first touch" }), say("ok")]);
      await runMission(missionId, { kind: "start" }, deps(model, providers()));
      expect(resultOf("create_human_task").status).toBe("failed");
      expect(listHumanTasks(missionId)).toHaveLength(0);
    });

    it("lets a run that plans first send, and the touch that goes out is marked done", async () => {
      const p = providers();
      const model = new ScriptedModel([call("c1", "save_account_finding", ada), fit("strong"), lay(), call("m1", "send_message", email), say("ok")]);
      const out = await runMission(missionId, { kind: "start" }, deps(model, p));
      expect(out.pending).toHaveLength(1); // now it pauses for the seller, with the plan already on the page
      expect(listSteps(missionId).filter((x) => x.kind === "outreach")).toHaveLength(1);
    });

    it("lets a weak fit finish without one, because outreach is on hold", async () => {
      const model = new ScriptedModel([call("c1", "save_account_finding", ada), fit("weak"), finish, say("ok")]);
      await runMission(missionId, { kind: "start" }, deps(model, providers()));
      expect(resultOf("finish_run").status).toBe("executed");
    });

    it("follows a run that ended without a plan with a run whose only job is the plan", async () => {
      // The first run saves a person and stops without planning or finishing. The follow-up run plans.
      const model = new ScriptedModel([call("c1", "save_account_finding", ada), say("Done researching."), lay("fix"), call("fin", "finish_run", { state: "awaiting_signal", summary: "Planned." }), say("ok")]);
      await runMission(missionId, { kind: "start" }, deps(model, providers()));
      expect(types().filter((t) => t === "run.started")).toHaveLength(2);
      expect(listEventsAfter(missionId, 0).some((e) => e.type === "run.started" && e.payload.kind === "plan_path")).toBe(true);
      expect(listSteps(missionId).filter((x) => x.kind === "outreach")).toHaveLength(1);
    });

    it("carries on when the model simply stops after a tool result, before recording anyone or judging the fit", async () => {
      const model = new ScriptedModel([
        call("p1", "find_people", { roles_sought: ["champion"], titles: ["platform"], why: "look" }),
        say(""),
        call("c1", "save_account_finding", ada), call("f1", "assess_fit", { verdict: "strong", reasons: ["r"], why: "fit check" }), lay(),
        call("fin", "finish_run", { state: "awaiting_seller", summary: "The play for Acme is ready for your approval." }), say("ok"),
      ]);
      const p = providers({ searchPeople: vi.fn(async () => [{ name: "Ada Lee", title: "Staff Engineer", company: "Acme", profile_url: null, headline: null, source: "crustdata" as const }]) });
      const out = await runMission(missionId, { kind: "start" }, deps(model, p));
      expect(out.state).toBe("awaiting_seller");
      expect(listEventsAfter(missionId, 0).filter((e) => e.type === "run.started").map((e) => (e.payload as any).kind)).toEqual(["start", "plan_path"]);
      expect(listStakeholders(missionId).map((s) => s.name)).toEqual(["Ada Lee"]);
      expect(listSteps(missionId).some((x) => x.kind === "outreach")).toBe(true);
      expect(types()).not.toContain("path.missing");
    });

    it("tells the seller, and does not sit quiet, when the model stops twice before finishing", async () => {
      const model = new ScriptedModel([call("p1", "find_people", { roles_sought: ["champion"], titles: ["platform"], why: "look" }), say(""), say("")]);
      const out = await runMission(missionId, { kind: "start" }, deps(model, providers()));
      expect(out.state).toBe("awaiting_seller");
      expect(getMission(missionId)!.status).toBe("awaiting_seller");
      const note = listEventsAfter(missionId, 0).find((e) => e.type === "path.missing");
      expect(String((note!.payload as any).note)).toMatch(/Wake now/);
    });

    it("says so when even the follow-up run could not plan", async () => {
      const model = new ScriptedModel([call("c1", "save_account_finding", ada), say("Done researching."), say("I could not.")]);
      await runMission(missionId, { kind: "start" }, deps(model, providers()));
      expect(types()).toContain("path.missing");
    });

    it("plans after an approval resumes a run that had already planned nothing: the resumed run cannot finish without it", async () => {
      recordAda();
      const model = new ScriptedModel([fit("strong"), finish, say("ok")]);
      await runMission(missionId, { kind: "seller_message", text: "How is it going?" }, deps(model, providers()));
      expect(resultOf("finish_run").status).toBe("failed");
    });

    it("does not ask again once a plan has ever been laid, even if everything in it is done", async () => {
      recordAda();
      const [cadence] = applyPlanOps(missionId, [{ op: "add_cadence", angle: "Lead with the reason now and one easy question about the pain; follow up with a proof point.", summary: "A short sentence the seller can read.", person: "Ada Lee", why: "She leads platform.", touches: [{ day: 0, channel: "email", subject: "A note for you", body: "a" }, { day: 3, channel: "email", subject: "A note for you", body: "b" }] }]);
      applyPlanOps(missionId, [{ op: "complete", id: cadence.id }]);
      const model = new ScriptedModel([fit("strong"), finish, say("ok")]);
      await runMission(missionId, { kind: "seller_message", text: "How is it going?" }, deps(model, providers()));
      expect(resultOf("finish_run").status).toBe("executed");
    });
  });

  it("does not reopen a closed deal when the seller writes afterwards", async () => {
    const [close] = applyPlanOps(missionId, [{ op: "propose_close", outcome: "won", why: "They signed." }]);
    resolveProposal(close.id!, "accept");
    const model = new ScriptedModel([call("c1", "finish_run", { state: "awaiting_signal", summary: "Congratulations." }), say("Done.")]);
    const out = await runMission(missionId, { kind: "seller_message", text: "Thanks!" }, deps(model, providers()));
    expect(out.state).toBe("closed");
    expect(getMission(missionId)).toMatchObject({ status: "closed", next_check_at: null });
  });

  it("pauses for approval on a reply to someone who wrote in, and does not send", async () => {
    const p = providers();
    const model = new ScriptedModel([call("c1", "send_message", reply), say("Sent.")]);
    const out = await runMission(missionId, { kind: "start" }, deps(model, p));
    expect(out.state).toBe("awaiting_seller");
    expect(out.pending).toHaveLength(1);
    expect(types()).toContain("approval.requested");
    expect(listActions(missionId)[0].status).toBe("awaiting_approval");
    expect(p.sendTestEmail).not.toHaveBeenCalled();
  });

  it("sends after approval, marks the person contacted, and records the resolution", async () => {
    const ada = seedAda();
    const p = providers();
    const model = new ScriptedModel([call("c1", "send_message", email), say("Sent.")]);
    const d = deps(model, p);
    const first = await runMission(missionId, { kind: "start" }, d);
    const out = await resolveInterrupts(missionId, { [first.pending[0].id]: { decision: "approve" } }, d);
    expect(p.sendTestEmail).toHaveBeenCalledTimes(1);
    expect(listActions(missionId)[0].status).toBe("executed");
    expect(listStakeholders(missionId).find((s) => s.id === ada.id)!.relationship_status).toBe("contacted");
    expect(types()).toContain("approval.resolved");
    expect(out.pending).toHaveLength(0);
  });

  it("never sends after a rejection", async () => {
    const p = providers();
    const model = new ScriptedModel([call("c1", "send_message", reply), say("Understood.")]);
    const d = deps(model, p);
    const first = await runMission(missionId, { kind: "start" }, d);
    await resolveInterrupts(missionId, { [first.pending[0].id]: { decision: "reject" } }, d);
    expect(p.sendTestEmail).not.toHaveBeenCalled();
    expect(listActions(missionId)[0].status).toBe("failed");
  });

  it("asks which scope a preference applies to and saves a future memory", async () => {
    const model = new ScriptedModel([call("c1", "save_seller_preference", { text: "Don't approach executives yet", why: "seller correction" }), say("Noted.")]);
    const d = deps(model, providers());
    const first = await runMission(missionId, { kind: "seller_message", text: "Don't approach executives yet" }, d);
    expect(types()).toContain("scope.requested");
    await resolveInterrupts(missionId, { [first.pending[0].id]: { scope: "future" } }, d);
    const other = createMission({ company: "Other", goal: "g" });
    expect(listMemoriesFor(other.id).map((m) => m.text)).toEqual(["Don't approach executives yet"]);
  });

  it("keeps a pending approval resolvable after a server restart", async () => {
    seedAda();
    const p = providers();
    const model = new ScriptedModel([call("c1", "send_message", email), say("Sent.")]);
    const d = deps(model, p);
    const first = await runMission(missionId, { kind: "start" }, d);
    resetCheckpointerForTests(); // new process, same checkpoint file
    expect(await getPendingInterrupts(missionId, d)).toHaveLength(1);
    await resolveInterrupts(missionId, { [first.pending[0].id]: { decision: "approve" } }, d);
    expect(p.sendTestEmail).toHaveBeenCalledTimes(1);
  });

  it("does not start a second run for a mission that is already running", async () => {
    // A run that finishes by itself: the backstop for a run that merely stops has nothing to add, so the model is called once.
    const model = new ScriptedModel([call("fit1", "assess_fit", { verdict: "strong", reasons: ["r"], why: "fit check" }), call("fin1", "finish_run", { state: "awaiting_signal", summary: "Watching for signals." }), say("hi")]);
    const d = deps(model, providers());
    const p1 = runMission(missionId, { kind: "start" }, d);
    expect(isRunning(missionId)).toBe(true);
    const second = await runMission(missionId, { kind: "start" }, d);
    await p1;
    expect(second.skipped).toBe("already_running");
    expect(model.calls).toBe(3);
    expect(isRunning(missionId)).toBe(false);
  });

  it("ends cleanly and records a failed action when providers fail", async () => {
    const boom = async () => { throw new ProviderError("x", "HTTP 401", 401); };
    const p = providers({ searchPeople: vi.fn(boom), peopleSearch: vi.fn(boom) });
    const model = new ScriptedModel([
      call("c1", "find_people", { roles_sought: ["champion"], titles: ["engineering"], why: "look" }),
      call("f1", "assess_fit", { verdict: "unclear", reasons: ["could not research"], why: "fit check" }),
      call("c2", "finish_run", { state: "awaiting_seller", summary: "Search failed" }),
      say("The people search failed."),
    ]);
    const out = await runMission(missionId, { kind: "start" }, deps(model, p));
    expect(listActions(missionId)[0].status).toBe("failed");
    expect(listStakeholders(missionId)).toHaveLength(0);
    expect(out.state).toBe("awaiting_seller");
    expect(types()).toContain("run.ended");
  });

  it("stops at the step limit instead of looping forever", async () => {
    const model = new ScriptedModel(Array.from({ length: RECURSION_LIMIT }, (_, i) => call(`loop${i}`, "web_search", { query: "q", why: "research" })));
    const out = await runMission(missionId, { kind: "start" }, deps(model, providers()));
    // The run never got as far as a fit verdict, so the seller is told it stopped rather than left looking at a quiet mission.
    expect(out.state).toBe("awaiting_seller");
    const ended = listEventsAfter(missionId, 0).find((e) => e.type === "run.ended")!;
    expect(String(ended.payload.note)).toMatch(/step limit/i);
  });

  it("sets a pending approval aside explicitly when something new arrives, so the card and the checkpoint agree", async () => {
    const p = providers();
    const model = new ScriptedModel([call("c1", "send_message", reply), say("Waiting for you."), say("Noted, I will adjust.")]);
    const d = deps(model, p);
    await runMission(missionId, { kind: "start" }, d);
    expect(pendingInterrupts(missionId)).toHaveLength(1);
    await runMission(missionId, { kind: "seller_message", text: "Use a more technical angle" }, d);
    const resolved = listEventsAfter(missionId, 0).find((e) => e.type === "approval.resolved")!;
    expect(resolved.payload).toMatchObject({ decision: "defer", by: "system" });
    expect(pendingInterrupts(missionId)).toHaveLength(0);
    expect(await getPendingInterrupts(missionId, d)).toHaveLength(0);
    expect(listActions(missionId)[0].status).toBe("paused");
    expect(p.sendTestEmail).not.toHaveBeenCalled();
  });

  it("records where the seller was on their message, so the chat can show it", async () => {
    const model = new ScriptedModel([say("Shortened.")]);
    const context = { kind: "touch" as const, label: "Email 2 to Ada Lee", id: "t-1" };
    await runMission(missionId, { kind: "seller_message", text: "Make it shorter", context }, deps(model, providers()));
    expect(listEventsAfter(missionId, 0).find((e) => e.type === "seller.message")!.payload).toEqual({ text: "Make it shorter", context });
  });

  it("answers the seller first, then puts a paused draft back in front of them", async () => {
    const p = providers();
    const model = new ScriptedModel([
      call("c1", "send_message", reply),
      say("Paused; I will come back to it."),
      call("f1", "assess_fit", { verdict: "strong", reasons: ["fits"], why: "fit check" }),
      call("x1", "finish_run", { state: "awaiting_seller", summary: "The new signal changes nothing." }),
      say("All done."),
      call("c2", "send_message", reply),
    ]);
    const d = deps(model, p);
    await runMission(missionId, { kind: "start" }, d);
    const out = await runMission(missionId, { kind: "heartbeat", events: [] }, d);
    expect(out.pending).toHaveLength(1);
    expect(pendingInterrupts(missionId)).toHaveLength(1);
    expect(listEventsAfter(missionId, 0).filter((e) => e.type === "approval.requested")).toHaveLength(2);
    const [oldDraft, newDraft] = listActions(missionId).filter((a) => a.tool === "send_message");
    expect(oldDraft.result).toMatchObject({ superseded: true });
    expect(newDraft.status).toBe("awaiting_approval");
    expect(getMission(missionId)!.status).toBe("awaiting_seller");
    // the seller hears the answer once; the set-aside step and the put-back step say nothing
    const said = listEventsAfter(missionId, 0).filter((e) => e.type === "agent.message").map((e) => e.payload.text);
    expect(said).toEqual(["The new signal changes nothing."]);
    expect(p.sendTestEmail).not.toHaveBeenCalled();
  });

  it("does not put a draft back for someone who has since replied", async () => {
    const model = new ScriptedModel([call("c1", "send_message", email), say("Paused."), call("f1", "assess_fit", { verdict: "strong", reasons: ["fits"], why: "fit" }), call("x1", "finish_run", { state: "awaiting_signal", summary: "Ada replied." }), say("Done.")]);
    const d = deps(model, providers());
    const ada = seedAda();
    await runMission(missionId, { kind: "start" }, d);
    setRelationshipStatus(ada.id, "contacted");
    setRelationshipStatus(ada.id, "replied");
    const out = await runMission(missionId, { kind: "heartbeat", events: [] }, d);
    expect(out.pending).toHaveLength(0);
    expect(listEventsAfter(missionId, 0).filter((e) => e.type === "approval.requested")).toHaveLength(1);
  });

  it("does not record a resolution when the mission is already running", async () => {
    const model = new ScriptedModel([say("hi")]);
    const d = deps(model, providers());
    const p1 = runMission(missionId, { kind: "start" }, d);
    const out = await resolveInterrupts(missionId, { nope: { decision: "approve" } }, d);
    await p1;
    expect(out.skipped).toBe("already_running");
    expect(types()).not.toContain("approval.resolved");
  });

  it("returns the mission to the seller, with a failure event, when the run cannot even start", async () => {
    const d: RunDeps = { model: () => { throw new Error("no api key"); }, providers: providers() };
    const out = await runMission(missionId, { kind: "start" }, d);
    expect(out.state).toBe("awaiting_seller");
    expect(getMission(missionId)!.status).toBe("awaiting_seller");
    const failed = listEventsAfter(missionId, 0).find((e) => e.type === "run.failed")!;
    expect(String(failed.payload.message)).toContain("no api key");
    expect(isRunning(missionId)).toBe(false);
  });

  it("shows the seller one message per run: the run's summary, not the thinking out loud", async () => {
    const narrated = (text: string, id: string, name: string, args: object) => new AIMessage({ content: text, tool_calls: [{ id, name, args }] });
    const model = new ScriptedModel([
      narrated("Now I will record the stakeholders.", "c1", "save_account_finding", ada),
      narrated("Fit looks fine, wrapping up.", "f1", "assess_fit", { verdict: "strong", reasons: ["fits"], why: "fit check" }),
      lay(),
      narrated("Here is my long take with **bold** and - bullets.", "c3", "finish_run", { state: "awaiting_seller", summary: "**Start** with Ada.\n- She is the champion." }),
      say("All done."),
    ]);
    await runMission(missionId, { kind: "start" }, deps(model, providers()));
    const said = listEventsAfter(missionId, 0).filter((e) => e.type === "agent.message").map((e) => e.payload.text);
    expect(said).toEqual(["Start with Ada.\nShe is the champion."]);
  });

  it("falls back to the agent's last words when a run ends without finishing", async () => {
    const model = new ScriptedModel([call("c1", "web_search", { query: "q", why: "research" }), say("Here is what I found.")]);
    await runMission(missionId, { kind: "start" }, deps(model, providers()));
    const said = listEventsAfter(missionId, 0).filter((e) => e.type === "agent.message").map((e) => e.payload.text);
    expect(said).toEqual(["Here is what I found."]);
  });

  it("gives model calls a time limit and one retry so a hung call cannot stall a mission", () => {
    process.env.ANTHROPIC_API_KEY = "k";
    const model: any = defaultRunDeps().model();
    expect(model.caller.maxRetries).toBe(1);
    expect(model.clientOptions?.timeout).toBe(120000);
  });
});
