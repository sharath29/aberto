import { describe, expect, it } from "vitest";
import { glowAfter, keepUnchanged } from "@/lib/use-graph";
import type { GraphLink, GraphNode, GraphResponse, InferredFact } from "@/graph/types";
import { ALL_FILTERS, cardGraph, clip, compactMark, neighbourhood, withAlpha, NODE_KINDS, replayFrames, replayStepMs, revealUpTo, namedInCard, countsLine, filterGraph, isInferredNode, linkStyle, nodeCaption, nodePanelData, newIsNews, nodeRadius, nodeStyle, personSubtitle, roleWord, splitLabel, updatedLine } from "@/components/graph/graph-style";

const node = (id: string, type: GraphNode["type"], over: Partial<GraphNode> = {}): GraphNode => ({ id, label: id, type, subtitle: null, summary: null, role: null, champion: false, possibleBlocker: false, isNew: false, createdAt: "2026-12-18T10:00:00Z", ...over });
const link = (id: string, source: string, target: string, over: Partial<GraphLink> = {}): GraphLink => ({ id, source, target, relation: "REPORTS_TO", fact: `${source} to ${target}`, basis: "known", confidence: 1, origin: "LinkedIn", verdict: null, createdAt: "2026-12-18T10:00:00Z", validAt: null, replaced: false, replacedAt: null, isNew: false, ...over });

describe("node and link styling", () => {
  it("rings a champion, dashes a possible blocker in red, and shows a guessed person as inferred", () => {
    expect(nodeStyle(node("a", "person", { champion: true })).halo).toBeTruthy();
    expect(nodeStyle(node("y", "you")).halo).toBe(nodeStyle(node("y", "you")).fill);
    // Every kind of node has its own fill.
    const fills = ["person", "company", "team", "topic", "you"].map((t) => nodeStyle(node(t, t as GraphNode["type"])).fill);
    expect(new Set(fills).size).toBe(fills.length);
    const blocker = nodeStyle(node("b", "person", { possibleBlocker: true }));
    expect(blocker.stroke).toBe("#f2877c");
    expect(blocker.dash).not.toBeNull();
    expect(nodeStyle(node("c", "person"), true).dash).not.toBeNull();
    expect(nodeStyle(node("d", "conversation")).dash).not.toBeNull();
  });

  it("calls a person inferred only when every live link to them is a guess", () => {
    const p = node("p", "person");
    expect(isInferredNode(p, [link("1", "p", "x", { basis: "inferred" })])).toBe(true);
    expect(isInferredNode(p, [link("1", "p", "x", { basis: "inferred" }), link("2", "p", "y")])).toBe(false);
    expect(isInferredNode(p, [link("1", "p", "x", { basis: "inferred", replaced: true })])).toBe(false);
    expect(isInferredNode(p, [])).toBe(false);
  });

  it("draws inferred links dashed and known ones solid", () => {
    expect(linkStyle({ basis: "known" }).dash).toBeNull();
    expect(linkStyle({ basis: "inferred" }).dash).not.toBeNull();
  });

  it("makes nodes bigger in the expanded view and a champion bigger than the rest", () => {
    const p = node("p", "person");
    expect(nodeRadius(p, false)).toBeGreaterThan(nodeRadius(p, true));
    expect(nodeRadius(node("c", "person", { champion: true }), true)).toBeGreaterThan(nodeRadius(p, true));
  });

  it("captions a blocker before a champion before a new node", () => {
    expect(nodeCaption(node("a", "person", { possibleBlocker: true, champion: true, isNew: true }))).toBe("POSSIBLE BLOCKER");
    expect(nodeCaption(node("b", "person", { champion: true, isNew: true }))).toBe("CHAMPION");
    expect(nodeCaption(node("c", "person", { isNew: true }))).toBe("NEW");
    expect(nodeCaption(node("d", "person"))).toBeNull();
    expect(nodeCaption(node("e", "person", { isNew: true }), false)).toBeNull();
    expect(nodeCaption(node("f", "person", { champion: true, isNew: true }), false)).toBe("CHAMPION");
  });

  it("shows NEW only while new nodes are fewer than half", () => {
    expect(newIsNews([{ isNew: true }, { isNew: false }, { isNew: false }])).toBe(true);
    expect(newIsNews([{ isNew: true }, { isNew: false }])).toBe(false);
    expect(newIsNews([{ isNew: true }, { isNew: true }, { isNew: true }])).toBe(false);
  });

  it("clips long labels with an ellipsis", () => {
    expect(clip("Priya Nair", 18)).toBe("Priya Nair");
    expect(clip("Continuous Integration and release tooling", 18)).toBe("Continuous Integr…");
    expect(clip("Continuous Integration and release tooling", 18).length).toBe(18);
  });
});

