import { isBareApproval } from "./approval";
import { shortDate } from "./dates";
import {
  type AccountState,
  CONVERSATION_KINDS,
  type EpisodeKind,
  type GraphConversation,
  type GraphLink,
  type GraphNode,
  type GraphNodeType,
  type GraphResponse,
  type GraphStep,
  type InferredFact,
  type RawEdge,
  type RawEpisode,
  type RawGraph,
  type RawNode,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const TYPE_OF: Record<string, GraphNodeType> = { Person: "person", Team: "team", Topic: "topic", Company: "company" };
/** The order nodes are listed in, so the same graph always shapes the same way. */
const TYPE_RANK: Record<GraphNodeType, number> = { you: 0, company: 1, person: 2, team: 3, topic: 4, conversation: 5 };

export const EMPTY_GRAPH: GraphResponse = { status: "empty", updatedAt: null, newToday: 0, nodes: [], links: [], inferred: [], conversations: [], steps: [], pending: 0 };
export const unavailableGraph = (): GraphResponse => ({ ...EMPTY_GRAPH, status: "unavailable" });

/** The kind an episode carries at the start of its source_description, or null for an episode we do not know. */
export function episodeKind(e: Pick<RawEpisode, "source_description">): EpisodeKind | null {
  const head = e.source_description.split(":")[0]?.trim();
  return ([...CONVERSATION_KINDS, "finding", "brief", "note"] as EpisodeKind[]).includes(head as EpisodeKind) ? (head as EpisodeKind) : null;
}

/** An outcome's own kind and title, from "outcome: meeting: First call with Priya". */
function outcomeOf(e: Pick<RawEpisode, "source_description">): { kind: string; title: string } {
  const m = /^outcome:\s*([a-z]+):\s*(.*)$/is.exec(e.source_description.trim());
  return { kind: m?.[1]?.toLowerCase() ?? "", title: m?.[2]?.trim() ?? "" };
}
const OUTCOME_WORD: Record<string, string> = { meeting: "Meeting", win: "Win", setback: "Setback" };
const OUTCOME_RELATION: Record<string, string> = { meeting: "MET", win: "WIN", setback: "SETBACK" };

const isConversation = (kind: EpisodeKind | null): kind is EpisodeKind => !!kind && CONVERSATION_KINDS.includes(kind);

/** Who wrote a reply, from "reply: Priya Nair via email". */
function replyWriter(e: RawEpisode): string | null {
  return /^reply:\s*(.+?)\s+via\s/i.exec(e.source_description)?.[1] ?? null;
}

/** The words of a conversation without the line that introduces it: our episode bodies are a one-line header, a blank line, then the words. */
function wordsOf(content: string): string {
  const at = content.indexOf("\n\n");
  return (at >= 0 ? content.slice(at + 2) : content).replace(/\s+/g, " ").trim();
}

function excerptOf(content: string): string {
  const words = wordsOf(content);
  return words.length > 220 ? `${words.slice(0, 219).trimEnd()}…` : words;
}

/** How a company is named, for matching the deal's company to the graph's: case, punctuation and "Inc." aside. */
function companyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.(com|ai|io|co)$/, "")
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|gmbh|plc)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "");
}

const JUNK_SOURCE = /^(none|null|n\/a|unknown|known|inferred|stated( in)? fact)$/i;

/**
 * The model's own words for where a fact came from, kept only when they read as a short source ("Priya's reply", "LinkedIn").
 * It sometimes writes the fact again, a placeholder such as "(default: None)", or "Stated fact"; those are dropped.
 */
export function cleanSource(source: string | null): string | null {
  const s = (source ?? "").replace(/\(default:[^)]*\)/gi, "").trim();
  if (!s || JUNK_SOURCE.test(s) || s.length > 40 || s.endsWith(".")) return null;
  return s;
}

