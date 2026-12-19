import { describe, expect, it } from "vitest";
import { cleanSource, isSellerName, shapeGraph, stepLabel } from "@/graph/shape";
import type { RawEdge, RawEpisode, RawGraph, RawNode } from "@/graph/types";

const NOW = new Date("2026-12-19T12:00:00.000Z");
const OLD = "2026-10-18T09:00:00.000Z";
const RECENT = "2026-12-19T08:00:00.000Z";

const node = (uuid: string, name: string, type: RawNode["type"], over: Partial<RawNode> = {}): RawNode => ({ uuid, name, type, summary: null, attributes: {}, created_at: OLD, ...over });
const edge = (uuid: string, source: string, target: string, name: string, over: Partial<RawEdge> = {}): RawEdge => ({
  uuid, source_uuid: source, target_uuid: target, name, fact: `${source} ${name} ${target}`, basis: "known", confidence: 0.9, source: null, verdict: null,
  valid_at: null, invalid_at: null, expired_at: null, created_at: OLD, episodes: [], ...over,
});
const episode = (uuid: string, name: string, source_description: string, over: Partial<RawEpisode> = {}): RawEpisode => ({ uuid, name, content: "Header line.\n\nThe actual words.", source_description, valid_at: OLD, created_at: OLD, mentions: [], ...over });

const raw = (over: Partial<RawGraph> = {}): RawGraph => ({ nodes: [], edges: [], episodes: [], ...over });