describe("labels", () => {
  it("splits names over two lines", () => {
    expect(splitLabel("Marcus Webb")).toEqual(["Marcus", "Webb"]);
    expect(splitLabel("Email · Dec 18")).toEqual(["Email", "Dec 18"]);
    expect(splitLabel("Vendor")).toEqual(["Vendor"]);
    expect(splitLabel("Platform Engineering Team")).toEqual(["Platform", "Engineering Team"]);
  });

  it("puts initials in small nodes of people, teams and you only", () => {
    expect(compactMark(node("Priya Nair", "person"))).toBe("PN");
    expect(compactMark(node("You", "you"))).toBe("Y");
    expect(compactMark(node("Build speed", "topic"))).toBe("");
    expect(compactMark(node("Developer Experience", "team"))).toBe("");
    expect(["person", "company", "you", "team", "topic", "conversation"].filter((t) => namedInCard({ type: t as GraphNode["type"] }))).toEqual(["person", "company", "you", "conversation"]);
  });

  it("keeps the people, the account, you and conversations for the small card", () => {
    const nodes = [node("p", "person"), node("acme", "company", { label: "Acme" }), node("vc", "company", { label: "Big VC" }), node("t", "topic"), node("team", "team"), node("you", "you"), node("c", "conversation")];
    const links = [link("1", "p", "acme"), link("2", "vc", "acme"), link("3", "p", "t"), link("4", "you", "c"), link("5", "c", "p")];
    const card = cardGraph(nodes, links, "acme");
    expect(card.nodes.map((n) => n.id)).toEqual(["p", "acme", "you", "c"]);
    expect(card.links.map((l) => l.id)).toEqual(["1", "4", "5"]);
    // Without a company named like the mission, the best-linked company stands for the account.
    expect(cardGraph(nodes, [...links, link("6", "p", "vc"), link("7", "t", "vc")], "Other").nodes.map((n) => n.id)).toContain("vc");
  });

  it("turns role names into words", () => {
    expect(roleWord("potential_champion")).toBe("Champion");
    expect(roleWord("economic_buyer")).toBe("Economic buyer");
    expect(roleWord("security_lead")).toBe("Security lead");
    expect(roleWord(null)).toBeNull();
  });

  it("writes a person's subtitle once, without repeating the role", () => {
    expect(personSubtitle(node("p", "person", { subtitle: "Staff Engineer", champion: true, role: "potential_champion" }))).toBe("Staff Engineer · Champion");
    expect(personSubtitle(node("p", "person", { subtitle: "VP", role: "economic_buyer" }))).toBe("VP · Economic buyer");
    expect(personSubtitle(node("p", "person", { subtitle: "CISO", possibleBlocker: true, role: "blocker" }))).toBe("CISO · Possible blocker");
  });

  it("says how long ago the graph changed and how many facts are new", () => {
    const now = new Date("2026-12-19T12:00:00Z").getTime();
    expect(updatedLine("2026-12-19T11:58:00Z", 2, now)).toBe("Updated 2 min ago · 2 new facts today");
    expect(updatedLine("2026-12-19T11:59:50Z", 1, now)).toBe("Updated just now · 1 new fact today");
    expect(updatedLine("2026-12-19T09:00:00Z", 0, now)).toBe("Updated 3 h ago");
    expect(updatedLine(null, 3, now)).toBe("");
  });

  it("counts nodes and links", () => {
    expect(countsLine(14, 20)).toBe("14 nodes · 20 links");
    expect(countsLine(1, 1)).toBe("1 node · 1 link");
  });
});

