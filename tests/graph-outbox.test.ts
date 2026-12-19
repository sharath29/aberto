import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, resetDbForTests } from "@/store/db";
import { listEventsAfter } from "@/store/events";
import { createMission } from "@/store/missions";
import { createGraphClient, GraphRequestError, TIMEOUT_MS } from "@/graph/client";
import { CLAIM_LEASE_MS, countOutbox, enqueueGraphJob, listOutbox, MAX_ATTEMPTS, pendingGraphJobs, replaceWithClear, RETRY_MAX_MS, retryDelayMs, runOutboxOnce } from "@/graph/outbox";
import { queueJobs } from "@/graph/feed";

const episode = (name: string) => ({ name, body: "b", kind: "finding" as const, source_description: "finding: x", reference_time: "2026-12-19T00:00:00.000Z" });
const ok = (body: unknown = { episode_uuid: "u", nodes: [{}, {}], edges: [{}] }) => new Response(JSON.stringify(body), { status: 200 });

let a: string;
let b: string;
let clock = new Date("2026-12-19T10:00:00.000Z");
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));
const run = (fetchImpl: typeof fetch) => runOutboxOnce({ client: createGraphClient({ baseUrl: "http://graph", fetch: fetchImpl }), now: () => clock });

beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  process.env.GRAPHITI_URL = "http://graph";
  resetDbForTests();
  clock = new Date("2026-12-19T10:00:00.000Z");
  a = createMission({ company: "Acme", goal: "g" }).id;
  b = createMission({ company: "Globex", goal: "g" }).id;
});
afterEach(() => {
  delete process.env.GRAPHITI_URL;
});

describe("enqueueGraphJob", () => {
  it("does nothing when GRAPHITI_URL is unset", () => {
    delete process.env.GRAPHITI_URL;
    expect(enqueueGraphJob(a, "episode", episode("x"))).toBe(false);
    expect(countOutbox()).toEqual({ queued: 0, done: 0, failed: 0 });
  });
  it("writes a row, and skips a second one with the same key unless the first was given up on", () => {
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "k" })).toBe(true);
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "k" })).toBe(false);
    expect(enqueueGraphJob(b, "episode", episode("x"), { dedupeKey: "k" })).toBe(true);
    listOutbox(a).forEach((r) => expect(r.state).toBe("queued"));
  });
});

describe("dedupe keys with a version", () => {
  it("skips the latest version of a subject, but sends an earlier one again when it comes back", () => {
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "finding:priya#K1" })).toBe(true);
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "finding:priya#K1" })).toBe(false);
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "finding:priya#K2" })).toBe(true);
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "finding:priya#K1" })).toBe(true);
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "finding:dana#K1" })).toBe(true);
    expect(enqueueGraphJob(a, "episode", episode("x"), { dedupeKey: "finding:priya#K1" })).toBe(false);
  });
});