/** Where a fact came from, from the conversation or note it was taken from. */
function episodeOrigin(e: RawEpisode): string | null {
  switch (episodeKind(e)) {
    case "reply": {
      const who = replyWriter(e)?.split(/\s+/)[0];
      return who ? `From ${who}'s reply` : "From a reply";
    }
    case "seller_chat":
      return "You said so in chat";
    case "sent_email":
      return "From your email";
    case "sent_linkedin":
      return "From your LinkedIn message";
    case "brief":
      return "From the account brief";
    case "finding":
      return "From Aberto's research";
    case "outcome":
      return "From the deal's history";
    case "note":
      return "From Aberto's notes";
    default:
      return null;
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function byTime<T>(a: T, b: T, at: (x: T) => string, id: (x: T) => string): number {
  return at(a).localeCompare(at(b)) || id(a).localeCompare(id(b));
}

/** What a step is called on the replay, from its episode's source_description (feed.ts writes one per kind). */
export function stepLabel(e: Pick<RawEpisode, "name" | "source_description">): string {
  const rest = e.source_description.slice(e.source_description.indexOf(":") + 1).trim();
  const to = /^to\s+(.+?)\s+via\s/i.exec(rest)?.[1];
  switch (episodeKind(e)) {
    case "finding":
      return rest ? `Found ${rest}` : "Aberto's research";
    case "brief":
      return rest ? `Brief: ${rest}` : "The account brief";
    case "reply": {
      const who = /^(.+?)\s+via\s/i.exec(rest)?.[1];
      return who ? `Reply from ${who}` : "A reply";
    }
    case "sent_email":
      return to ? `Email to ${to}` : "Your email";
    case "sent_linkedin":
      return to ? `LinkedIn message to ${to}` : "Your LinkedIn message";
    case "seller_chat":
      return "You told Aberto";
    case "outcome": {
      const o = outcomeOf(e);
      return o.title ? `${OUTCOME_WORD[o.kind] ?? "Outcome"}: ${o.title}` : e.name;
    }
    case "note":
      return rest || e.name;
    default:
      return e.name;
  }
}

/**
 * The timeline of the graph: one step per episode, in the order things happened (reference time), each holding the nodes and links
 * that first appear with it. A link belongs to the earliest episode it was taken from; a node appears with its earliest link (a
 * conversation with its own episode). A fact added directly has no episode: a finding writes its fact just before its episode, so
 * such a fact joins the next episode written after it. Steps that add nothing are left out.
 */
function buildSteps(raw: RawGraph, nodes: GraphNode[], links: GraphLink[], episodeOf: Map<string, string[]>): GraphStep[] {
  const ms = (iso: string | null | undefined) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : t;
  };
  const order = [...raw.episodes].sort((a, b) => ms(a.valid_at) - ms(b.valid_at) || ms(a.created_at) - ms(b.created_at) || a.uuid.localeCompare(b.uuid));
  if (!order.length) return [];
  const index = new Map(order.map((e, i) => [e.uuid, i]));
  const byWritten = [...order].sort((a, b) => ms(a.created_at) - ms(b.created_at) || a.uuid.localeCompare(b.uuid));
  const nextWritten = (iso: string): number => {
    const t = ms(iso);
    const next = byWritten.find((e) => ms(e.created_at) >= t) ?? byWritten[byWritten.length - 1];
    return index.get(next.uuid)!;
  };

  const linkStep = new Map<string, number>();
  for (const l of links) {
    const from = (episodeOf.get(l.id) ?? []).map((id) => index.get(id)).filter((i): i is number => i !== undefined);
    linkStep.set(l.id, from.length ? Math.min(...from) : nextWritten(l.createdAt));
  }
  const touching = new Map<string, GraphLink[]>();
  for (const l of links) for (const end of [l.source, l.target]) touching.set(end, [...(touching.get(end) ?? []), l]);
  const nodeStep = new Map<string, number>();
  for (const n of nodes) {
    const own = n.type === "conversation" ? index.get(n.id) : undefined;
    if (own !== undefined) {
      nodeStep.set(n.id, own);
      continue;
    }
    const mine = touching.get(n.id) ?? [];
    const live = mine.filter((l) => !l.replaced);
    const from = (live.length ? live : mine).map((l) => linkStep.get(l.id)!);
    nodeStep.set(n.id, from.length ? Math.min(...from) : nextWritten(n.createdAt));
  }

  const steps: GraphStep[] = order.map((e) => ({ id: e.uuid, kind: episodeKind(e), at: e.valid_at, label: stepLabel(e), nodeIds: [], linkIds: [] }));
  for (const n of nodes) steps[nodeStep.get(n.id)!].nodeIds.push(n.id);
  for (const l of links) steps[linkStep.get(l.id)!].linkIds.push(l.id);
  return steps.filter((st) => st.nodeIds.length || st.linkIds.length);
}

/**
 * Turns what Graphiti holds into what the page draws. Pure: the clock is passed in. See the rules in the graph contract:
 * entities become nodes, conversations become nodes joined to the people they mention, one "you" node is linked to what was sent,
 * replies are linked from the person who wrote them, and facts that were replaced are kept (flagged) for the person panel.
 */
/**
 * Whether a person the model extracted is the seller: their full name, or their first name alone (a message signed "Sam").
 * The seller is drawn once, as the "you" node.
 */
export function isSellerName(name: string, sellerName: string | undefined): boolean {
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
  const seller = norm(sellerName ?? "");
  if (!seller) return false;
  const n = norm(name);
  const first = seller.split(" ")[0];
  return n === seller || (first.length >= 2 && n === first);
}

export function shapeGraph(raw: RawGraph, now: Date = new Date(), opts: { sellerName?: string; account?: AccountState | null } = {}): GraphResponse {
  const nowMs = now.getTime();
  const isNew = (iso: string | null) => {
    const t = iso ? Date.parse(iso) : NaN;
    return !Number.isNaN(t) && t <= nowMs + 60_000 && nowMs - t < DAY_MS;
  };
  const replacedAt = (e: RawEdge) => e.invalid_at ?? e.expired_at ?? null;

  const entityIds = new Set(raw.nodes.map((n) => n.uuid));
  const live = (e: RawEdge) => !replacedAt(e);
  const sourcesOf = (relation: string) => new Set(raw.edges.filter((e) => live(e) && e.name === relation && entityIds.has(e.source_uuid) && entityIds.has(e.target_uuid)).map((e) => e.source_uuid));
  const championIds = sourcesOf("CHAMPIONS");
  const blockerIds = sourcesOf("CAN_BLOCK");
  // The seller, when the model wrote them down as a person (from a signature), is folded into "you": their facts hang off it.
  const sellerIds = new Set(raw.nodes.filter((n) => TYPE_OF[n.type] === "person" && isSellerName(n.name, opts.sellerName)).map((n) => n.uuid));
  const asYou = (id: string) => (sellerIds.has(id) ? "you" : id);

  const nodes: GraphNode[] = raw.nodes.filter((n) => !sellerIds.has(n.uuid)).map((n: RawNode) => {
    const type = TYPE_OF[n.type] ?? "topic";
    const role = type === "person" ? str(n.attributes?.role) : null;
    const roleText = role?.toLowerCase() ?? "";
    return {
      id: n.uuid,
      label: n.name,
      type,
      subtitle: type === "person" ? str(n.attributes?.title) : null,
      summary: n.summary || null,
      role,
      champion: type === "person" && (roleText.includes("champion") || championIds.has(n.uuid)),
      possibleBlocker: type === "person" && (roleText.includes("blocker") || blockerIds.has(n.uuid)),
      isNew: isNew(n.created_at),
      createdAt: n.created_at,
    };
  });

  const episodesById = new Map(raw.episodes.map((ep) => [ep.uuid, ep]));
  // The model's own source words when they are usable, else the episode it came from. A fact added directly came from a finding.
  const originOf = (e: RawEdge): string | null => {
    if (e.verdict === "confirmed") return "You confirmed it";
    const said = cleanSource(e.source);
    if (said) return said;
    for (const id of e.episodes) {
      const ep = episodesById.get(id);
      const from = ep ? episodeOrigin(ep) : null;
      if (from) return from;
    }
    return e.episodes.length ? null : "From Aberto's research";
  };

  const links: GraphLink[] = [];
  const factLinks: GraphLink[] = [];
  // The episodes each link was taken from, for the timeline.
  const episodeOf = new Map<string, string[]>();
  for (const e of raw.edges) {
    if (!entityIds.has(e.source_uuid) || !entityIds.has(e.target_uuid)) continue;
    const source = asYou(e.source_uuid);
    const target = asYou(e.target_uuid);
    if (source === target) continue;
    const gone = replacedAt(e);
    const link: GraphLink = {
      id: e.uuid,
      source,
      target,
      relation: e.name,
      fact: e.fact,
      basis: e.basis,
      confidence: e.confidence,
      origin: originOf(e),
      verdict: e.verdict,
      createdAt: e.created_at,
      validAt: e.valid_at,
      replaced: !!gone,
      replacedAt: gone,
      isNew: isNew(e.created_at),
    };
    factLinks.push(link);
    episodeOf.set(link.id, e.episodes);
  }
  links.push(...factLinks);

  // Conversations: drawn as nodes, joined to the entities they mention. Aberto's own notes (findings, briefs) are not drawn.
  const conversations: GraphConversation[] = [];
  const nodeByName = new Map<string, GraphNode>();
  for (const n of nodes) if (n.type === "person") nodeByName.set(n.label.toLowerCase(), n);
  const sent: GraphNode[] = [];
  // A chat that only approved a suggestion ("Yes, go with your suggestion.") says nothing about the account, so it is not drawn.
  const episodes = raw.episodes
    .map((e) => ({ e, kind: episodeKind(e) }))
    .filter((x): x is { e: RawEpisode; kind: EpisodeKind } => isConversation(x.kind))
    .filter((x) => !(x.kind === "seller_chat" && isBareApproval(wordsOf(x.e.content)) && !x.e.mentions.some((id) => entityIds.has(id))));
  for (const { e, kind } of episodes) {
    const convoNode: GraphNode = { id: e.uuid, label: e.name, type: "conversation", subtitle: e.name, summary: excerptOf(e.content) || null, role: null, champion: false, possibleBlocker: false, isNew: isNew(e.valid_at), createdAt: e.valid_at };
    nodes.push(convoNode);
    const writerName = kind === "reply" ? replyWriter(e) : null;
    const writer = writerName ? nodeByName.get(writerName.toLowerCase()) : undefined;
    const people = new Set<string>();
    for (const id of e.mentions) {
      if (!entityIds.has(id) || id === writer?.id || sellerIds.has(id)) continue;
      const target = nodes.find((n) => n.id === id)!;
      if (target.type === "person") people.add(id);
      episodeOf.set(`mention:${e.uuid}:${id}`, [e.uuid]);
      links.push({ id: `mention:${e.uuid}:${id}`, source: e.uuid, target: id, relation: "MENTIONS", fact: `${e.name} mentions ${target.label}`, basis: "known", confidence: null, origin: null, verdict: null, createdAt: e.created_at, validAt: e.valid_at, replaced: false, replacedAt: null, isNew: isNew(e.valid_at) });
    }
    if (writer) {
      people.add(writer.id);
      episodeOf.set(`wrote:${writer.id}:${e.uuid}`, [e.uuid]);
      links.push({ id: `wrote:${writer.id}:${e.uuid}`, source: writer.id, target: e.uuid, relation: "WROTE", fact: `${writer.label} wrote ${e.name}`, basis: "known", confidence: null, origin: null, verdict: null, createdAt: e.created_at, validAt: e.valid_at, replaced: false, replacedAt: null, isNew: isNew(e.valid_at) });
    }
    if (kind === "sent_email" || kind === "sent_linkedin" || kind === "seller_chat" || kind === "outcome") sent.push(convoNode);
    conversations.push({ id: e.uuid, kind, label: e.name, at: e.valid_at, excerpt: excerptOf(e.content), people: [...people].sort() });
  }

  // The deal itself joins "you" to the account's company: selling to it while the deal is open, won or lost once it closes. It comes
  // from the deal's own state, so it is there however little the model wrote down. The company is the one named like the deal's,
  // or failing that the one most people were found working at.
  let accountLink: GraphLink | null = null;
  const account = opts.account;
  if (account) {
    const companies = nodes.filter((n) => n.type === "company");
    const key = companyKey(account.company);
    const worksAt = (id: string) => factLinks.filter((l) => !l.replaced && l.relation === "WORKS_AT" && l.target === id && l.source !== "you").length;
    // The seller's own company (where "you" works) is never the account.
    const own = new Set(factLinks.filter((l) => l.source === "you" && l.relation === "WORKS_AT").map((l) => l.target));
    const named = companies.filter((n) => key && companyKey(n.label) === key);
    const pool = named.length ? named : companies.filter((n) => !own.has(n.id) && worksAt(n.id) > 0);
    const company = [...pool].sort((a, b) => worksAt(b.id) - worksAt(a.id) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
    if (company) {
      const relation = account.status === "won" ? "WON" : account.status === "lost" ? "LOST" : "SELLING_TO";
      const fact = account.status === "won" ? `You won ${company.label} as a customer` : account.status === "lost" ? `You lost the deal with ${company.label}` : `You are selling to ${company.label}`;
      accountLink = { id: `account:${company.id}`, source: "you", target: company.id, relation, fact, basis: "known", confidence: null, origin: "From the deal itself", verdict: null, createdAt: account.since, validAt: account.since, replaced: false, replacedAt: null, isNew: isNew(account.since) };
      // On the replay it comes in with the deal closing (its note, else what happened next), or at the start while the deal is open.
      const t = (iso: string) => Date.parse(iso) || 0;
      const byTimeline = [...raw.episodes].sort((a, b) => t(a.valid_at) - t(b.valid_at) || a.uuid.localeCompare(b.uuid));
      const closing = account.status === "open" ? undefined : [...byTimeline].reverse().find((e) => /^note:\s*deal (won|lost)\b/i.test(e.source_description));
      const at = account.status === "open" ? byTimeline[0] : (closing ?? byTimeline.find((e) => t(e.valid_at) >= t(account.since)) ?? byTimeline[byTimeline.length - 1]);
      episodeOf.set(accountLink.id, at ? [at.uuid] : []);
    }
  }

  // The seller is one node, linked to the account, to everything that went out in their name, to what they told Aberto (so a chat
  // that names nobody is still joined to the graph) and to what happened on the deal.
  const sellerFacts = factLinks.filter((l) => l.source === "you" || l.target === "you");
  if (sent.length || sellerFacts.length || accountLink) {
    const firstSeen = [...sent.map((s) => s.createdAt), ...raw.nodes.filter((n) => sellerIds.has(n.uuid)).map((n) => n.created_at), ...(accountLink ? [accountLink.createdAt] : [])].sort()[0];
    nodes.push({ id: "you", label: "You", type: "you", subtitle: null, summary: null, role: null, champion: false, possibleBlocker: false, isNew: false, createdAt: firstSeen });
    if (accountLink) links.push(accountLink);
    for (const s of sent) {
      const ep = episodes.find((x) => x.e.uuid === s.id)!;
      const outcome = ep.kind === "outcome" ? outcomeOf(ep.e) : null;
      const relation = outcome ? (OUTCOME_RELATION[outcome.kind] ?? "OUTCOME") : ep.kind === "seller_chat" ? "SAID" : "SENT";
      const fact = outcome ? `${OUTCOME_WORD[outcome.kind] ?? "Outcome"}: ${outcome.title || s.label}` : ep.kind === "seller_chat" ? `You said it in ${s.label}` : `You sent ${s.label}`;
      episodeOf.set(`sent:${s.id}`, [s.id]);
      links.push({ id: `sent:${s.id}`, source: "you", target: s.id, relation, fact, basis: "known", confidence: null, origin: null, verdict: null, createdAt: s.createdAt, validAt: s.createdAt, replaced: false, replacedAt: null, isNew: s.isNew });
    }
  }

  nodes.sort((a, b) => TYPE_RANK[a.type] - TYPE_RANK[b.type] || (a.type === "conversation" ? a.createdAt.localeCompare(b.createdAt) : 0) || a.label.toLowerCase().localeCompare(b.label.toLowerCase()) || a.id.localeCompare(b.id));
  links.sort((a, b) => byTime(a, b, (x) => x.createdAt, (x) => x.id));
  conversations.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));

  const inferred: InferredFact[] = factLinks
    .filter((l) => !l.replaced && l.basis === "inferred" && !l.verdict)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .map((l) => ({ id: l.id, fact: l.fact, relation: l.relation, sourceId: l.source, targetId: l.target, note: [l.origin ?? "Aberto's guess", shortDate(l.createdAt)].filter(Boolean).join(" · "), at: l.createdAt }));

  const stamps = [
    ...raw.nodes.map((n) => n.created_at),
    ...raw.edges.flatMap((e) => [e.created_at, e.invalid_at, e.expired_at]),
    ...raw.episodes.map((e) => e.created_at),
  ].filter((t): t is string => !!t && !Number.isNaN(Date.parse(t)));
  const updatedAt = stamps.reduce<string | null>((best, t) => (best === null || Date.parse(t) > Date.parse(best) ? t : best), null);

  return {
    status: nodes.length ? "ok" : "empty",
    updatedAt,
    newToday: factLinks.filter((l) => l.isNew && !l.replaced).length,
    nodes,
    links,
    inferred,
    conversations,
    steps: buildSteps(raw, nodes, links, episodeOf),
    // The service that loads the graph knows what is still being written; shaping does not.
    pending: 0,
  };
}