describe("filterGraph", () => {
  const nodes = [node("co", "company"), node("p", "person"), node("t", "team"), node("tp", "topic"), node("c", "conversation"), node("you", "you")];
  const links = [link("1", "p", "t"), link("2", "p", "tp", { basis: "inferred" }), link("3", "you", "c"), link("4", "p", "co", { replaced: true })];

  it("never draws a replaced link", () => {
    expect(filterGraph(nodes, links, ALL_FILTERS).links.map((l) => l.id)).toEqual(["1", "2", "3"]);
  });

  it("hides a kind of node along with the links that touch it, but keeps the company and you", () => {
    const r = filterGraph(nodes, links, { ...ALL_FILTERS, teams: false, conversations: false });
    expect(r.nodes.map((n) => n.id)).toEqual(["co", "p", "tp", "you"]);
    expect(r.links.map((l) => l.id)).toEqual(["2"]);
    expect(filterGraph(nodes, links, { ...ALL_FILTERS, people: false }).nodes.some((n) => n.id === "p")).toBe(false);
  });

  it("switches known and inferred links separately", () => {
    expect(filterGraph(nodes, links, { ...ALL_FILTERS, inferred: false }).links.map((l) => l.id)).toEqual(["1", "3"]);
    expect(filterGraph(nodes, links, { ...ALL_FILTERS, known: false }).links.map((l) => l.id)).toEqual(["2"]);
  });
});

describe("the deal's own links", () => {
  const n = (id: string, type: any, label = id): any => ({ id, label, type, subtitle: null, summary: null, role: null, champion: false, possibleBlocker: false, isNew: false, createdAt: "2026-12-19T00:00:00.000Z" });
  const l = (id: string, source: string, target: string, relation: string, fact = ""): any => ({ id, source, target, relation, fact, basis: "known", confidence: null, origin: "From the deal itself", verdict: null, createdAt: "2026-12-19T00:00:00.000Z", validAt: null, replaced: false, replacedAt: null, isNew: false });
  it("the card keeps the company 'you' is joined to by the deal, even when another is named like it", () => {
    const nodes = [n("you", "you"), n("a", "company", "Acme Holdings"), n("b", "company", "acme"), n("p", "person")];
    const links = [l("account:a", "you", "a", "WON"), l("w", "p", "b", "WORKS_AT"), l("w2", "p", "a", "WORKS_AT")];
    expect(cardGraph(nodes, links, "acme").nodes.map((x) => x.id).sort()).toEqual(["a", "p", "you"]);
  });
  it("the side panel lists the deal's line to the company as a fact, and a meeting or win off 'you' as a conversation only", () => {
    const graph = { nodes: [n("you", "you"), n("co", "company"), n("m", "conversation")], inferred: [], conversations: [], links: [l("account:co", "you", "co", "WON", "You won co as a customer"), l("sent:m", "you", "m", "MET", "Meeting: call")] };
    expect(nodePanelData("co", graph as any).known.map((k) => k.fact)).toEqual(["You won co as a customer"]);
    expect(nodePanelData("m", graph as any).known).toEqual([]);
  });
});

