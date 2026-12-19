import { env } from "@/lib/env";
import type { Basis, EntityType, EpisodeKind, RawEdge, RawGraph, RawNode } from "./types";

/** The graph cannot be reached: no URL is set, the network failed, the call timed out, or the service answered 5xx. Callers carry on without it. */
export class GraphUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GraphUnavailableError";
  }
}

/** The service refused the API key (401 or 403): GRAPHITI_API_KEY is missing or differs from the service's. Nothing works until it is fixed. */
export class GraphAuthError extends GraphUnavailableError {
  constructor(message: string) {
    super(message);
    this.name = "GraphAuthError";
  }
}

/** The service answered, but refused the request (a 4xx). Trying again will not help, except for 408 and 429. */
export class GraphRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GraphRequestError";
  }
}

export interface EpisodeRequest {
  group_id: string;
  name: string;
  body: string;
  kind: EpisodeKind;
  /** Must start with the kind, e.g. "reply: Priya Nair via email". */
  source_description: string;
  /** ISO 8601: when it happened. */
  reference_time: string;
  default_basis?: Basis;
  default_source?: string;
}

export interface FactEndpoint {
  name: string;
  type: EntityType;
  attributes?: Record<string, unknown>;
}

export interface FactRequest {
  group_id: string;
  source: FactEndpoint;
  target: FactEndpoint;
  relation: string;
  fact: string;
  basis: Basis;
  confidence?: number;
  source_text?: string;
  valid_at?: string;
}

export interface EpisodeResponse {
  episode_uuid: string;
  nodes: RawNode[];
  edges: RawEdge[];
}

/** How long each kind of call may take. Episodes run the model and facts embed and compare against stored ones (several seconds against the real service); only what the seller waits on is quick. */
export const TIMEOUT_MS = { read: 3000, verdict: 3000, search: 10_000, clear: 30_000, fact: 60_000, episode: 300_000 } as const;

export interface GraphClientOptions {
  /** Defaults to GRAPHITI_URL, read on every call so the setting can change while the app runs. */
  baseUrl?: string;
  /** Tests pass a fake. Defaults to the global fetch, looked up on every call so a stub is picked up. */
  fetch?: typeof fetch;
}

export function createGraphClient(opts: GraphClientOptions = {}) {
  async function call<T>(method: string, path: string, timeoutMs: number, body?: unknown): Promise<T> {
    const base = (opts.baseUrl ?? env.graphitiUrl).replace(/\/+$/, "");
    if (!base) throw new GraphUnavailableError("GRAPHITI_URL is not set");
    const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(env.graphitiApiKey ? { "x-api-key": env.graphitiApiKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new GraphUnavailableError(`The graph service did not answer: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status >= 500) throw new GraphUnavailableError(`The graph service failed with ${res.status}`);
    if (res.status === 401 || res.status === 403) throw new GraphAuthError(`The graph service refused the API key (${res.status}): check GRAPHITI_API_KEY`);
    if (!res.ok) {
      let detail = "";
      try {
        const j = (await res.json()) as { detail?: unknown };
        detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? "");
      } catch {
        /* no body */
      }
      throw new GraphRequestError(res.status, `The graph service refused the request (${res.status})${detail ? `: ${detail}` : ""}`);
    }
    try {
      return (await res.json()) as T;
    } catch {
      throw new GraphUnavailableError("The graph service sent an answer that is not JSON");
    }
  }

  return {
    health: () => call<{ ok: boolean }>("GET", "/healthz", TIMEOUT_MS.read),
    addEpisode: (req: EpisodeRequest) => call<EpisodeResponse>("POST", "/episodes", TIMEOUT_MS.episode, req),
    addFact: (req: FactRequest) => call<{ edge: RawEdge }>("POST", "/facts", TIMEOUT_MS.fact, req),
    confirmFact: (groupId: string, uuid: string) => call<{ edge: RawEdge }>("POST", `/facts/${encodeURIComponent(uuid)}/confirm`, TIMEOUT_MS.verdict, { group_id: groupId }),
    rejectFact: (groupId: string, uuid: string) => call<{ edge: RawEdge }>("POST", `/facts/${encodeURIComponent(uuid)}/reject`, TIMEOUT_MS.verdict, { group_id: groupId }),
    getGraph: (groupId: string) => call<RawGraph>("GET", `/graph?group_id=${encodeURIComponent(groupId)}`, TIMEOUT_MS.read),
    search: (groupId: string, query: string, limit = 10) => call<{ edges: RawEdge[] }>("POST", "/search", TIMEOUT_MS.search, { group_id: groupId, query, limit }),
    clearGroup: (groupId: string) => call<{ ok: boolean }>("DELETE", `/groups/${encodeURIComponent(groupId)}`, TIMEOUT_MS.clear),
  };
}

export type GraphClient = ReturnType<typeof createGraphClient>;