describe("runOutboxOnce", () => {
  it("does not send a job that another process has already claimed", async () => {
    enqueueGraphJob(a, "episode", episode("x"), { now: clock });
    const [row] = listOutbox(a);
    // Another process claims the row first, which moves its next attempt past now.
    getDb().prepare("UPDATE graph_outbox SET next_attempt_at=? WHERE id=?").run(new Date(clock.getTime() + 60_000).toISOString(), row.id);
    const fetchFake = vi.fn(async () => ok());
    expect(await run(fetchFake as unknown as typeof fetch)).toEqual({ done: 0, retried: 0, failed: 0 });
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it("sends a job with the mission as group_id, marks it done and appends graph.updated", async () => {
    enqueueGraphJob(a, "episode", episode("x"), { now: clock });
    const fetchFake = vi.fn(async () => ok());
    expect(await run(fetchFake as any)).toEqual({ done: 1, retried: 0, failed: 0 });
    const [url, init] = fetchFake.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://graph/episodes");
    expect(JSON.parse(String(init.body))).toMatchObject({ group_id: a, name: "x", kind: "finding" });
    expect(listOutbox(a)[0]).toMatchObject({ state: "done" });
    expect(listEventsAfter(a, 0).filter((e) => e.type === "graph.updated").map((e) => e.payload)).toEqual([{ kind: "episode", nodes: 2, edges: 1 }]);
  });

  it("sends a fact to /facts", async () => {
    enqueueGraphJob(a, "fact", { source: { name: "P", type: "Person" }, target: { name: "Acme", type: "Company" }, relation: "WORKS_AT", fact: "P works at Acme", basis: "known" }, { now: clock });
    const fetchFake = vi.fn(async () => ok({ edge: {} }));
    await run(fetchFake as any);
    expect((fetchFake.mock.calls[0] as any)[0]).toBe("http://graph/facts");
    expect(listEventsAfter(a, 0).some((e) => e.type === "graph.updated" && (e.payload as any).kind === "fact")).toBe(true);
  });

  it("keeps jobs in order within a mission, one in flight, while other missions go alongside", async () => {
    enqueueGraphJob(a, "episode", episode("a1"), { now: clock });
    enqueueGraphJob(a, "episode", episode("a2"), { now: clock });
    enqueueGraphJob(b, "episode", episode("b1"), { now: clock });
    const seen: string[] = [];
    const fetchFake = vi.fn(async (_u: string, init: RequestInit) => {
      seen.push(JSON.parse(String(init.body)).name);
      return ok();
    });
    expect(await run(fetchFake as any)).toMatchObject({ done: 2 });
    expect(seen).toEqual(["a1", "b1"]);
    await run(fetchFake as any);
    expect(seen).toEqual(["a1", "b1", "a2"]);
  });

  it("holds the later jobs of a mission while an earlier one waits out its backoff", async () => {
    enqueueGraphJob(a, "episode", episode("a1"), { now: clock });
    enqueueGraphJob(a, "episode", episode("a2"), { now: clock });
    const down = vi.fn(async () => new Response("{}", { status: 503 }));
    expect(await run(down as any)).toEqual({ done: 0, retried: 1, failed: 0 });
    const [first, second] = listOutbox(a);
    expect(first).toMatchObject({ attempts: 1, state: "queued" });
    expect(first.last_error).toMatch(/503/);
    expect(Date.parse(first.next_attempt_at) - clock.getTime()).toBe(retryDelayMs(1));
    expect(second.attempts).toBe(0);
    // Not due yet: nothing is sent.
    const quiet = vi.fn(async () => ok());
    expect(await run(quiet as any)).toEqual({ done: 0, retried: 0, failed: 0 });
    expect(quiet).not.toHaveBeenCalled();
    // After the wait the first goes, then the second.
    advance(retryDelayMs(1));
    expect(await run(quiet as any)).toMatchObject({ done: 1 });
    expect(listOutbox(a).map((r) => r.state)).toEqual(["done", "queued"]);
  });

  it("doubles the wait with each failure, up to a cap", () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([10_000, 20_000, 40_000, 80_000]);
    expect(retryDelayMs(30)).toBe(600_000);
  });

  it("gives up after the maximum number of attempts, keeps the row and its error, and moves on to the next job", async () => {
    enqueueGraphJob(a, "episode", episode("a1"), { now: clock });
    enqueueGraphJob(a, "episode", episode("a2"), { now: clock });
    const down = vi.fn(async () => { throw new TypeError("fetch failed"); });
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      advance(700_000);
      await run(down as any);
    }
    expect(listOutbox(a)[0]).toMatchObject({ state: "failed", attempts: MAX_ATTEMPTS });
    expect(listOutbox(a)[0].last_error).toMatch(/did not answer/);
    advance(700_000);
    const up = vi.fn(async () => ok());
    expect(await run(up as any)).toMatchObject({ done: 1 });
    expect(listOutbox(a).map((r) => r.state)).toEqual(["failed", "done"]);
    expect(listEventsAfter(a, 0).filter((e) => e.type === "graph.updated")).toHaveLength(1);
  });

  it("does not retry a refusal that will not change", async () => {
    enqueueGraphJob(a, "episode", episode("a1"), { now: clock });
    await run((async () => new Response(JSON.stringify({ detail: "bad kind" }), { status: 422 })) as any);
    expect(listOutbox(a)[0]).toMatchObject({ state: "failed", attempts: 1 });
    expect(listOutbox(a)[0].last_error).toMatch(/422.*bad kind/);
  });

  it("does not append graph.updated for a clear job, and does not send a job for a mission that is gone", async () => {
    enqueueGraphJob(a, "clear", {}, { now: clock });
    const gone = "00000000-0000-0000-0000-000000000000";
    enqueueGraphJob(gone, "episode", episode("x"), { now: clock });
    enqueueGraphJob(gone, "clear", {}, { now: clock });
    const fetchFake = vi.fn(async () => ok({ ok: true }));
    await run(fetchFake as any);
    expect((fetchFake.mock.calls as any[]).map((c) => [c[0], c[1].method]).sort()).toEqual([[`http://graph/groups/${a}`, "DELETE"]]);
    expect(listOutbox(gone)[0]).toMatchObject({ state: "done", last_error: "skipped: the mission was deleted", claimed_until: null });
    // The skipped job no longer stands in line, so the clear behind it goes on the next pass.
    await run(fetchFake as any);
    expect((fetchFake.mock.calls as any[]).map((c) => c[0])).toContain(`http://graph/groups/${gone}`);
    expect(listEventsAfter(a, 0).some((e) => e.type === "graph.updated")).toBe(false);
    expect(listEventsAfter(gone, 0)).toEqual([]);
  });

  it("holds a claim longer than the slowest call, so another process never sends the same job twice", () => {
    expect(CLAIM_LEASE_MS).toBeGreaterThan(Math.max(...Object.values(TIMEOUT_MS)));
  });

  it("writes back only the holder's result: a claim lost meanwhile changes nothing", async () => {
    enqueueGraphJob(a, "episode", episode("x"), { now: clock });
    const fetchFake = vi.fn(async () => {
      // While this request is out, another process takes the row over (as if the lease had run out).
      getDb().prepare("UPDATE graph_outbox SET claimed_until='other' WHERE mission_id=?").run(a);
      return ok();
    });
    await run(fetchFake as any);
    expect(listOutbox(a)[0]).toMatchObject({ state: "queued", claimed_until: "other" });
    expect(listEventsAfter(a, 0).some((e) => e.type === "graph.updated")).toBe(false);
  });

  it("keeps a job being sent when its mission is deleted, so the clear waits behind it", async () => {
    enqueueGraphJob(a, "episode", episode("first"), { now: clock });
    enqueueGraphJob(a, "episode", episode("second"), { now: clock });
    let release!: () => void;
    const fetchFake = vi.fn((url: string) => (url.endsWith("/episodes") ? new Promise<Response>((r) => (release = () => r(ok()))) : Promise.resolve(ok({ ok: true }))));
    const pass = run(fetchFake as any);
    await vi.waitFor(() => expect(fetchFake).toHaveBeenCalledTimes(1));
    replaceWithClear(a, clock);
    expect(listOutbox(a).map((r) => [r.kind, JSON.parse(r.payload).name ?? null])).toEqual([["episode", "first"], ["clear", null]]);
    release();
    await pass;
    await run(fetchFake as any);
    expect((fetchFake.mock.calls as any[]).map((c) => c[0])).toEqual(["http://graph/episodes", `http://graph/groups/${a}`]);
  });

  it("waits on a refused API key without using up the job's tries", async () => {
    enqueueGraphJob(a, "episode", episode("x"), { now: clock });
    await run((async () => new Response(JSON.stringify({ detail: "bad key" }), { status: 401 })) as any);
    const [row] = listOutbox(a);
    expect(row).toMatchObject({ state: "queued", attempts: 0, claimed_until: null });
    expect(row.last_error).toMatch(/GRAPHITI_API_KEY/);
    expect(Date.parse(row.next_attempt_at) - clock.getTime()).toBe(RETRY_MAX_MS);
  });
});

