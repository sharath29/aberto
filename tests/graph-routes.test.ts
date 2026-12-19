import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let who = "demo";
vi.mock("@/lib/owner", async (orig) => ({ ...((await orig()) as object), currentUserId: vi.fn(async () => who) }));
import { resetDbForTests } from "@/store/db";
import { listEventsAfter } from "@/store/events";
import { createMission, updateMission } from "@/store/missions";
import { insertStep } from "@/store/steps";
import { accountOf } from "@/graph/service";
import { runTool, type ToolContext } from "@/agent/tools";
import * as graphRoute from "../app/api/missions/[id]/graph/route";
import * as factRoute from "../app/api/missions/[id]/graph/facts/[factId]/route";

const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const post = (body: unknown) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const get = () => new Request("http://x/api");
const empty = { status: "empty", updatedAt: null, newToday: 0, nodes: [], links: [], inferred: [], conversations: [], steps: [], pending: 0 };
const edgeOf = (over: object = {}) => ({ uuid: "e1", source_uuid: "a", target_uuid: "b", name: "REPORTS_TO", fact: "Dana reports to Marcus", basis: "inferred", confidence: 0.5, source: "Guessed from titles", verdict: null, valid_at: "2026-10-18T00:00:00.000Z", invalid_at: null, expired_at: null, created_at: "2026-10-18T00:00:00.000Z", episodes: [], ...over });

let missionId: string;
beforeEach(() => {
  process.env.LOKI_DB_PATH = ":memory:";
  process.env.GRAPHITI_URL = "http://graph";
  who = "demo";
  resetDbForTests();
  missionId = createMission({ company: "Acme", goal: "g" }).id;
});
afterEach(() => {
  delete process.env.GRAPHITI_URL;
  vi.unstubAllGlobals();
});

describe("GET /api/missions/[id]/graph", () => {
  it("shapes what the service returns", async () => {
    const fetchFake = vi.fn(async () => Response.json({ nodes: [{ uuid: "p", name: "Priya", type: "Person", summary: null, attributes: { title: "VP" }, created_at: "2026-10-18T00:00:00.000Z" }], edges: [], episodes: [] }));
    vi.stubGlobal("fetch", fetchFake);
    const res = await graphRoute.GET(get(), params({ id: missionId }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "ok", nodes: [{ id: "p", label: "Priya", type: "person", subtitle: "VP" }] });
    expect((fetchFake.mock.calls[0] as any)[0]).toBe(`http://graph/graph?group_id=${missionId}`);
  });
  it("joins you to the account's company, selling to it while open and won once the Close step says so", async () => {
    const graph = { nodes: [{ uuid: "co", name: "ACME", type: "Company", summary: null, attributes: {}, created_at: "2026-10-18T00:00:00.000Z" }], edges: [], episodes: [] };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(graph)));
    const youLink = async () => ((await (await graphRoute.GET(get(), params({ id: missionId }))).json()).links as any[]).find((l) => l.source === "you");
    expect(await youLink()).toMatchObject({ target: "co", relation: "SELLING_TO" });
    insertStep({ mission_id: missionId, kind: "close", title: "Close", why: "w", state: "done", edited_by: "agent", outcome: "won" });
    updateMission(missionId, { status: "closed" });
    expect(accountOf(missionId)).toMatchObject({ company: "Acme", status: "won" });
    expect(await youLink()).toMatchObject({ target: "co", relation: "WON", fact: "You won ACME as a customer" });
    expect(accountOf("missing")).toBeNull();
  });
  it("answers an empty graph as empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ nodes: [], edges: [], episodes: [] })));
    expect(await (await graphRoute.GET(get(), params({ id: missionId }))).json()).toEqual(empty);
  });
  it("is unavailable, with 200, when GRAPHITI_URL is unset, when the service is down, and when it fails", async () => {
    const down = vi.fn(async () => { throw new TypeError("connection refused"); });
    vi.stubGlobal("fetch", down);
    for (const setup of [() => delete process.env.GRAPHITI_URL, () => { process.env.GRAPHITI_URL = "http://graph"; }]) {
      setup();
      const res = await graphRoute.GET(get(), params({ id: missionId }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ...empty, status: "unavailable" });
    }
    vi.stubGlobal("fetch", vi.fn(async () => new Response("oops", { status: 500 })));
    expect((await (await graphRoute.GET(get(), params({ id: missionId }))).json()).status).toBe("unavailable");
  });
  it("is not found for someone else's mission", async () => {
    who = "someone-else";
    expect((await graphRoute.GET(get(), params({ id: missionId }))).status).toBe(404);
  });
});