describe("shapeGraph", () => {
  it("says empty when Graphiti knows nothing, and unavailable is the route's business", () => {
    const g = shapeGraph(raw(), NOW);
    expect(g).toEqual({ status: "empty", updatedAt: null, newToday: 0, nodes: [], links: [], inferred: [], conversations: [], steps: [], pending: 0 });
  });

  it("maps entity types to node types, and an untyped entity to a topic", () => {
    const g = shapeGraph(raw({ nodes: [node("p", "Priya Nair", "Person"), node("t", "Platform", "Team"), node("x", "Migrations", "Topic"), node("c", "Acme", "Company"), node("e", "Mystery", "Entity")] }), NOW);
    expect(g.status).toBe("ok");
    expect(Object.fromEntries(g.nodes.map((n) => [n.label, n.type]))).toEqual({ "Priya Nair": "person", Platform: "team", Migrations: "topic", Acme: "company", Mystery: "topic" });
  });

  it("gives a person their title and role, and marks champion and blocker from the role text", () => {
    const g = shapeGraph(raw({ nodes: [node("p", "Priya", "Person", { attributes: { title: "VP Platform", role: "potential_champion" } }), node("d", "Dana", "Person", { attributes: { role: "Likely blocker" } })] }), NOW);
    const priya = g.nodes.find((n) => n.id === "p")!;
    expect(priya).toMatchObject({ subtitle: "VP Platform", role: "potential_champion", champion: true, possibleBlocker: false });
    expect(g.nodes.find((n) => n.id === "d")).toMatchObject({ champion: false, possibleBlocker: true });
  });

  it("marks champion and blocker from live edges, but not from retired ones", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("a", "Ann", "Person"), node("b", "Ben", "Person"), node("c", "Cy", "Person"), node("co", "Acme", "Company")],
        edges: [edge("e1", "a", "co", "CHAMPIONS"), edge("e2", "b", "co", "CAN_BLOCK"), edge("e3", "c", "co", "CHAMPIONS", { invalid_at: "2026-11-01T00:00:00.000Z" })],
      }),
      NOW,
    );
    expect(g.nodes.find((n) => n.id === "a")!.champion).toBe(true);
    expect(g.nodes.find((n) => n.id === "b")!.possibleBlocker).toBe(true);
    expect(g.nodes.find((n) => n.id === "c")!.champion).toBe(false);
  });

  it("flags what was added in the last 24 hours, relative to the clock it is given", () => {
    const g = shapeGraph(raw({ nodes: [node("p", "New", "Person", { created_at: RECENT }), node("q", "Old", "Person")], edges: [edge("e", "p", "q", "INTRODUCED", { created_at: RECENT })] }), NOW);
    expect(g.nodes.find((n) => n.id === "p")!.isNew).toBe(true);
    expect(g.nodes.find((n) => n.id === "q")!.isNew).toBe(false);
    expect(g.links[0].isNew).toBe(true);
    expect(g.newToday).toBe(1);
    expect(shapeGraph(raw({ nodes: [node("p", "New", "Person", { created_at: RECENT })] }), new Date("2026-12-21T12:00:00.000Z")).nodes[0].isNew).toBe(false);
  });

  it("keeps replaced facts, flagged with when, and does not count them as new or inferred", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("a", "Ann", "Person"), node("b", "Ben", "Person")],
        edges: [
          edge("old", "a", "b", "REPORTS_TO", { created_at: RECENT, basis: "inferred", invalid_at: "2026-12-19T10:00:00.000Z" }),
          edge("gone", "b", "a", "REPORTS_TO", { expired_at: "2026-12-01T00:00:00.000Z", verdict: "rejected", basis: "inferred" }),
        ],
      }),
      NOW,
    );
    expect(g.links.find((l) => l.id === "old")).toMatchObject({ replaced: true, replacedAt: "2026-12-19T10:00:00.000Z" });
    expect(g.links.find((l) => l.id === "gone")).toMatchObject({ replaced: true, replacedAt: "2026-12-01T00:00:00.000Z", verdict: "rejected" });
    expect(g.newToday).toBe(0);
    expect(g.inferred).toEqual([]);
  });

  it("lists live inferred facts without a verdict, newest first, with a note of source and date", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("a", "Ann", "Person"), node("b", "Ben", "Person"), node("c", "Cy", "Person")],
        edges: [
          edge("i1", "a", "b", "REPORTS_TO", { basis: "inferred", source: "Guessed from titles", created_at: "2026-10-18T09:00:00.000Z" }),
          edge("i2", "b", "c", "LEADS", { basis: "inferred", source: null, created_at: "2026-12-01T09:00:00.000Z" }),
          edge("k", "a", "c", "MEMBER_OF", { basis: "known" }),
          edge("v", "c", "a", "LEADS", { basis: "inferred", verdict: "confirmed" }),
        ],
      }),
      NOW,
    );
    expect(g.inferred.map((i) => i.id)).toEqual(["i2", "i1"]);
    expect(g.inferred[1]).toMatchObject({ note: "Guessed from titles · Oct 18", sourceId: "a", targetId: "b", relation: "REPORTS_TO", at: "2026-10-18T09:00:00.000Z" });
    expect(g.inferred[0].note).toBe("From Aberto's research · Dec 1");
  });

  it("draws conversations as nodes linked to the entities they mention, and leaves findings and briefs out", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("p", "Priya Nair", "Person"), node("t", "Platform", "Team")],
        episodes: [
          episode("r", "Reply · Dec 19", "reply: Priya Nair via email", { valid_at: RECENT, mentions: ["p", "t"] }),
          episode("f", "Finding · Priya Nair", "finding: Priya Nair", { mentions: ["p"] }),
          episode("b", "Brief · What they do", "brief: What they do"),
        ],
      }),
      NOW,
    );
    expect(g.nodes.filter((n) => n.type === "conversation").map((n) => n.id)).toEqual(["r"]);
    expect(g.nodes.find((n) => n.id === "r")).toMatchObject({ label: "Reply · Dec 19", subtitle: "Reply · Dec 19", isNew: true });
    const mentions = g.links.filter((l) => l.relation === "MENTIONS");
    expect(mentions.map((l) => [l.source, l.target, l.basis])).toEqual([["r", "t", "known"]]);
    expect(g.conversations).toEqual([{ id: "r", kind: "reply", label: "Reply · Dec 19", at: RECENT, excerpt: "The actual words.", people: ["p"] }]);
  });

  it("links a reply WROTE from the person who wrote it, and only when that person is a node", () => {
    const g = shapeGraph(
      raw({ nodes: [node("p", "Priya Nair", "Person")], episodes: [episode("r1", "Reply · Dec 19", "reply: priya nair via email", { mentions: ["p"] }), episode("r2", "Reply · Dec 18", "reply: Nobody Known via LinkedIn")] }),
      NOW,
    );
    const wrote = g.links.filter((l) => l.relation === "WROTE");
    expect(wrote.map((l) => [l.source, l.target])).toEqual([["p", "r1"]]);
    // The writer is not also drawn as merely mentioned.
    expect(g.links.some((l) => l.relation === "MENTIONS" && l.target === "p")).toBe(false);
    expect(g.conversations.find((c) => c.id === "r1")!.people).toEqual(["p"]);
  });

  it("adds one 'you' node linked SENT to sent conversations and SAID to the seller's chat", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("p", "Priya", "Person")],
        episodes: [
          episode("s1", "Email · Dec 18", "sent_email: to Priya via email", { mentions: ["p"] }),
          episode("s2", "LinkedIn · Dec 18", "sent_linkedin: to Priya via LinkedIn", { valid_at: "2026-12-18T10:00:00.000Z" }),
          episode("c", "Chat · Dec 19", "seller_chat: the seller"),
        ],
      }),
      NOW,
    );
    expect(g.nodes.filter((n) => n.type === "you")).toHaveLength(1);
    expect(g.nodes[0]).toMatchObject({ id: "you", label: "You", type: "you" });
    expect(g.links.filter((l) => l.relation === "SENT").map((l) => l.target).sort()).toEqual(["s1", "s2"]);
    expect(g.links.filter((l) => l.relation === "SAID").map((l) => l.target)).toEqual(["c"]);
    // A chat that names nobody still hangs off "you", so it is never a loose node.
    const chatOnly = shapeGraph(raw({ nodes: [node("p", "Priya", "Person")], episodes: [episode("c", "Chat · Dec 19", "seller_chat: the seller")] }), NOW);
    expect(chatOnly.nodes.some((n) => n.type === "you")).toBe(true);
    expect(chatOnly.links.map((l) => [l.source, l.relation, l.target])).toEqual([["you", "SAID", "c"]]);
  });

  it("does not draw a chat that only approved a suggestion, unless it named someone", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("p", "Priya", "Person")],
        episodes: [
          episode("ok", "Chat · Dec 19", "seller_chat: the seller", { content: "The seller told Aberto on Dec 19.\n\nYes, go with your suggestion." }),
          episode("real", "Chat · Dec 19", "seller_chat: the seller", { content: "The seller told Aberto on Dec 19.\n\nPriya is the one to win over." }),
        ],
      }),
      NOW,
    );
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["p", "real", "you"]);
    expect(g.conversations.map((c) => c.id)).toEqual(["real"]);
  });

  it("draws a meeting, win or setback as a node off 'you', joined to who was there, and keeps notes out of the drawing", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("p", "Priya", "Person"), node("d", "Dana", "Person")],
        episodes: [
          episode("m", "Meeting · Dec 19", "outcome: meeting: First call with Priya and Dana", { mentions: ["p", "d"] }),
          episode("w", "Win · Dec 19", "outcome: win: Acme signed the contract"),
          episode("n", "Note · Dec 19", "note: Docs received", { mentions: ["p"] }),
        ],
        edges: [edge("f", "p", "d", "INTRODUCED", { episodes: ["m"] }), edge("g", "d", "p", "REPORTS_TO", { episodes: ["n"] })],
      }),
      NOW,
    );
    expect(g.nodes.filter((n) => n.type === "conversation").map((n) => n.label).sort()).toEqual(["Meeting · Dec 19", "Win · Dec 19"]);
    expect(g.links.find((l) => l.id === "sent:m")).toMatchObject({ source: "you", target: "m", relation: "MET", fact: "Meeting: First call with Priya and Dana" });
    expect(g.links.find((l) => l.id === "sent:w")).toMatchObject({ relation: "WIN", fact: "Win: Acme signed the contract" });
    expect(g.links.filter((l) => l.source === "m" && l.relation === "MENTIONS").map((l) => l.target).sort()).toEqual(["d", "p"]);
    expect(g.conversations.find((c) => c.id === "m")).toMatchObject({ kind: "outcome", people: ["d", "p"] });
    expect(g.links.find((l) => l.id === "f")!.origin).toBe("From the deal's history");
    expect(g.links.find((l) => l.id === "g")!.origin).toBe("From Aberto's notes");
  });

  it("joins 'you' to the account's company: selling to it while open, won or lost once closed", () => {
    const nodes = [node("co", "Crustdata", "Company"), node("vc", "Accel VC", "Company"), node("p", "Priya", "Person")];
    const open = shapeGraph(raw({ nodes }), NOW, { account: { company: "crustdata", status: "open", since: OLD } });
    expect(open.nodes.some((n) => n.id === "you")).toBe(true);
    expect(open.links).toEqual([expect.objectContaining({ id: "account:co", source: "you", target: "co", relation: "SELLING_TO", fact: "You are selling to Crustdata", basis: "known", createdAt: OLD, replaced: false })]);
    const won = shapeGraph(raw({ nodes }), NOW, { account: { company: "Crustdata, Inc.", status: "won", since: RECENT } });
    expect(won.links[0]).toMatchObject({ relation: "WON", fact: "You won Crustdata as a customer", createdAt: RECENT, isNew: true });
    expect(shapeGraph(raw({ nodes }), NOW, { account: { company: "Crustdata", status: "lost", since: RECENT } }).links[0]).toMatchObject({ relation: "LOST", fact: "You lost the deal with Crustdata" });
    // The fact does not count as new or wait to be confirmed.
    expect(won.newToday).toBe(0);
    expect(won.inferred).toEqual([]);
  });

  it("falls back to the company most people work at when no company is named like the deal, and draws nothing without one", () => {
    const g = shapeGraph(
      raw({ nodes: [node("a", "Northwind", "Company"), node("b", "Sequoia", "Company"), node("p", "Priya", "Person"), node("d", "Dana", "Person")], edges: [edge("w1", "p", "a", "WORKS_AT"), edge("w2", "d", "a", "WORKS_AT")] }),
      NOW,
      { account: { company: "Northwind Traders", status: "open", since: OLD } },
    );
    expect(g.links.find((l) => l.source === "you")!.target).toBe("a");
    // The seller's own company is never taken for the account, however many people work there.
    const own = shapeGraph(
      raw({
        nodes: [node("a", "Northwind", "Company"), node("r", "Resend", "Company"), node("me", "Sam Lee", "Person"), node("x", "Xu", "Person"), node("y", "Yan", "Person"), node("p", "Priya", "Person")],
        edges: [edge("m1", "me", "r", "WORKS_AT"), edge("m2", "x", "r", "WORKS_AT"), edge("m3", "y", "r", "WORKS_AT"), edge("w1", "p", "a", "WORKS_AT")],
      }),
      NOW,
      { sellerName: "Sam Lee", account: { company: "Northwind Traders", status: "open", since: OLD } },
    );
    expect(own.links.find((l) => l.id.startsWith("account:"))!.target).toBe("a");
    const none = shapeGraph(raw({ nodes: [node("p", "Priya", "Person")] }), NOW, { account: { company: "Northwind", status: "open", since: OLD } });
    expect(none.nodes.some((n) => n.id === "you")).toBe(false);
    expect(none.links).toEqual([]);
  });

  it("drops edges whose ends are not nodes, and keeps relations outside the known list", () => {
    const g = shapeGraph(raw({ nodes: [node("a", "Ann", "Person"), node("b", "Ben", "Person")], edges: [edge("ok", "a", "b", "FRIENDS_WITH"), edge("dangling", "a", "zzz", "LEADS")] }), NOW);
    expect(g.links.map((l) => l.id)).toEqual(["ok"]);
    expect(g.links[0]).toMatchObject({ relation: "FRIENDS_WITH", origin: "From Aberto's research", confidence: 0.9 });
  });

  it("reports the newest change as updatedAt, retirements included", () => {
    const g = shapeGraph(raw({ nodes: [node("a", "Ann", "Person"), node("b", "Ben", "Person")], edges: [edge("e", "a", "b", "LEADS", { invalid_at: "2026-12-10T00:00:00.000Z" })] }), NOW);
    expect(g.updatedAt).toBe("2026-12-10T00:00:00.000Z");
  });

  it("is deterministic whatever order Graphiti returns things in", () => {
    const nodes = [node("p", "Priya", "Person"), node("a", "Ann", "Person"), node("t", "Platform", "Team"), node("c", "Acme", "Company")];
    const edges = [edge("e1", "p", "t", "MEMBER_OF"), edge("e2", "a", "t", "MEMBER_OF")];
    const forward = shapeGraph(raw({ nodes, edges }), NOW);
    const backward = shapeGraph(raw({ nodes: [...nodes].reverse(), edges: [...edges].reverse() }), NOW);
    expect(backward).toEqual(forward);
    expect(forward.nodes.map((n) => n.label)).toEqual(["Acme", "Ann", "Priya", "Platform"]);
  });

  it("says where a fact came from: usable source words first, else the episode it was taken from", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("a", "Ann", "Person"), node("b", "Ben", "Person")],
        episodes: [episode("r", "Reply · Dec 19", "reply: Priya Nair via email"), episode("c", "Chat · Dec 19", "seller_chat: the seller")],
        edges: [
          edge("said", "a", "b", "REPORTS_TO", { source: "Priya's reply", episodes: ["c"] }),
          edge("junk", "a", "b", "LEADS", { source: "Runs the org that owns the budget. (default: None)", episodes: ["r"] }),
          edge("chat", "b", "a", "OWNS", { source: "Stated fact", episodes: ["c"] }),
          edge("direct", "b", "a", "WORKS_AT", { source: null, episodes: [] }),
          edge("lost", "b", "a", "MEMBER_OF", { source: null, episodes: ["gone"] }),
          edge("ok", "a", "b", "CHAMPIONS", { verdict: "confirmed", source: "LinkedIn" }),
        ],
      }),
      NOW,
    );
    const origin = (id: string) => g.links.find((l) => l.id === id)?.origin;
    expect(origin("said")).toBe("Priya's reply");
    expect(origin("junk")).toBe("From Priya's reply");
    expect(origin("chat")).toBe("You said so in chat");
    expect(origin("direct")).toBe("From Aberto's research");
    expect(origin("lost")).toBeNull();
    expect(origin("ok")).toBe("You confirmed it");
  });
});

