import type { GraphConversation, GraphLink, GraphNode, GraphNodeType, GraphResponse, GraphStep, InferredFact } from "@/graph/types";
import { fmtDay } from "@/lib/dates";
import { humanize, initials } from "@/lib/roles";

/** Colours for the dark canvas, taken from the mockups and the purple theme. */
export const GRAPH_COLORS = {
  canvas: "#12111b",
  known: "#8e8ca8",
  inferred: "#8681f7",
  brand: "#5752ca",
  light: "#8681f7",
  lavender: "#b6afff",
  ink: "#f2f1f8",
  dark: "#12111b",
  inferredFill: "#2b2945",
  teamFill: "#3b3794",
  blocker: "#f2877c",
  label: "#e4e2f0",
  // One colour per kind of node, checked as a set against the dark canvas, colour-blind views included (dataviz validator, all
  // pairs). Topics are background, so they get a dark neutral rather than a hue; conversations are an outline, not a fill.
  person: "#9887ef",
  team: "#00a888",
  topic: "#57556e",
  topicEdge: "#8b89a3",
  company: "#f2f1f8",
  you: "#e76624",
  conversation: "#c9c7d9",
} as const;

export interface NodeStyle {
  fill: string;
  stroke: string;
  strokeWidth: number;
  /** Dash pattern for the outline, or null for a solid one. */
  dash: number[] | null;
  /** Colour for text inside the circle. */
  text: string;
  /** A soft outer ring and its colour: violet for a champion, orange around you. */
  halo: string | null;
}

/** A person only guessed at has no known link at all: every live link that touches them is inferred. */
export function isInferredNode(node: GraphNode, links: GraphLink[]): boolean {
  if (node.type !== "person") return false;
  const mine = links.filter((l) => !l.replaced && (l.source === node.id || l.target === node.id));
  return mine.length > 0 && mine.every((l) => l.basis !== "known");
}

/**
 * How each kind of node is drawn. The fill says what it is (see NODE_KINDS for the legend); rings add what Aberto thinks of a
 * person: a white ring and violet glow for a champion, a dashed coral ring for a possible blocker, a dark fill with a dashed
 * ring for someone only guessed at. Text inside is dark on the light fills and light on the dark ones.
 */
export function nodeStyle(node: GraphNode, inferred = false): NodeStyle {
  const C = GRAPH_COLORS;
  const flat = (fill: string, text: string = C.dark): NodeStyle => ({ fill, stroke: fill, strokeWidth: 0, dash: null, text, halo: null });
  switch (node.type) {
    case "company":
      return flat(C.company);
    case "you":
      return { ...flat(C.you), stroke: C.ink, strokeWidth: 2, halo: C.you };
    case "topic":
      return { ...flat(C.topic, C.ink), stroke: C.topicEdge, strokeWidth: 1 };
    case "team":
      return flat(C.team);
    case "conversation":
      return { fill: C.dark, stroke: C.conversation, strokeWidth: 1.5, dash: [3, 3], text: C.conversation, halo: null };
    case "person": {
      const person = flat(C.person);
      if (node.possibleBlocker) return { ...person, stroke: C.blocker, strokeWidth: 3, dash: [5, 4] };
      if (node.champion) return { ...person, stroke: C.ink, strokeWidth: 3, halo: C.inferred };
      if (inferred) return { ...person, fill: C.inferredFill, stroke: C.person, strokeWidth: 2, dash: [5, 4], text: C.ink };
      return person;
    }
  }
}

/** The selected node and every node joined to it by a link, or null when nothing is selected. The rest is drawn faint. */
export function neighbourhood(selectedId: string | null, links: Pick<GraphLink, "source" | "target">[]): Set<string> | null {
  if (!selectedId) return null;
  const ids = new Set([selectedId]);
  for (const l of links) {
    if (l.source === selectedId) ids.add(l.target);
    if (l.target === selectedId) ids.add(l.source);
  }
  return ids;
}