describe("POST /api/missions/[id]/graph/facts/[factId]", () => {
  it("confirms a fact straight at the service and appends graph.updated", async () => {
    const fetchFake = vi.fn(async () => Response.json({ edge: edgeOf({ basis: "known", verdict: "confirmed" }) }));
    vi.stubGlobal("fetch", fetchFake);
    const res = await factRoute.POST(post({ verdict: "confirm" }), params({ id: missionId, factId: "e1" }));
    expect(await res.json()).toEqual({ ok: true });
    const [url, init] = fetchFake.mock.calls[0] as any;
    expect([url, init.method, JSON.parse(init.body)]).toEqual(["http://graph/facts/e1/confirm", "POST", { group_id: missionId }]);
    expect(listEventsAfter(missionId, 0).some((e) => e.type === "graph.updated")).toBe(true);
  });
  it("rejects a fact that is wrong", async () => {
    const fetchFake = vi.fn(async () => Response.json({ edge: edgeOf({ verdict: "rejected" }) }));
    vi.stubGlobal("fetch", fetchFake);
    expect((await factRoute.POST(post({ verdict: "wrong" }), params({ id: missionId, factId: "e1" }))).status).toBe(200);
    expect((fetchFake.mock.calls[0] as any)[0]).toBe("http://graph/facts/e1/reject");
  });
  it("answers 503 graph_unavailable when the service is down, or unset, and appends nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("down"); }));
    const res = await factRoute.POST(post({ verdict: "confirm" }), params({ id: missionId, factId: "e1" }));
    expect([res.status, await res.json()]).toEqual([503, { error: "graph_unavailable" }]);
    delete process.env.GRAPHITI_URL;
    expect((await factRoute.POST(post({ verdict: "confirm" }), params({ id: missionId, factId: "e1" }))).status).toBe(503);
    expect(listEventsAfter(missionId, 0).some((e) => e.type === "graph.updated")).toBe(false);
  });
  it("answers 404 for a fact the service does not know, 400 for a bad body, and 404 for someone else's mission", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: "no such fact" }, { status: 404 })));
    expect((await factRoute.POST(post({ verdict: "confirm" }), params({ id: missionId, factId: "nope" }))).status).toBe(404);
    expect((await factRoute.POST(post({ verdict: "maybe" }), params({ id: missionId, factId: "e1" }))).status).toBe(400);
    who = "someone-else";
    expect((await factRoute.POST(post({ verdict: "confirm" }), params({ id: missionId, factId: "e1" }))).status).toBe(404);
  });
});

describe("recall_account", () => {
  const ctx = (): ToolContext => ({ missionId, triggerEventId: null, providers: {} as any, state: { budgetUsed: 0 } });

  it("returns what the graph remembers, with basis and dates, works before the brief exists, and is not counted against the budget", async () => {
    const fetchFake = vi.fn(async () => Response.json({ edges: [edgeOf(), edgeOf({ uuid: "e2", fact: "Dana led Platform", basis: "known", source: null, valid_at: null, invalid_at: "2026-12-19T00:00:00.000Z" })] }));
    vi.stubGlobal("fetch", fetchFake);
    const c = ctx();
    const out: any = await runTool(c, "recall_account", "r1", { question: "who does Dana report to", why: "check before planning" });
    expect(out.status).toBe("executed");
    expect(out.data.facts).toEqual([
      { fact: "Dana reports to Marcus", basis: "inferred", source: "Guessed from titles", since: "Oct 18" },
      { fact: "Dana led Platform", basis: "known", since: "Oct 18", no_longer_true: "replaced Dec 19" },
    ]);
    expect(JSON.parse(String((fetchFake.mock.calls[0] as any)[1].body))).toEqual({ group_id: missionId, query: "who does Dana report to", limit: 10 });
    expect(c.state.budgetUsed).toBe(0);
  });
  it("tells the agent to plan without it when the graph is down or off", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("down"); }));
    const down: any = await runTool(ctx(), "recall_account", "r2", { question: "who introduced Dana", why: "check" });
    expect(down.status).toBe("unavailable");
    expect(down.summary).toMatch(/plan from the brief/i);
    delete process.env.GRAPHITI_URL;
    expect(((await runTool(ctx(), "recall_account", "r3", { question: "who introduced Dana", why: "check" })) as any).status).toBe("unavailable");
  });
});