describe("nodePanelData", () => {
  const inferred: InferredFact = { id: "g", fact: "Dana reports to Marcus", relation: "REPORTS_TO", sourceId: "dana", targetId: "marcus", note: "Guessed from titles · Oct 18", at: "2026-10-18T10:00:00Z" };
  const graph: Pick<GraphResponse, "nodes" | "links" | "inferred" | "conversations"> = {
    nodes: [node("priya", "person"), node("dana", "person"), node("c1", "conversation")],
    links: [
      link("old", "priya", "marcus", { fact: "Probably reports to Marcus Webb", basis: "inferred", replaced: true, replacedAt: "2026-12-19T09:00:00Z", createdAt: "2026-10-18T10:00:00Z", origin: "Guessed from titles" }),
      link("new", "priya", "marcus", { fact: "Reports to Marcus Webb", createdAt: "2026-12-19T09:00:00Z", isNew: true, origin: "Her reply" }),
      link("champ", "priya", "build", { relation: "CHAMPIONS", fact: "Champions the build-speed work", createdAt: "2026-10-18T10:00:00Z" }),
      link("g", "dana", "marcus", { basis: "inferred", fact: inferred.fact }),
      link("m", "c1", "priya", { relation: "MENTIONS", fact: "mentions" }),
      link("w", "priya", "c1", { relation: "WROTE", fact: "Priya wrote Priya replied" }),
    ],
    inferred: [inferred],
    conversations: [{ id: "c1", kind: "reply", label: "Priya replied", at: "2026-12-19T09:00:00Z", excerpt: "Happy to talk.", people: ["priya"] }],
  };

  it("leaves out a guess the seller marked wrong", () => {
    const wrong = link("wrong", "priya", "marcus", { basis: "inferred", replaced: true, verdict: "rejected", replacedAt: "2026-12-19T09:00:00Z" });
    expect(nodePanelData("priya", { ...graph, links: [...graph.links, wrong] }).known.map((k) => k.id)).not.toContain("wrong");
  });

  it("lists known facts newest first and keeps the replaced one, flagged", () => {
    const d = nodePanelData("priya", graph);
    expect(d.known.map((f) => f.id)).toEqual(["new", "old", "champ"]);
    expect(d.known[0]).toMatchObject({ isNew: true, replaced: false });
    expect(d.known[1]).toMatchObject({ replaced: true });
    expect(d.known[1].meta).toContain("replaced Dec 19");
    expect(d.known[0].meta).toContain("Her reply");
  });

  it("keeps guesses apart from known facts and finds the conversations that mention the person", () => {
    const priya = nodePanelData("priya", graph);
    expect(priya.inferred).toEqual([]);
    expect(priya.conversations.map((c) => c.id)).toEqual(["c1"]);
    const dana = nodePanelData("dana", graph);
    expect(dana.known).toEqual([]);
    expect(dana.inferred.map((i) => i.id)).toEqual(["g"]);
  });

  it("shows a conversation node its own conversation", () => {
    expect(nodePanelData("c1", graph).conversations.map((c) => c.id)).toEqual(["c1"]);
  });
});

describe("highlighting a selected node", () => {
  it("keeps the selected node and its direct neighbours, in either direction, and nothing further", () => {
    const links = [
      { source: "a", target: "b" },
      { source: "c", target: "a" },
      { source: "b", target: "d" },
    ];
    expect([...neighbourhood("a", links)!].sort()).toEqual(["a", "b", "c"]);
    expect(neighbourhood(null, links)).toBeNull();
    expect([...neighbourhood("z", links)!]).toEqual(["z"]);
  });

  it("fades a hex colour to rgba", () => {
    expect(withAlpha("#8e8ca8", 0.1)).toBe("rgba(142,140,168,0.1)");
  });

  it("the legend lists every kind of node once, you first", () => {
    expect(NODE_KINDS[0].type).toBe("you");
    expect(new Set(NODE_KINDS.map((k) => k.type)).size).toBe(6);
  });
});