describe("writes under way", () => {
  const syncs = (id: string) => listEventsAfter(id, 0).filter((e) => e.type === "graph.sync").map((e) => e.payload);

  it("counts jobs not yet tried and jobs being sent, but not one waiting to retry, a failed one, a done one or a clear", async () => {
    enqueueGraphJob(a, "episode", episode("a1"), { now: clock });
    enqueueGraphJob(a, "episode", episode("a2"), { now: clock });
    enqueueGraphJob(b, "clear", {}, { now: clock });
    expect(pendingGraphJobs(a, clock)).toBe(2);
    expect(pendingGraphJobs(b, clock)).toBe(0);

    // While a1 is being sent it still counts.
    let release!: () => void;
    const held = new Promise<Response>((resolve) => (release = () => resolve(ok())));
    const sending = run(vi.fn(() => held) as any);
    await vi.waitFor(() => expect(listOutbox(a)[0].claimed_until).not.toBeNull());
    expect(pendingGraphJobs(a, clock)).toBe(2);
    release();
    await sending;
    expect(pendingGraphJobs(a, clock)).toBe(1);

    // a2 fails once: while it waits out its backoff the graph is not changing, so it does not count.
    await run(vi.fn(async () => new Response("down", { status: 503 })) as any);
    expect(listOutbox(a)[1]).toMatchObject({ state: "queued", attempts: 1 });
    expect(pendingGraphJobs(a, clock)).toBe(0);
  });

  it("tells the room when writes are queued, and when one fails, with how many are left; a write that lands says graph.updated", async () => {
    queueJobs(a, [
      { kind: "episode", payload: episode("a1"), dedupeKey: "k1" },
      { kind: "episode", payload: episode("a2"), dedupeKey: "k2" },
    ] as never, clock);
    expect(syncs(a)).toEqual([{ pending: 2 }]);
    // Nothing new queued (both are repeats): no event.
    queueJobs(a, [{ kind: "episode", payload: episode("a1"), dedupeKey: "k1" }] as never, clock);
    expect(syncs(a)).toHaveLength(1);

    await run(vi.fn(async () => ok()) as any);
    expect(syncs(a)).toHaveLength(1);
    expect(listEventsAfter(a, 0).filter((e) => e.type === "graph.updated")).toHaveLength(1);

    await run(vi.fn(async () => new Response("down", { status: 503 })) as any);
    expect(syncs(a).at(-1)).toEqual({ pending: 0 });
  });
});