describe("cleanSource", () => {
  it("keeps a short source and drops restated facts, placeholders and bare labels", () => {
    expect(cleanSource("Guessed from titles")).toBe("Guessed from titles");
    expect(cleanSource("LinkedIn (default: None)")).toBe("LinkedIn");
    expect(cleanSource("(default: None)")).toBeNull();
    expect(cleanSource("Stated in fact")).toBeNull();
    expect(cleanSource("inferred")).toBeNull();
    expect(cleanSource("Leads the build-speed working group.")).toBeNull();
    expect(cleanSource("Executive sponsor of the developer productivity program at Northwind")).toBeNull();
    expect(cleanSource(null)).toBeNull();
  });
});

describe("the seller on the graph", () => {
  it("knows the seller by full name or first name alone, and no one else", () => {
    expect(isSellerName("Sam", "sam rivera")).toBe(true);
    expect(isSellerName("Sam Rivera", "Sam  Rivera")).toBe(true);
    expect(isSellerName("Sam Chen", "sam rivera")).toBe(false);
    expect(isSellerName("Samantha", "sam rivera")).toBe(false);
    expect(isSellerName("Sam", "")).toBe(false);
    expect(isSellerName("Sam", undefined)).toBe(false);
  });

  it("folds the seller, written down as a person from a signature, into the one 'you' node", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("g", "George", "Person"), node("s", "Sam", "Person"), node("c", "Crustdata", "Company")],
        episodes: [episode("m", "LinkedIn · Dec 19", "sent_linkedin: to George via LinkedIn", { mentions: ["g", "s"] })],
        edges: [edge("msg", "s", "g", "MENTIONS", { fact: "Sam messaged George" }), edge("w", "g", "c", "WORKS_AT"), edge("self", "s", "s", "MENTIONS")],
      }),
      NOW,
      { sellerName: "sam rivera" },
    );
    expect(g.nodes.map((n) => n.label)).not.toContain("Sam");
    expect(g.nodes.filter((n) => n.type === "you")).toHaveLength(1);
    expect(g.links.find((l) => l.id === "msg")).toMatchObject({ source: "you", target: "g" });
    expect(g.links.some((l) => l.id === "self")).toBe(false);
    // The conversation is joined to George, and to "you" as sent, but not again to the folded seller.
    expect(g.links.filter((l) => l.source === "m" || l.target === "m").map((l) => [l.source, l.relation, l.target]).sort()).toEqual([["m", "MENTIONS", "g"], ["you", "SENT", "m"]]);
    const ids = new Set(g.nodes.map((n) => n.id));
    expect(g.links.every((l) => ids.has(l.source) && ids.has(l.target))).toBe(true);
  });

  it("adds 'you' for the seller's facts even when nothing was sent", () => {
    const g = shapeGraph(raw({ nodes: [node("g", "George", "Person"), node("s", "Sam Rivera", "Person")], edges: [edge("k", "s", "g", "INTRODUCED")] }), NOW, { sellerName: "Sam Rivera" });
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["g", "you"]);
    expect(g.links[0]).toMatchObject({ source: "you", target: "g" });
  });
});