/** A hex colour at the given opacity, for links drawn faint while another node is selected. */
export function withAlpha(hex: string, alpha: number): string {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

/** One step of the replay as the canvas shows it: only what is on screen after the filters. */
export interface ReplayFrame {
  step: GraphStep;
  nodeIds: string[];
  linkIds: string[];
}

/**
 * The replay's frames for what is on screen: the graph's steps, each keeping only the nodes and links drawn, and a link held back
 * until both its ends are out. A step that adds nothing on screen is skipped; anything on screen no step names comes with the first.
 */
export function replayFrames(steps: GraphStep[], nodes: Pick<GraphNode, "id">[], links: Pick<GraphLink, "id" | "source" | "target">[]): ReplayFrame[] {
  if (!steps.length) return [];
  const nodeAt = new Map<string, number>();
  const linkAt = new Map<string, number>();
  steps.forEach((st, i) => {
    for (const id of st.nodeIds) if (!nodeAt.has(id)) nodeAt.set(id, i);
    for (const id of st.linkIds) if (!linkAt.has(id)) linkAt.set(id, i);
  });
  const frames = steps.map((step) => ({ step, nodeIds: [] as string[], linkIds: [] as string[] }));
  const placed = new Map<string, number>();
  for (const n of nodes) {
    const i = nodeAt.get(n.id) ?? 0;
    placed.set(n.id, i);
    frames[i].nodeIds.push(n.id);
  }
  for (const l of links) {
    const i = Math.max(linkAt.get(l.id) ?? 0, placed.get(l.source) ?? 0, placed.get(l.target) ?? 0);
    frames[i].linkIds.push(l.id);
  }
  return frames.filter((f) => f.nodeIds.length || f.linkIds.length);
}

/** Everything on screen up to and including frame `at`, and the nodes that frame brought (they are named and ringed as they arrive). */
export function revealUpTo(frames: ReplayFrame[], at: number): { nodes: Set<string>; links: Set<string>; fresh: Set<string> } {
  const nodes = new Set<string>();
  const links = new Set<string>();
  const last = Math.min(at, frames.length - 1);
  for (let i = 0; i <= last; i++) {
    for (const id of frames[i].nodeIds) nodes.add(id);
    for (const id of frames[i].linkIds) links.add(id);
  }
  return { nodes, links, fresh: new Set(last >= 0 ? frames[last].nodeIds : []) };
}

/** How long each step of the replay stays up: the whole replay takes about 14 seconds, each step between 0.7 and 1.5. */
export const replayStepMs = (count: number) => Math.round(Math.min(1500, Math.max(700, 14_000 / Math.max(1, count))));

/** When a step happened, for the replay's caption: "Dec 19, 9:02 AM". */
export function replayWhen(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The kinds of node in the order the legend lists them, with the filter chip each belongs to. */
export const NODE_KINDS: { type: GraphNodeType; label: string }[] = [
  { type: "you", label: "You" },
  { type: "person", label: "Person" },
  { type: "company", label: "Company" },
  { type: "team", label: "Team" },
  { type: "topic", label: "Topic" },
  { type: "conversation", label: "Conversation" },
];

const RADIUS: Record<GraphNodeType, number> = { person: 13, team: 12, topic: 10, company: 15, conversation: 9, you: 12 };

/** Radius in graph units. The expanded view draws bigger nodes so full names fit inside them; champions and the company stand out. */
export function nodeRadius(node: GraphNode, compact: boolean): number {
  const base = RADIUS[node.type] * (compact ? 1 : 1.7);
  return node.champion || node.possibleBlocker ? base * 1.12 : base;
}

/**
 * "CHAMPION", "POSSIBLE BLOCKER" or "NEW" over a node in the expanded view; the most important one wins. NEW is left off when
 * most of the graph is new (a first day, or a backfill), since a label on everything picks nothing out.
 */
export function nodeCaption(node: GraphNode, showNew = true): string | null {
  if (node.possibleBlocker) return "POSSIBLE BLOCKER";
  if (node.champion) return "CHAMPION";
  if (node.isNew && showNew) return "NEW";
  return null;
}

/** Whether NEW captions pick anything out: only while new nodes are fewer than half. */
export const newIsNews = (nodes: Pick<GraphNode, "isNew">[]) => nodes.filter((n) => n.isNew).length * 2 < nodes.length;

/** Every node the small card draws is named: it only draws the people, the account, you and the conversations (see cardGraph). */
export const namedInCard = (node: Pick<GraphNode, "type">) => node.type !== "topic" && node.type !== "team";

/** A label cut to fit under a node in the small card, or beside one in the big view, with an ellipsis when it was cut. */
export function clip(label: string, max: number): string {
  const t = label.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

export function linkStyle(link: Pick<GraphLink, "basis">): { color: string; dash: number[] | null; width: number } {
  const known = link.basis === "known";
  return known ? { color: GRAPH_COLORS.known, dash: null, width: 1.2 } : { color: GRAPH_COLORS.inferred, dash: [6, 5], width: 1.2 };
}

/** The relation as it reads along a link: "REPORTS_TO" stays upper case, as in the mockup. */
export const relationLabel = (relation: string) => relation.trim().toUpperCase();

/** Splits a name over at most two lines so it fits in a circle: "Email · Dec 18" at the dot, else near the middle. */
export function splitLabel(label: string): string[] {
  const text = label.trim();
  if (text.includes(" · ")) {
    const [first, ...rest] = text.split(" · ");
    return [first, rest.join(" · ")];
  }
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return words.length ? words : [""];
  if (words.length === 2) return words;
  let best = 1;
  let gap = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ").length;
    const b = words.slice(i).join(" ").length;
    if (Math.abs(a - b) < gap) { gap = Math.abs(a - b); best = i; }
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** What goes inside a small node in the compact card: initials for people, the team and you; nothing for the rest. */
export function compactMark(node: GraphNode): string {
  // Only people get initials: a team's would read as another person's in a small circle.
  if (node.type === "person") return initials(node.label);
  if (node.type === "you") return "Y";
  return "";
}

const ROLE_WORDS: Record<string, string> = {
  champion: "Champion",
  potential_champion: "Champion",
  blocker: "Possible blocker",
  potential_blocker: "Possible blocker",
  economic_buyer: "Economic buyer",
  technical_evaluator: "Technical evaluator",
  end_user: "End user",
};

/** "potential_champion" reads as "Champion"; anything unknown is spelled out from its words. */
export function roleWord(role: string | null): string | null {
  if (!role) return null;
  return ROLE_WORDS[role] ?? humanize(role);
}

/** "Staff Engineer · Champion" under a person's name. */
export function personSubtitle(node: GraphNode): string {
  const parts = [node.subtitle, node.champion ? "Champion" : node.possibleBlocker ? "Possible blocker" : roleWord(node.role)].filter((p): p is string => !!p);
  return parts.filter((p, i) => parts.indexOf(p) === i).join(" · ");
}

// ---------------------------------------------------------------------------------------------------------------------
// Filters in the expanded view.

export interface GraphFilters {
  people: boolean;
  teams: boolean;
  topics: boolean;
  conversations: boolean;
  known: boolean;
  inferred: boolean;
}

export const ALL_FILTERS: GraphFilters = { people: true, teams: true, topics: true, conversations: true, known: true, inferred: true };

export const FILTER_CHIPS: { key: keyof GraphFilters; label: string; type?: GraphNodeType }[] = [
  { key: "people", label: "People", type: "person" },
  { key: "teams", label: "Teams", type: "team" },
  { key: "topics", label: "Topics", type: "topic" },
  { key: "conversations", label: "Conversations", type: "conversation" },
  { key: "known", label: "Known" },
  { key: "inferred", label: "Inferred" },
];

const TYPE_FILTER: Partial<Record<GraphNodeType, keyof GraphFilters>> = { person: "people", team: "teams", topic: "topics", conversation: "conversations" };

/**
 * What the canvas draws: links that are not replaced, nodes and links of the kinds switched on, and no link left pointing at a
 * hidden node. The company and "you" always stay, so the graph keeps its anchor. An inferred link that is not known counts as
 * inferred, so "unknown" facts go with the guesses.
 */
export function filterGraph(nodes: GraphNode[], links: GraphLink[], f: GraphFilters): { nodes: GraphNode[]; links: GraphLink[] } {
  const shownNodes = nodes.filter((n) => {
    const key = TYPE_FILTER[n.type];
    return key ? f[key] : true;
  });
  const ids = new Set(shownNodes.map((n) => n.id));
  const shownLinks = links.filter((l) => !l.replaced && ids.has(l.source) && ids.has(l.target) && (l.basis === "known" ? f.known : f.inferred));
  return { nodes: shownNodes, links: shownLinks };
}

/**
 * What the small card in Play draws: the people, the account's own company, you, and the conversations, joined as they are in
 * the graph. Topics, teams and other companies (investors, partners) stay for the expanded view, so a busy account still reads
 * at a glance. The account is the company named like the mission, else the company with the most links.
 */
export function cardGraph(nodes: GraphNode[], links: GraphLink[], company: string): { nodes: GraphNode[]; links: GraphLink[] } {
  const companies = nodes.filter((n) => n.type === "company");
  const linksOf = (id: string) => links.filter((l) => l.source === id || l.target === id).length;
  const wanted = company.trim().toLowerCase();
  // The company "you" is joined to by the deal is the account; else the one named like it, else the most linked.
  const joined = links.find((l) => l.source === "you" && l.id.startsWith("account:"))?.target;
  const account = companies.find((n) => n.id === joined) ?? companies.find((n) => n.label.trim().toLowerCase() === wanted) ?? [...companies].sort((a, b) => linksOf(b.id) - linksOf(a.id))[0];
  const keep = nodes.filter((n) => n.type === "person" || n.type === "you" || n.type === "conversation" || n.id === account?.id);
  const ids = new Set(keep.map((n) => n.id));
  return { nodes: keep, links: links.filter((l) => ids.has(l.source) && ids.has(l.target)) };
}

// The links from "you" to what it sent, said or had happen on the deal (a meeting, a win, a setback) are drawn, not listed as facts.
const DRAWN_ONLY = new Set(["MENTIONS", "WROTE", "SENT", "SAID", "MET", "WIN", "SETBACK", "OUTCOME"]);

/** "14 nodes · 20 links", with singular forms. */
export function countsLine(nodes: number, links: number): string {
  return `${nodes} ${nodes === 1 ? "node" : "nodes"} · ${links} ${links === 1 ? "link" : "links"}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Text.

/** "Updated 2 min ago · 2 new facts today". Empty when the graph has never been updated. */
export function updatedLine(updatedAt: string | null, newToday: number, now: number = Date.now()): string {
  if (!updatedAt) return "";
  const then = new Date(updatedAt).getTime();
  if (Number.isNaN(then)) return "";
  const mins = Math.max(0, Math.floor((now - then) / 60000));
  const when = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 24 * 60 ? `${Math.floor(mins / 60)} h ago` : fmtDay(updatedAt);
  const fresh = newToday > 0 ? ` · ${newToday} new ${newToday === 1 ? "fact" : "facts"} today` : "";
  return `Updated ${when}${fresh}`;
}

export interface FactRow {
  id: string;
  fact: string;
  /** "From her reply · Dec 19", with " · replaced Dec 19" once a newer fact took its place. */
  meta: string;
  isNew: boolean;
  replaced: boolean;
}

export interface NodePanelData {
  /** Known facts newest first. Replaced ones stay, flagged, and so do guesses that a known fact replaced. Guesses the seller marked Wrong are left out, since they asked for them gone. */
  known: FactRow[];
  /** Guesses still waiting for the seller. */
  inferred: InferredFact[];
  conversations: GraphConversation[];
}

const stamp = (l: GraphLink) => new Date(l.validAt ?? l.createdAt).getTime() || 0;

function factRow(l: GraphLink): FactRow {
  const parts = [l.origin, fmtDay(l.validAt ?? l.createdAt)].filter((p): p is string => !!p);
  if (l.replaced) parts.push(`replaced ${fmtDay(l.replacedAt ?? l.createdAt)}`);
  return { id: l.id, fact: l.fact, meta: parts.join(" · "), isNew: l.isNew && !l.replaced, replaced: l.replaced };
}

/**
 * What the side panel shows for a clicked node: its known facts (replaced ones kept and flagged), its inferred facts, and the
 * conversations that mention it. A conversation node shows itself.
 */
export function nodePanelData(nodeId: string, graph: Pick<GraphResponse, "links" | "inferred" | "conversations" | "nodes">): NodePanelData {
  const inferredIds = new Set(graph.inferred.map((i) => i.id));
  // Links the graph draws between conversations and people (mentions, who wrote or sent it) are listed as conversations, not as facts.
  const touching = graph.links.filter((l) => (l.source === nodeId || l.target === nodeId) && !DRAWN_ONLY.has(l.relation));
  const known = touching
    .filter((l) => l.verdict !== "rejected")
    .filter((l) => l.replaced || !inferredIds.has(l.id))
    .filter((l) => l.replaced || l.basis === "known")
    .sort((a, b) => stamp(b) - stamp(a))
    .map(factRow);
  const inferred = graph.inferred.filter((i) => i.sourceId === nodeId || i.targetId === nodeId);
  const node = graph.nodes.find((n) => n.id === nodeId);
  const conversations = node?.type === "conversation" ? graph.conversations.filter((c) => c.id === nodeId) : graph.conversations.filter((c) => c.people.includes(nodeId));
  return { known, inferred, conversations: [...conversations].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()) };
}

/** "Dec 19 · Priya replied": the date and what kind of conversation it was. */
export function conversationHeading(c: GraphConversation): string {
  return `${fmtDay(c.at)} · ${c.label}`;
}

/** A plain-text list of the facts, for people who cannot see the canvas. */
export function factsText(nodes: GraphNode[], links: GraphLink[]): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n.label]));
  return links
    .filter((l) => !l.replaced)
    .map((l) => `${l.fact || `${byId.get(l.source) ?? "?"} ${relationLabel(l.relation)} ${byId.get(l.target) ?? "?"}`}${l.basis === "known" ? "" : " (inferred)"}`);
}