describe("replaying the timeline", () => {
  const step = (id: string, nodeIds: string[], linkIds: string[]) => ({ id, kind: null, at: "2026-12-19T09:00:00.000Z", label: id, nodeIds, linkIds });
  const steps = [step("s1", ["a", "b"], ["ab"]), step("s2", ["t"], []), step("s3", ["c"], ["ac", "bt"])];

  it("keeps only what is on screen, skips steps that add nothing there, and holds a link back until both its ends are out", () => {
    // The filters hide the team t, so step s2 adds nothing on screen.
    const frames = replayFrames(steps, [{ id: "a" }, { id: "b" }, { id: "c" }], [
      { id: "ab", source: "a", target: "b" },
      { id: "ac", source: "a", target: "c" },
    ]);
    expect(frames.map((f) => f.step.id)).toEqual(["s1", "s3"]);
    expect(frames[1]).toMatchObject({ nodeIds: ["c"], linkIds: ["ac"] });

    // A link a step names too early waits for its later end.
    const early = replayFrames([step("s1", ["a"], ["ac"]), step("s2", ["c"], [])], [{ id: "a" }, { id: "c" }], [{ id: "ac", source: "a", target: "c" }]);
    expect(early.map((f) => f.linkIds)).toEqual([[], ["ac"]]);
  });

  it("brings anything no step names in with the first frame", () => {
    const frames = replayFrames(steps, [{ id: "a" }, { id: "x" }], []);
    expect(frames[0].nodeIds).toEqual(["a", "x"]);
  });

  it("reveals everything up to a frame and marks what that frame brought", () => {
    const frames = replayFrames(steps, [{ id: "a" }, { id: "b" }, { id: "t" }, { id: "c" }], [{ id: "ab", source: "a", target: "b" }, { id: "bt", source: "b", target: "t" }]);
    const second = revealUpTo(frames, 1);
    expect([...second.nodes].sort()).toEqual(["a", "b", "t"]);
    expect([...second.links]).toEqual(["ab"]);
    expect([...second.fresh]).toEqual(["t"]);
    // Past the end, it shows the lot.
    expect([...revealUpTo(frames, 99).links].sort()).toEqual(["ab", "bt"]);
  });

  it("takes about 14 seconds in all, each step between 0.7 and 1.5 seconds", () => {
    expect(replayStepMs(14)).toBe(1000);
    expect(replayStepMs(3)).toBe(1500);
    expect(replayStepMs(60)).toBe(700);
  });
});

describe("the updating glow", () => {
  it("does not glow for what was there when the graph first loaded", () => {
    const { memory, linger } = glowAfter({ stamp: undefined, wasPending: false }, 0, "2026-12-19T10:00:00Z");
    expect(linger).toBe(false);
    expect(memory).toEqual({ stamp: "2026-12-19T10:00:00Z", wasPending: false });
  });

  it("lingers after writes finish, or after an answer brings something new, and not while writes are still under way", () => {
    const loaded = { stamp: "t1", wasPending: false };
    expect(glowAfter(loaded, 0, "t2").linger).toBe(true);
    expect(glowAfter(loaded, 0, "t1").linger).toBe(false);
    expect(glowAfter(loaded, 3, "t2").linger).toBe(false);
    expect(glowAfter({ stamp: "t1", wasPending: true }, 0, "t1").linger).toBe(true);
  });
});

describe("keeping what did not change between reloads", () => {
  const base = { status: "ok" as const, updatedAt: "t1", newToday: 0, nodes: [node("a", "person")], links: [], inferred: [], conversations: [], steps: [], pending: 2 };

  it("keeps the old nodes and links when only the count of writes changed, so the canvas does not stir", () => {
    const next = keepUnchanged(base, JSON.parse(JSON.stringify({ ...base, pending: 0 })));
    expect(next.pending).toBe(0);
    expect(next.nodes).toBe(base.nodes);
    expect(next.links).toBe(base.links);
  });

  it("returns the old answer itself when nothing changed, and the new parts when they did", () => {
    expect(keepUnchanged(base, JSON.parse(JSON.stringify(base)))).toBe(base);
    const grown = keepUnchanged(base, { ...base, nodes: [...base.nodes, node("b", "team")] });
    expect(grown.nodes).toHaveLength(2);
    expect(grown.steps).toBe(base.steps);
  });
});