describe("the timeline of the graph", () => {
  const T = (m: number) => `2026-12-19T09:${String(m).padStart(2, "0")}:00.000Z`;
  const W = (m: number) => `2026-12-19T10:${String(m).padStart(2, "0")}:00.000Z`;

  it("names each step after what happened", () => {
    expect(stepLabel({ name: "Finding · Priya Nair", source_description: "finding: Priya Nair" })).toBe("Found Priya Nair");
    expect(stepLabel({ name: "Brief · Who they sell to", source_description: "brief: Who they sell to" })).toBe("Brief: Who they sell to");
    expect(stepLabel({ name: "Reply · Dec 19", source_description: "reply: Priya Nair via email" })).toBe("Reply from Priya Nair");
    expect(stepLabel({ name: "Email · Dec 19", source_description: "sent_email: to Priya Nair via email" })).toBe("Email to Priya Nair");
    expect(stepLabel({ name: "LinkedIn · Dec 19", source_description: "sent_linkedin: to Priya Nair via LinkedIn" })).toBe("LinkedIn message to Priya Nair");
    expect(stepLabel({ name: "Chat · Dec 19", source_description: "seller_chat: the seller" })).toBe("You told Aberto");
    expect(stepLabel({ name: "Something else", source_description: "imported" })).toBe("Something else");
    expect(stepLabel({ name: "Meeting · Dec 19", source_description: "outcome: meeting: First call with Priya" })).toBe("Meeting: First call with Priya");
    expect(stepLabel({ name: "Win · Dec 19", source_description: "outcome: win: Acme signed: at last" })).toBe("Win: Acme signed: at last");
    expect(stepLabel({ name: "Won · Dec 19", source_description: "note: Deal won" })).toBe("Deal won");
  });

  it("orders steps by when they happened, not when the graph took them in, and puts each node and link in the first step that brought it", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("p", "Priya Nair", "Person"), node("c", "Northwind", "Company"), node("t", "Platform", "Team")],
        edges: [
          edge("e1", "p", "c", "WORKS_AT", { episodes: ["ep-finding", "ep-reply"] }),
          edge("e2", "p", "t", "MEMBER_OF", { episodes: ["ep-reply"] }),
        ],
        episodes: [
          // Taken in first, but happened last.
          episode("ep-reply", "Reply · Dec 19", "reply: Priya Nair via email", { valid_at: T(30), created_at: W(1), mentions: ["p"] }),
          episode("ep-finding", "Finding · Priya Nair", "finding: Priya Nair", { valid_at: T(5), created_at: W(9) }),
        ],
      }),
      NOW,
    );
    expect(g.steps.map((s) => s.label)).toEqual(["Found Priya Nair", "Reply from Priya Nair"]);
    const [found, reply] = g.steps;
    expect(found.at).toBe(T(5));
    expect(found.nodeIds.sort()).toEqual(["c", "p"]);
    expect(found.linkIds).toEqual(["e1"]);
    // The reply brings the team, its own conversation node and the link from the person who wrote it.
    expect(reply.nodeIds.sort()).toEqual(["ep-reply", "t"]);
    expect(reply.linkIds.sort()).toEqual(["e2", "wrote:p:ep-reply"]);
  });

  it("puts a fact added directly (no episode) with the next episode written after it, as a finding writes its fact first", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("p", "Priya Nair", "Person"), node("d", "Dana Kim", "Person"), node("c", "Northwind", "Company")],
        edges: [
          edge("direct-p", "p", "c", "WORKS_AT", { created_at: W(1) }),
          edge("direct-d", "d", "c", "WORKS_AT", { created_at: W(5) }),
          edge("late", "d", "p", "REPORTS_TO", { created_at: W(50) }),
        ],
        episodes: [
          episode("ep-p", "Finding · Priya Nair", "finding: Priya Nair", { valid_at: T(1), created_at: W(2) }),
          episode("ep-d", "Finding · Dana Kim", "finding: Dana Kim", { valid_at: T(2), created_at: W(6) }),
        ],
      }),
      NOW,
    );
    const stepOf = (linkId: string) => g.steps.find((s) => s.linkIds.includes(linkId))?.id;
    expect(stepOf("direct-p")).toBe("ep-p");
    expect(stepOf("direct-d")).toBe("ep-d");
    // Nothing was written after it: it joins the last episode written.
    expect(stepOf("late")).toBe("ep-d");
    expect(g.steps.find((s) => s.id === "ep-p")?.nodeIds.sort()).toEqual(["c", "p"]);
  });

  it("brings you in with the first thing you sent or said, accounts for every node and link once, and leaves out steps that add nothing", () => {
    const g = shapeGraph(
      raw({
        nodes: [node("p", "Priya Nair", "Person"), node("c", "Northwind", "Company")],
        edges: [edge("e1", "p", "c", "WORKS_AT", { episodes: ["ep-finding", "ep-brief"] })],
        episodes: [
          episode("ep-brief", "Brief · What they do", "brief: What they do", { valid_at: T(10) }),
          episode("ep-finding", "Finding · Priya Nair", "finding: Priya Nair", { valid_at: T(1) }),
          episode("ep-chat", "Chat · Dec 19", "seller_chat: the seller", { valid_at: T(20) }),
          episode("ep-sent", "Email · Dec 19", "sent_email: to Priya Nair via email", { valid_at: T(40), mentions: ["p"] }),
        ],
      }),
      NOW,
    );
    // The brief only repeats what the finding brought.
    expect(g.steps.map((s) => s.id)).toEqual(["ep-finding", "ep-chat", "ep-sent"]);
    expect(g.steps[1].nodeIds.sort()).toEqual(["ep-chat", "you"]);
    const nodeIds = g.steps.flatMap((s) => s.nodeIds);
    const linkIds = g.steps.flatMap((s) => s.linkIds);
    expect(nodeIds.sort()).toEqual(g.nodes.map((n) => n.id).sort());
    expect(linkIds.sort()).toEqual(g.links.map((l) => l.id).sort());
  });

  it("brings in the line from you to the company at the start while the deal is open, and with the close once it is won", () => {
    const nodes = [node("p", "Priya Nair", "Person"), node("c", "Northwind", "Company")];
    const edges = [edge("e1", "p", "c", "WORKS_AT", { episodes: ["ep-finding"] })];
    const episodes = [
      episode("ep-finding", "Finding · Priya Nair", "finding: Priya Nair", { valid_at: T(1) }),
      episode("ep-win", "Win · Dec 19", "outcome: win: Northwind signed", { valid_at: T(30), mentions: ["c"] }),
      episode("ep-close", "Won · Dec 19", "note: Deal won", { valid_at: T(31) }),
    ];
    const stepOf = (g: ReturnType<typeof shapeGraph>, linkId: string) => g.steps.find((s) => s.linkIds.includes(linkId))?.id;
    const open = shapeGraph(raw({ nodes, edges, episodes }), NOW, { account: { company: "Northwind", status: "open", since: T(0) } });
    expect(stepOf(open, "account:c")).toBe("ep-finding");
    const won = shapeGraph(raw({ nodes, edges, episodes }), NOW, { account: { company: "Northwind", status: "won", since: T(31) } });
    expect(stepOf(won, "account:c")).toBe("ep-close");
    expect(won.steps.map((s) => s.label)).toEqual(["Found Priya Nair", "Win: Northwind signed", "Deal won"]);
    // Without its note (not yet written), it joins what happened at or after the close, else the last thing that happened.
    const noNote = shapeGraph(raw({ nodes, edges, episodes: episodes.slice(0, 2) }), NOW, { account: { company: "Northwind", status: "won", since: T(31) } });
    expect(stepOf(noNote, "account:c")).toBe("ep-win");
    expect(won.steps.flatMap((s) => s.linkIds).sort()).toEqual(won.links.map((l) => l.id).sort());
  });

  it("has no timeline when nothing says where the facts came from", () => {
    const g = shapeGraph(raw({ nodes: [node("p", "Priya Nair", "Person"), node("c", "Northwind", "Company")], edges: [edge("e1", "p", "c", "WORKS_AT")] }), NOW);
    expect(g.steps).toEqual([]);
  });
});
