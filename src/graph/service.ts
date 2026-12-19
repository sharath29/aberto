import { env } from "@/lib/env";
import { appendEvent } from "@/store/events";
import { getMission } from "@/store/missions";
import { listSteps } from "@/store/steps";
import { createGraphClient, GraphRequestError, GraphUnavailableError, type GraphClient } from "./client";
import { shortDate } from "./dates";
import { pendingGraphJobs } from "./outbox";
import { shapeGraph, unavailableGraph } from "./shape";
import type { AccountState, FactVerdict, GraphResponse, RawEdge } from "./types";

/**
 * Where the deal stands, for the line from "you" to the account's company: open since the mission started, or won or lost since
 * the Close step was decided. Null when the mission is gone.
 */
export function accountOf(missionId: string): AccountState | null {
  const mission = getMission(missionId);
  if (!mission) return null;
  if (mission.status !== "closed") return { company: mission.company, status: "open", since: mission.created_at };
  const close = listSteps(missionId)
    .filter((s) => s.kind === "close" && s.outcome)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  return { company: mission.company, status: close?.outcome === "won" ? "won" : "lost", since: close?.updated_at ?? mission.last_checked_at ?? mission.created_at };
}

/** What the page gets for a mission: the shaped graph, or "unavailable" when the service is off or does not answer in time. */
export async function loadGraph(missionId: string, client: GraphClient = createGraphClient(), now: Date = new Date(), opts: { sellerName?: string; account?: AccountState | null } = {}): Promise<GraphResponse> {
  if (!env.graphitiUrl) return unavailableGraph();
  let pending = 0;
  try {
    pending = pendingGraphJobs(missionId, now);
  } catch (e) {
    console.error("could not count graph writes", e);
  }
  try {
    return { ...shapeGraph(await client.getGraph(missionId), now, opts), pending };
  } catch (e) {
    if (!(e instanceof GraphUnavailableError) && !(e instanceof GraphRequestError)) console.error("graph read failed", e);
    return { ...unavailableGraph(), pending };
  }
}

export type VerdictResult = { ok: true } | { ok: false; error: "graph_unavailable" | "not_found" };

/**
 * The seller's verdict on a guessed fact. It goes straight to the service, not through the outbox, because the seller is waiting for the answer.
 */
export async function applyVerdict(missionId: string, factId: string, verdict: FactVerdict, client: GraphClient = createGraphClient()): Promise<VerdictResult> {
  if (!env.graphitiUrl) return { ok: false, error: "graph_unavailable" };
  try {
    if (verdict === "confirm") await client.confirmFact(missionId, factId);
    else await client.rejectFact(missionId, factId);
  } catch (e) {
    if (e instanceof GraphRequestError && e.status === 404) return { ok: false, error: "not_found" };
    return { ok: false, error: "graph_unavailable" };
  }
  appendEvent(missionId, "graph.updated", { kind: "verdict", verdict, nodes: 0, edges: 1 });
  return { ok: true };
}

/** One fact for the model: the sentence, how sure it is, where it came from and when, and whether it has since been replaced. */
export function describeFact(e: RawEdge): Record<string, unknown> {
  const gone = e.invalid_at ?? e.expired_at;
  return {
    fact: e.fact,
    basis: e.verdict === "confirmed" ? "known (the seller confirmed it)" : e.verdict === "rejected" ? "rejected by the seller" : e.basis,
    ...(e.source ? { source: e.source } : {}),
    ...(e.valid_at || e.created_at ? { since: shortDate(e.valid_at ?? e.created_at) } : {}),
    ...(gone ? { no_longer_true: `replaced ${shortDate(gone)}` } : {}),
  };
}

export const RECALL_UNAVAILABLE = "The knowledge graph is not available right now. Plan from the brief and from the people you have recorded.";

/** What recall_account answers. Never throws: when the graph is down the agent is told to plan without it. */
export async function recallAccount(missionId: string, question: string, client: GraphClient = createGraphClient()): Promise<{ status: "executed" | "unavailable"; summary: string; data?: Record<string, unknown> }> {
  if (!env.graphitiUrl) return { status: "unavailable", summary: RECALL_UNAVAILABLE };
  try {
    const { edges } = await client.search(missionId, question, 10);
    const facts = edges.map(describeFact);
    return {
      status: "executed",
      summary: facts.length ? `${facts.length} fact${facts.length === 1 ? "" : "s"} remembered about this account` : "Nothing remembered about this yet. Rely on the brief and the people you recorded.",
      data: { facts },
    };
  } catch {
    return { status: "unavailable", summary: RECALL_UNAVAILABLE };
  }
}