describe("the client", () => {
  it("treats a network failure, a timeout and a 5xx as unavailable, and a 4xx as a refusal", async () => {
    const mk = (f: typeof fetch) => createGraphClient({ baseUrl: "http://graph", fetch: f });
    await expect(mk((async () => { throw new TypeError("boom"); }) as any).health()).rejects.toMatchObject({ name: "GraphUnavailableError" });
    await expect(mk((async () => { throw new DOMException("t", "TimeoutError"); }) as any).health()).rejects.toMatchObject({ name: "GraphUnavailableError" });
    await expect(mk((async () => new Response("", { status: 500 })) as any).health()).rejects.toMatchObject({ name: "GraphUnavailableError" });
    await expect(mk((async () => new Response("{}", { status: 404 })) as any).confirmFact(a, "f")).rejects.toBeInstanceOf(GraphRequestError);
    delete process.env.GRAPHITI_URL;
    await expect(createGraphClient().health()).rejects.toMatchObject({ name: "GraphUnavailableError" });
  });
  it("sends x-api-key only when GRAPHITI_API_KEY is set", async () => {
    const f = vi.fn(async () => ok({ ok: true }));
    await createGraphClient({ baseUrl: "http://graph", fetch: f as any }).health();
    expect((f.mock.calls[0] as any)[1].headers).not.toHaveProperty("x-api-key");
    process.env.GRAPHITI_API_KEY = "k1";
    try {
      await createGraphClient({ baseUrl: "http://graph", fetch: f as any }).addFact({} as any);
      expect((f.mock.calls[1] as any)[1].headers).toMatchObject({ "x-api-key": "k1", "content-type": "application/json" });
    } finally {
      delete process.env.GRAPHITI_API_KEY;
    }
  });
  it("sends a timeout signal with each call", async () => {
    const f = vi.fn(async () => ok({ nodes: [], edges: [], episodes: [] }));
    await createGraphClient({ baseUrl: "http://graph/", fetch: f as any }).getGraph("m 1");
    const [url, init] = f.mock.calls[0] as any;
    expect(url).toBe("http://graph/graph?group_id=m%201");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
