/**
 * Shapes shared by the Graphiti client, the graph routes and the graph UI.
 *
 * Two layers:
 * - Raw*: what the Graphiti service in services/graphiti returns over HTTP (snake_case, as Python writes it).
 * - Graph*: what GET /api/missions/[id]/graph returns to the page, ready to draw (camelCase).
 */

/** Whether a fact is sourced (known), Aberto's reading (inferred), or a gap it could not fill (unknown). */
export type Basis = "known" | "inferred" | "unknown";

/** Our own node types in Graphiti. Episodes are Graphiti's own and become "conversation" nodes when they are conversations. */
export type EntityType = "Person" | "Team" | "Topic" | "Company";

/** Our own relations. Each one carries basis, confidence and source. */
export const RELATIONS = ["REPORTS_TO", "MEMBER_OF", "LEADS", "WORKS_AT", "CHAMPIONS", "OWNS", "INTRODUCED", "CAN_BLOCK", "MENTIONS"] as const;
export type Relation = (typeof RELATIONS)[number];

/**
 * What an episode is, carried in its source_description so the graph can tell conversations from Aberto's own notes.
 * Conversations (sent_email, sent_linkedin, reply, seller_chat) and outcomes (a meeting, a win or a setback on the deal) are drawn
 * as nodes; findings, brief sections and notes (a fact Aberto wrote down, the deal closing) are not.
 */
export type EpisodeKind = "finding" | "brief" | "sent_email" | "sent_linkedin" | "reply" | "seller_chat" | "outcome" | "note";
export const CONVERSATION_KINDS: readonly EpisodeKind[] = ["sent_email", "sent_linkedin", "reply", "seller_chat", "outcome"];

/** The deal as the seller sees it, which the graph draws as the line from "you" to the account's company. */
export interface AccountState {
  company: string;
  status: "open" | "won" | "lost";
  /** When the deal started (open) or closed (won or lost). */
  since: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Raw shapes from the Graphiti service (see services/graphiti/README.md for the endpoints).

export interface RawNode {
  uuid: string;
  name: string;
  /** One of EntityType when Graphiti classified it, else "Entity". */
  type: EntityType | "Entity";
  summary: string | null;
  /** Typed attributes, e.g. Person: { title, role }. */
  attributes: Record<string, unknown>;
  created_at: string;
}

export interface RawEdge {
  uuid: string;
  source_uuid: string;
  target_uuid: string;
  /** The relation name, e.g. REPORTS_TO. Graphiti may also return relations outside RELATIONS; keep them. */
  name: string;
  /** The fact in a sentence, e.g. "Dana Kim reports to Marcus Webb". */
  fact: string;
  basis: Basis;
  /** 0 to 1, or null when unknown. */
  confidence: number | null;
  /** Where the fact came from, in a few words, e.g. "Guessed from titles" or "Priya's reply". */
  source: string | null;
  /** Set when the seller confirmed or rejected it in the app: "confirmed" | "rejected". */
  verdict: "confirmed" | "rejected" | null;
  valid_at: string | null;
  /** When the fact stopped being true, e.g. replaced by a newer fact. */
  invalid_at: string | null;
  /** When Graphiti retired the edge (contradicted or rejected). */
  expired_at: string | null;
  created_at: string;
  /** uuids of the episodes this fact was taken from. */
  episodes: string[];
}

export interface RawEpisode {
  uuid: string;
  name: string;
  content: string;
  /** Starts with an EpisodeKind, e.g. "reply: Priya Nair via email". */
  source_description: string;
  /** When it happened (the reference time we sent). */
  valid_at: string;
  created_at: string;
  /** uuids of the entity nodes this episode mentions (Graphiti's episodic MENTIONS edges). */
  mentions: string[];
}

export interface RawGraph {
  nodes: RawNode[];
  edges: RawEdge[];
  episodes: RawEpisode[];
}

// ---------------------------------------------------------------------------------------------------------------------
// What the page draws.

export type GraphNodeType = "person" | "team" | "topic" | "company" | "conversation" | "you";

export interface GraphNode {
  id: string;
  label: string;
  type: GraphNodeType;
  /** Person: their title. Conversation: e.g. "Reply · Dec 19". */
  subtitle: string | null;
  summary: string | null;
  /** Person only: role from the finding, e.g. potential_champion, blocker. */
  role: string | null;
  champion: boolean;
  possibleBlocker: boolean;
  /** Added in the last 24 hours. */
  isNew: boolean;
  createdAt: string;
}

export interface GraphLink {
  id: string;
  source: string;
  target: string;
  relation: string;
  fact: string;
  basis: Basis;
  confidence: number | null;
  /** Where it came from, e.g. "Guessed from titles". Not called source: the graph library uses source for the link's start. */
  origin: string | null;
  verdict: "confirmed" | "rejected" | null;
  createdAt: string;
  validAt: string | null;
  /** True when a newer fact replaced it, or it expired. Replaced links are not drawn; the person panel shows them crossed out. */
  replaced: boolean;
  replacedAt: string | null;
  isNew: boolean;
}

/** A guessed fact waiting for the seller: Confirm makes it known, Wrong removes it. */
export interface InferredFact {
  id: string;
  fact: string;
  relation: string;
  sourceId: string;
  targetId: string;
  /** e.g. "Guessed from titles · Oct 18". */
  note: string;
  at: string;
}

export interface GraphConversation {
  id: string;
  kind: EpisodeKind;
  label: string;
  at: string;
  excerpt: string;
  /** Node ids of the people it mentions. */
  people: string[];
}

/**
 * One thing Aberto learned from, in the order it happened on the timeline (a finding, a brief section, a message, a reply, a
 * chat), with the nodes and links that first appear with it. The graph's Play button builds the picture up step by step.
 */
export interface GraphStep {
  /** The episode's uuid. */
  id: string;
  kind: EpisodeKind | null;
  /** When it happened on the timeline (the episode's reference time), not when the graph took it in. */
  at: string;
  /** e.g. "Found Priya Nair", "Brief: Who they sell to", "Reply from Priya Nair". */
  label: string;
  nodeIds: string[];
  linkIds: string[];
}

export interface GraphResponse {
  /** unavailable: Graphiti is off or unreachable. empty: it is up but knows nothing about this account yet. */
  status: "ok" | "empty" | "unavailable";
  updatedAt: string | null;
  newToday: number;
  nodes: GraphNode[];
  /** Every link, replaced ones included (flagged). The canvas draws only links that are not replaced. */
  links: GraphLink[];
  /** Inferred links not yet confirmed or rejected, newest first. */
  inferred: InferredFact[];
  conversations: GraphConversation[];
  /** Oldest first. Empty when nothing says where the facts came from. */
  steps: GraphStep[];
  /**
   * How many writes to the graph are under way for this mission: queued and not yet tried, or being sent right now. A write that
   * failed and is waiting to try again is not counted; the graph is not changing while it waits. The graph glows while this is
   * above zero.
   */
  pending: number;
}

export type FactVerdict = "confirm" | "wrong";
