import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/store/db";
import { appendEvent, listEventsAfter } from "@/store/events";
import { createMission, getMission, updateMission } from "@/store/missions";
import { listActions, upsertAction } from "@/store/work";
import { tick, type TickDeps } from "@/heartbeat/tick";
import { startHeartbeat } from "@/heartbeat/start";
import { reconcileInterruptedMissions } from "@/heartbeat/recover";
import { stagedReply, stagedSignal } from "@/demo/fixtures";

const NOW = new Date("2026-10-18T12:00:00.000Z");
let missionId: string;
const run = vi.fn(async () => ({ state: "awaiting_signal" as const, pending: [] }));
const deps = (over: Partial<TickDeps> = {}): TickDeps => ({ run: run as any, now: () => NOW, isRunning: () => false, ...over });

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  resetDbForTests();
  run.mockClear();
  missionId = createMission({ company: "Acme", goal: "Break into Acme" }).id;
  updateMission(missionId, { status: "awaiting_signal", next_check_at: "2026-10-18T11:00:00.000Z" });
});

describe("tick", () => {
  it("does not call the agent when nothing changed, and records the check", async () => {
    const [r] = await tick({}, deps());
    expect(r.outcome).toBe("checked_nothing_new");
    expect(run).not.toHaveBeenCalled();
    const m = getMission(missionId)!;
    expect(m.last_checked_at).toBe(NOW.toISOString());
    expect(m.next_check_at! > NOW.toISOString()).toBe(true);
    expect(listEventsAfter(missionId, 0).map((e) => e.type)).toContain("heartbeat.checked");
  });

  it("resumes the agent once for a new staged signal, then never repeats it", async () => {
    const e = appendEvent(missionId, "signal.demo", { summary: "Priya spoke about migrations" }, { isDemo: true });
    const [first] = await tick({}, deps());
    expect(first.outcome).toBe("resumed");
    expect(run).toHaveBeenCalledTimes(1);
    expect((run.mock.calls[0] as any[])[1]).toMatchObject({ kind: "heartbeat", events: [expect.objectContaining({ seq: e.seq })] });
    updateMission(missionId, { next_check_at: "2026-10-18T11:00:00.000Z" });
    const [second] = await tick({}, deps());
    expect(second.outcome).toBe("checked_nothing_new");
    expect(run).toHaveBeenCalledTimes(1);
  });

  describe("Wake now after a run that did not finish", () => {
    const interrupted = () => {
      appendEvent(missionId, "run.started", { kind: "start" });
      appendEvent(missionId, "run.failed", { message: "The server restarted during a run. Press Wake now to continue." });
    };
    it("picks the work back up instead of reporting nothing new", async () => {
      interrupted();
      const [r] = await tick({ missionId }, deps());
      expect(r.outcome).toBe("resumed");
      expect(run).toHaveBeenCalledTimes(1);
      expect((run.mock.calls[0] as any[])[1]).toMatchObject({ kind: "follow_up", note: expect.stringMatching(/interrupted/i) });
    });
    it("does the same when the run failed but still wrote its closing event", async () => {
      appendEvent(missionId, "run.started", { kind: "start" });
      appendEvent(missionId, "run.failed", { message: "model timed out" });
      appendEvent(missionId, "run.ended", { state: "awaiting_seller" });
      expect((await tick({ missionId }, deps()))[0].outcome).toBe("resumed");
    });
    it("does not retry on its own timer, only when the seller asks", async () => {
      interrupted();
      expect((await tick({}, deps()))[0].outcome).toBe("checked_nothing_new");
      expect(run).not.toHaveBeenCalled();
    });
    it("does not retry after a run that finished normally", async () => {
      appendEvent(missionId, "run.started", { kind: "start" });
      appendEvent(missionId, "run.ended", { state: "awaiting_signal" });
      expect((await tick({ missionId }, deps()))[0].outcome).toBe("checked_nothing_new");
      expect(run).not.toHaveBeenCalled();
    });
  });

  it("pauses open actions before the agent sees a reply", async () => {
    upsertAction({ mission_id: missionId, tool_call_id: "c1", tool: "send_message", arguments: {}, why: "w", status: "awaiting_approval" });
    appendEvent(missionId, "reply.demo", { from: "Ada", text: "hi" }, { isDemo: true });
    run.mockImplementationOnce((async () => {
      expect(listActions(missionId)[0].status).toBe("paused");
      return { state: "awaiting_signal", pending: [] };
    }) as any);
    await tick({}, deps());
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("wakes the agent for a real LinkedIn reply and pauses open actions first", async () => {
    upsertAction({ mission_id: missionId, tool_call_id: "c1", tool: "send_message", arguments: {}, why: "w", status: "awaiting_approval" });
    appendEvent(missionId, "reply.linkedin", { from: "Ada", text: "hi", via: "your test profile" });
    run.mockImplementationOnce((async () => {
      expect(listActions(missionId)[0].status).toBe("paused");
      return { state: "awaiting_signal", pending: [] };
    }) as any);
    const [report] = await tick({}, deps());
    expect(report.outcome).toBe("resumed");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("skips a mission that is already running", async () => {
    appendEvent(missionId, "signal.demo", { summary: "s" }, { isDemo: true });
    const [r] = await tick({}, deps({ isRunning: () => true }));
    expect(r.outcome).toBe("skipped_running");
    expect(run).not.toHaveBeenCalled();
  });

  it("wakes a specific mission even before its next check is due", async () => {
    updateMission(missionId, { next_check_at: "2030-01-01T00:00:00.000Z" });
    appendEvent(missionId, "signal.demo", { summary: "s" }, { isDemo: true });
    const reports = await tick({ missionId }, deps());
    expect(reports[0].outcome).toBe("resumed");
  });

  it("runs the agent exactly once when two ticks race on one signal", async () => {
    appendEvent(missionId, "signal.demo", { summary: "s" }, { isDemo: true });
    await Promise.all([tick({}, deps()), tick({}, deps())]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("survives a run that throws and records the failure", async () => {
    appendEvent(missionId, "signal.demo", { summary: "s" }, { isDemo: true });
    run.mockImplementationOnce((async () => { throw new Error("model down"); }) as any);
    await expect(tick({}, deps())).resolves.toHaveLength(1);
    const failed = listEventsAfter(missionId, 0).find((e) => e.type === "run.failed");
    expect(String(failed?.payload.message)).toContain("model down");
  });

  it("runs a follow-up when one is due and nothing else changed", async () => {
    updateMission(missionId, { follow_up_at: "2026-10-18T11:30:00.000Z", follow_up_note: "Check for a reply" });
    const [r] = await tick({}, deps());
    expect(r.outcome).toBe("resumed");
    expect((run.mock.calls[0] as any[])[1]).toEqual({ kind: "follow_up", note: "Check for a reply" });
    expect(getMission(missionId)!.follow_up_at).toBeNull();
  });
});

describe("idle checks", () => {
  it("records one 'nothing new' line, not one per tick", async () => {
    await tick({}, deps());
    updateMission(missionId, { next_check_at: "2026-10-18T11:00:00.000Z" });
    await tick({}, deps());
    expect(listEventsAfter(missionId, 0).filter((e) => e.type === "heartbeat.checked")).toHaveLength(1);
    expect(getMission(missionId)!.last_checked_at).toBe(NOW.toISOString());
  });
});

describe("reconcileInterruptedMissions", () => {
  it("returns a mission stuck in 'working' after a crash to the seller, with a failure event", () => {
    updateMission(missionId, { status: "working" });
    expect(reconcileInterruptedMissions(() => false)).toBe(1);
    expect(getMission(missionId)!.status).toBe("awaiting_seller");
    const failed = listEventsAfter(missionId, 0).find((e) => e.type === "run.failed")!;
    expect(String(failed.payload.message)).toMatch(/restarted/i);
  });
  it("leaves a mission that is genuinely running alone", () => {
    updateMission(missionId, { status: "working" });
    expect(reconcileInterruptedMissions(() => true)).toBe(0);
    expect(getMission(missionId)!.status).toBe("working");
  });
});

describe("startHeartbeat", () => {
  it("starts one timer no matter how often it is called", () => {
    const g = globalThis as unknown as { __lokiHeartbeat?: NodeJS.Timeout };
    startHeartbeat();
    const first = g.__lokiHeartbeat;
    startHeartbeat();
    expect(first).toBeDefined();
    expect(g.__lokiHeartbeat).toBe(first);
    clearInterval(first);
    g.__lokiHeartbeat = undefined;
  });
});

describe("fixtures", () => {
  it("labels staged data as DEMO and names the person when given", () => {
    expect(stagedSignal("Acme", "Priya Nair").label).toBe("DEMO");
    expect(stagedSignal("Acme", "Priya Nair").summary).toContain("Priya Nair");
    expect(stagedReply("Ada Lee").label).toBe("DEMO");
  });
});
