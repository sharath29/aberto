"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ForceGraphMethods } from "react-force-graph-2d";
import type { GraphLink, GraphNode } from "@/graph/types";
import { useReducedMotionSafe } from "@/lib/motion";
import { clip, compactMark, factsText, GRAPH_COLORS, isInferredNode, linkStyle, namedInCard, neighbourhood, newIsNews, nodeCaption, nodeRadius, nodeStyle, relationLabel, splitLabel, withAlpha } from "./graph-style";

type Methods = ForceGraphMethods | undefined;

// The library draws on a canvas and needs window, so it loads in the browser only. next/dynamic does not pass a ref on to the
// component it loads, so the ref travels under another name and is attached inside.
const ForceGraph = dynamic(
  async () => {
    const { default: Lib } = await import("react-force-graph-2d");
    const Inner = ({ graphRef, ...props }: { graphRef: React.MutableRefObject<Methods> } & Record<string, unknown>) => <Lib ref={graphRef as never} {...(props as object)} />;
    return Inner;
  },
  { ssr: false, loading: () => null },
);

/** A node as the force layout holds it. The layout writes x, y and the velocity onto it, which is why it is reused between refetches. */
interface SimNode extends GraphNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number;
  fy?: number;
  /** Library reads this to size arrowheads and the hover area: radius squared with nodeRelSize 1. */
  val: number;
  radius: number;
  inferred: boolean;
  /** Set while drawing: the name fitted inside the circle (big view only), so it needs no label under the node. */
  nameInside?: boolean;
}

interface SimLink extends Omit<GraphLink, "source" | "target"> {
  // The library swaps these ids for the node objects once it has laid the graph out.
  source: string | SimNode;
  target: string | SimNode;
}

export interface GraphCanvasProps {
  nodes: GraphNode[];
  /** Links to draw: the caller has already left out replaced ones and anything the filters hide. */
  links: GraphLink[];
  /** Compact is the small card: initials inside, names under. Otherwise the big view: names inside, relation labels on links. */
  compact?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  label: string;
  /**
   * While the timeline replays: the nodes and links out so far, and the ones the current step brought. Everything stays in the
   * layout (so nothing moves as the graph fills in); what is not out yet is simply not drawn. Null shows the whole graph.
   */
  reveal?: { nodes: Set<string>; links: Set<string>; fresh: Set<string> } | null;
}

/** How long a node or link takes to come in during the replay. */
const GROW_MS = 420;
/** Grows past full size and settles back, so a new node reads as arriving. */
const easeOutBack = (p: number) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2;

type Moving = { x?: number; y?: number; vx?: number; vy?: number; radius?: number };

/**
 * A light pull toward the middle. Without it, a node joined to nothing (a topic no fact reaches yet) is pushed away by the others
 * until it sits far off, and fitting the view to it shrinks the rest of the graph into a corner.
 */
function gravity(strength: number, aspect: number) {
  let nodes: Moving[] = [];
  // Pulled harder up and down than sideways, by the canvas's own proportions, so the graph spreads to fill a wide canvas.
  const sx = strength / Math.sqrt(aspect);
  const sy = strength * Math.sqrt(aspect);
  const force = (alpha: number) => {
    for (const n of nodes) {
      n.vx = (n.vx ?? 0) - (n.x ?? 0) * sx * alpha;
      n.vy = (n.vy ?? 0) - (n.y ?? 0) * sy * alpha;
    }
  };
  force.initialize = (all: Moving[]) => {
    nodes = all;
  };
  return force;
}

/** Keeps circles from sitting on each other, with a gap of `pad` between them. A few dozen nodes, so every pair is checked. */
function collide(pad: number) {
  let nodes: Moving[] = [];
  const force = () => {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = (b.x ?? 0) + (b.vx ?? 0) - (a.x ?? 0) - (a.vx ?? 0);
        let dy = (b.y ?? 0) + (b.vy ?? 0) - (a.y ?? 0) - (a.vy ?? 0);
        const min = (a.radius ?? 0) + (b.radius ?? 0) + pad;
        let d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        if (d2 === 0) {
          dx = (i - j) * 0.01 || 0.01;
          dy = 0.01;
          d2 = dx * dx + dy * dy;
        }
        const d = Math.sqrt(d2);
        const k = ((min - d) / d) * 0.35;
        a.vx = (a.vx ?? 0) - dx * k;
        a.vy = (a.vy ?? 0) - dy * k;
        b.vx = (b.vx ?? 0) + dx * k;
        b.vy = (b.vy ?? 0) + dy * k;
      }
    }
  };
  force.initialize = (all: Moving[]) => {
    nodes = all;
  };
  return force;
}

/** One node: its halo, circle and outline, a ring when selected, and the initials (card) or name (big view) inside it. */
function drawNode(n: SimNode, ctx: CanvasRenderingContext2D, scale: number, compact: boolean, selected: boolean): void {
  const x = n.x!;
  const y = n.y!;
  const style = nodeStyle(n, n.inferred);
  const r = n.radius;
  if (style.halo) {
    const alpha = ctx.globalAlpha;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.28, 0, 2 * Math.PI);
    ctx.strokeStyle = style.halo;
    ctx.globalAlpha = alpha * 0.45;
    ctx.lineWidth = r * 0.4;
    ctx.stroke();
    ctx.globalAlpha = alpha;
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.fillStyle = style.fill;
  ctx.fill();
  if (style.strokeWidth > 0) {
    ctx.setLineDash(style.dash ?? []);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.strokeWidth;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (selected) {
    ctx.beginPath();
    ctx.arc(x, y, r + (style.halo ? r * 0.55 : 4), 0, 2 * Math.PI);
    ctx.strokeStyle = GRAPH_COLORS.ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (compact) {
    const mark = compactMark(n);
    if (mark) {
      ctx.font = `600 ${r * 0.8}px ${FONT}`;
      ctx.fillStyle = style.text;
      ctx.fillText(mark, x, y);
    }
    return;
  }

  // The big view writes a name inside its circle when it stays readable there; a longer one is drawn beside the node by paintLabels.
  const lines = splitLabel(n.label);
  let font = r * 0.42;
  ctx.font = `600 ${font}px ${FONT}`;
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
  if (widest > r * 1.7) font *= (r * 1.7) / widest;
  // Inside only while it reads on screen at this zoom (zooming in brings names back inside their circles).
  n.nameInside = font >= r * 0.3 && font * scale >= 9;
  if (n.nameInside) {
    ctx.font = `600 ${font}px ${FONT}`;
    ctx.fillStyle = style.text;
    lines.forEach((line, i) => ctx.fillText(line, x, y + (i - (lines.length - 1) / 2) * font * 1.15));
  }
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const FONT = "Geist, ui-sans-serif, system-ui, sans-serif";
const NO_DATA = { nodes: [], links: [] };
/** Which names win a place when they would overlap: champions and blockers, then people, the company, and the rest. */
const LABEL_RANK: Record<GraphNode["type"], number> = { person: 1, company: 2, you: 3, team: 4, topic: 5, conversation: 6 };

/**
 * The knowledge graph drawn on a dark rounded canvas. It fills its container, keeps each node where it was when the data
 * changes (so the graph grows instead of jumping) and stays still for people who asked for less motion. Names are drawn after
 * the nodes, most important first, and a name that would land on another name or on a node is left out (hovering a node, or
 * selecting it, always shows its name).
 */
export function GraphCanvas({ nodes, links, compact = false, selectedId = null, onSelect, label, reveal = null }: GraphCanvasProps) {
  const { reduce } = useReducedMotionSafe();
  const box = useRef<HTMLDivElement>(null);
  const fg = useRef<Methods>(undefined);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const registry = useRef(new Map<string, SimNode>());
  // Whether this canvas has been fitted to its graph yet. The first fit is instant; later ones (new data, filters) glide.
  const fittedOnce = useRef(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  // The graph is handed to the library only once its forces are set, so the layout it settles before the first frame
  // (warmupTicks) is the one that stays, not one made with the library's defaults and then pulled apart.
  const [forcesSet, setForcesSet] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ width: Math.floor(el.clientWidth), height: Math.floor(el.clientHeight) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // New nodes start beside a neighbour that is already placed, so they join the layout instead of flying in from the middle.
  const data = useMemo(() => {
    const known = registry.current;
    const keep = new Set<string>();
    const simNodes: SimNode[] = nodes.map((n) => {
      keep.add(n.id);
      const radius = nodeRadius(n, compact);
      const fields = { ...n, radius, val: radius * radius, inferred: isInferredNode(n, links) };
      const old = known.get(n.id);
      if (old) return Object.assign(old, fields);
      const created: SimNode = { ...fields };
      const mate = links.find((l) => (l.source === n.id && known.has(l.target)) || (l.target === n.id && known.has(l.source)));
      const anchor = mate ? known.get(mate.source === n.id ? mate.target : mate.source) : undefined;
      if (anchor?.x !== undefined && anchor.y !== undefined) {
        created.x = anchor.x + (Math.random() - 0.5) * 30;
        created.y = anchor.y + (Math.random() - 0.5) * 30;
      }
      known.set(n.id, created);
      return created;
    });
    for (const id of [...known.keys()]) if (!keep.has(id)) known.delete(id);
    const simLinks: SimLink[] = links.map((l) => ({ ...l }));
    return { nodes: simNodes, links: simLinks };
  }, [nodes, links, compact]);

  // Spacing between nodes: tighter in the small card. The library loads after the first render, so wait for its handle.
  const ready = size.width > 0 && size.height > 0;
  // The canvas's proportions, in quarter steps between 1 and 3, so a resize of a few pixels does not stir the layout.
  const aspect = ready ? Math.min(3, Math.max(1, Math.round((size.width / size.height) * 4) / 4)) : 1;
  useEffect(() => {
    if (!ready) return;
    let raf = 0;
    const apply = () => {
      const g = fg.current;
      if (!g) {
        raf = requestAnimationFrame(apply);
        return;
      }
      (g.d3Force("charge") as { strength?: (v: number) => void } | undefined)?.strength?.(compact ? -160 : -340);
      (g.d3Force("link") as { distance?: (v: number) => void } | undefined)?.distance?.(compact ? 56 : 130);
      g.d3Force("gravity", gravity(compact ? 0.06 : 0.03, aspect));
      // The big view leaves room between circles for the names drawn under them.
      g.d3Force("collide", collide(compact ? 14 : 22));
      g.d3ReheatSimulation();
      setForcesSet(true);
    };
    apply();
    return () => cancelAnimationFrame(raf);
  }, [compact, ready, aspect]);

  const showNew = useMemo(() => newIsNews(nodes), [nodes]);

  // The padding leaves room for the names drawn under the nodes, which zoomToFit does not count.
  const pad = compact ? 30 : 56;
  // The library opens zoomed in by the node count, and the layout is not done yet. So the view is fitted on the first tick after
  // the settled warm-up, before that frame is painted, and the small drift that follows is corrected when the layout stops.
  // What the library is drawing: nothing until the forces are set. A fit only counts once there are nodes to fit, since the
  // library also ticks while it holds the empty graph.
  const shown = forcesSet ? data : NO_DATA;
  const hasNodes = shown.nodes.length > 0;
  const fitFirst = useCallback(() => {
    if (fittedOnce.current || !hasNodes) return;
    fittedOnce.current = true;
    fg.current?.zoomToFit(0, pad);
  }, [pad, hasNodes]);
  const fit = useCallback(() => {
    if (!hasNodes) return;
    fg.current?.zoomToFit(reduce || !fittedOnce.current ? 0 : 400, pad);
    fittedOnce.current = true;
  }, [pad, reduce, hasNodes]);

  // The node in focus and the ones joined to it. Everything else is dimmed while a node is selected.
  const focusIds = useMemo(() => neighbourhood(selectedId, links), [selectedId, links]);
  const endId = (end: string | SimNode) => (typeof end === "string" ? end : end.id);
  const touchesSelected = useCallback((l: SimLink) => !!selectedId && (endId(l.source) === selectedId || endId(l.target) === selectedId), [selectedId]);
  // The replay: when each node or link came out, so it can grow in, and what was out before, to tell what is new.
  const appeared = useRef(new Map<string, number>());
  const lastOut = useRef<Set<string> | null>(null);
  // The canvas normally stops drawing once the layout rests; it keeps drawing while the replay runs and while things grow in.
  const [growing, setGrowing] = useState(false);
  const growTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(growTimer.current), []);
  useLayoutEffect(() => {
    const now = performance.now();
    const out = reveal ? new Set([...reveal.nodes, ...reveal.links]) : null;
    const before = lastOut.current;
    lastOut.current = out;
    if (out === before || (!out && !before)) return;
    // Opening the replay clears the canvas, so its first step grows in too; closing it brings in whatever was still out.
    const was = before ?? new Set<string>();
    const outNow = out ?? new Set([...data.nodes.map((n) => n.id), ...data.links.map((l) => l.id)]);
    for (const id of outNow) if (!was.has(id)) appeared.current.set(id, now);
    setGrowing(true);
    clearTimeout(growTimer.current);
    growTimer.current = setTimeout(() => setGrowing(false), GROW_MS + 80);
  }, [reveal, data]);
  // 0 to 1 while a node or link grows in; 1 once it is in (or always, with reduced motion).
  const grown = useCallback((id: string) => {
    const t = appeared.current.get(id);
    if (t === undefined) return 1;
    const p = reduce ? 1 : (performance.now() - t) / GROW_MS;
    if (p >= 1) appeared.current.delete(id);
    return Math.min(1, Math.max(0, p));
  }, [reduce]);
  const nodeVisible = useCallback((raw: object) => !reveal || reveal.nodes.has((raw as SimNode).id), [reveal]);
  const linkVisible = useCallback((raw: object) => !reveal || reveal.links.has((raw as SimLink).id), [reveal]);

  const linkColor = useCallback((raw: object) => {
    const l = raw as SimLink;
    const color = linkStyle(l).color;
    const alpha = (focusIds && !touchesSelected(l) ? 0.1 : 1) * grown(l.id);
    return alpha < 1 ? withAlpha(color, alpha) : color;
  }, [focusIds, touchesSelected, grown]);
  const linkWidth = useCallback((raw: object) => {
    const l = raw as SimLink;
    return linkStyle(l).width * (touchesSelected(l) ? 1.8 : 1);
  }, [touchesSelected]);

  // While a node is selected, everything not joined to it is drawn faint, so its own connections stand out.
  const paintNode = useCallback(
    (raw: object, ctx: CanvasRenderingContext2D, scale: number) => {
      const n = raw as SimNode;
      if (n.x === undefined || n.y === undefined) return;
      ctx.save();
      if (focusIds && !focusIds.has(n.id)) ctx.globalAlpha = 0.16;
      const p = grown(n.id);
      if (p < 1) {
        const k = Math.max(0.01, easeOutBack(p));
        ctx.globalAlpha *= Math.min(1, p * 1.8);
        ctx.translate(n.x, n.y);
        ctx.scale(k, k);
        ctx.translate(-n.x, -n.y);
      }
      drawNode(n, ctx, scale, compact, n.id === selectedId);
      // What the current step of the replay brought gets a light ring while that step is up.
      if (reveal?.fresh.has(n.id)) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius + Math.max(6, n.radius * 0.6), 0, 2 * Math.PI);
        ctx.strokeStyle = GRAPH_COLORS.lavender;
        ctx.globalAlpha *= 0.85;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    },
    [focusIds, compact, selectedId, grown, reveal],
  );

  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const l of links) {
      d.set(l.source, (d.get(l.source) ?? 0) + 1);
      d.set(l.target, (d.get(l.target) ?? 0) + 1);
    }
    return d;
  }, [links]);

  // Names under nodes and captions over them, drawn once every node is down. Each takes a place only if it lands clear of the names
  // already placed and of other nodes; at a steady size on screen however far the view is zoomed.
  const paintLabels = useCallback(
    (ctx: CanvasRenderingContext2D, scale: number) => {
      const placed = data.nodes.filter((n) => n.x !== undefined && n.y !== undefined && (!reveal || reveal.nodes.has(n.id)));
      const circles = placed.map((n) => ({ id: n.id, box: { x0: n.x! - n.radius, y0: n.y! - n.radius, x1: n.x! + n.radius, y1: n.y! + n.radius } }));
      // The selected or hovered node, and "you", are always named, wherever that lands.
      const forced = (n: SimNode) => n.id === selectedId || n.id === hoverId || n.type === "you";
      // In the card the one company is the account itself, which anchors the picture, so its name goes first. With a node selected,
      // its neighbours come next and the faint rest go unnamed.
      const rank = (n: SimNode) =>
        forced(n) ? 0 : reveal?.fresh.has(n.id) ? 0.05 : focusIds?.has(n.id) ? 0.1 : compact && n.type === "company" ? 0.25 : n.champion || n.possibleBlocker ? 0.5 : LABEL_RANK[n.type];
      const order = [...placed].filter((n) => !focusIds || focusIds.has(n.id) || n.type === "you").sort((a, b) => rank(a) - rank(b) || (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));
      const taken: Box[] = [];
      const px = (compact ? 9 : 10) / scale;
      const pad = 2 / scale;
      // The part of the graph on screen: a name that would run past the canvas edge tries another spot.
      const g = fg.current;
      const tl = g?.screen2GraphCoords(0, 0);
      const br = g?.screen2GraphCoords(size.width, size.height);
      const inView = (b: Box) => !tl || !br || (b.x0 >= tl.x + pad * 2 && b.x1 <= br.x - pad * 2 && b.y0 >= tl.y + pad * 2 && b.y1 <= br.y - pad * 2);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      type Spot = "below" | "above" | "right" | "left";
      // Tries each spot in turn and draws the text at the first one that is clear. A forced name takes its first spot regardless.
      const put = (n: SimNode, text: string, spots: Spot[], weight: number, color: string): void => {
        ctx.font = `${weight} ${px}px ${FONT}`;
        const w = ctx.measureText(text).width;
        const r = n.radius;
        for (const [i, spot] of spots.entries()) {
          const cy = spot === "below" ? n.y! + r + px * 0.95 : spot === "above" ? n.y! - r - px * 1.1 : n.y!;
          const cx = spot === "right" ? n.x! + r + pad * 2 + w / 2 : spot === "left" ? n.x! - r - pad * 2 - w / 2 : n.x!;
          const box = { x0: cx - w / 2 - pad, y0: cy - px / 2 - pad, x1: cx + w / 2 + pad, y1: cy + px / 2 + pad };
          const clear = inView(box) && !taken.some((t) => overlaps(t, box)) && !circles.some((c) => c.id !== n.id && overlaps(c.box, box));
          if (!clear && !(forced(n) && i === 0)) continue;
          taken.push(box);
          ctx.lineWidth = px * 0.35;
          ctx.strokeStyle = GRAPH_COLORS.canvas;
          ctx.fillStyle = color;
          ctx.strokeText(text, cx, cy);
          ctx.fillText(text, cx, cy);
          return;
        }
      };
      for (const n of order) {
        if (!compact) {
          const caption = nodeCaption(n, showNew);
          if (caption) put(n, caption, ["above"], 600, n.possibleBlocker ? GRAPH_COLORS.blocker : GRAPH_COLORS.ink);
        }
        const named = compact ? namedInCard(n) || forced(n) : !n.nameInside;
        if (named) put(n, clip(n.label, compact && !forced(n) ? 18 : 32), ["below", "above", "right", "left"], 500, GRAPH_COLORS.label);
      }
    },
    [data, compact, selectedId, hoverId, showNew, degree, size, focusIds, reveal],
  );

  const paintPointerArea = useCallback((raw: object, color: string, ctx: CanvasRenderingContext2D) => {
    const n = raw as SimNode;
    if (n.x === undefined || n.y === undefined) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(n.x, n.y, n.radius + 3, 0, 2 * Math.PI);
    ctx.fill();
  }, []);

  // The relation reads along the link, right way up, with a dark outline so it stays legible over other lines.
  const paintLink = useCallback((raw: object, ctx: CanvasRenderingContext2D, scale: number) => {
    const l = raw as SimLink;
    if (typeof l.source === "string" || typeof l.target === "string") return;
    // Every relation written out at once is unreadable; they show for the node in focus, or for all once zoomed in.
    const focus = selectedId ?? hoverId;
    if (scale < 1.8 && (!focus || (l.source.id !== focus && l.target.id !== focus))) return;
    const { x: x1, y: y1 } = l.source;
    const { x: x2, y: y2 } = l.target;
    if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return;
    const px = 8.5 / scale;
    let angle = Math.atan2(y2 - y1, x2 - x1);
    if (angle > Math.PI / 2 || angle < -Math.PI / 2) angle += Math.PI;
    ctx.save();
    ctx.translate((x1 + x2) / 2, (y1 + y2) / 2);
    ctx.rotate(angle);
    ctx.font = `500 ${px}px Geist, ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = px * 0.4;
    ctx.strokeStyle = GRAPH_COLORS.canvas;
    ctx.fillStyle = l.basis === "known" ? GRAPH_COLORS.known : GRAPH_COLORS.inferred;
    const text = relationLabel(l.relation);
    ctx.strokeText(text, 0, 0);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }, [selectedId, hoverId]);

  const facts = useMemo(() => factsText(nodes, links), [nodes, links]);

  return (
    <>
      <div ref={box} className="relative size-full overflow-hidden rounded-[inherit]">
        <div className="absolute inset-0" role="img" aria-label={label}>
          {ready ? (
            <ForceGraph
              graphRef={fg}
              width={size.width}
              height={size.height}
              graphData={shown}
              backgroundColor={GRAPH_COLORS.canvas}
              nodeRelSize={1}
              nodeVal="val"
              nodeLabel={() => ""}
              nodeCanvasObjectMode={() => "replace"}
              nodeCanvasObject={paintNode}
              nodeVisibility={nodeVisible}
              linkVisibility={linkVisible}
              autoPauseRedraw={!reveal && !growing}
              nodePointerAreaPaint={paintPointerArea}
              linkColor={linkColor}
              linkWidth={linkWidth}
              linkLineDash={(l: object) => linkStyle(l as SimLink).dash}
              linkDirectionalArrowLength={compact ? 5 : 9}
              linkDirectionalArrowRelPos={1}
              linkDirectionalArrowColor={linkColor}
              linkCanvasObjectMode={() => (compact ? undefined : "after")}
              linkCanvasObject={paintLink}
              onRenderFramePost={paintLabels}
              onNodeHover={(n: object | null) => setHoverId(n ? (n as SimNode).id : null)}
              warmupTicks={reduce ? 300 : 160}
              cooldownTime={reduce ? 0 : 2500}
              onEngineTick={fitFirst}
              onEngineStop={fit}
              enableZoomInteraction={!compact}
              enablePanInteraction={!compact}
              enableNodeDrag={!compact}
              onNodeClick={(n: object) => onSelect?.((n as SimNode).id)}
              onBackgroundClick={() => onSelect?.(null)}
            />
          ) : null}
        </div>
      </div>
      <ul className="sr-only" aria-label="Facts on the graph">
        {facts.map((f, i) => <li key={i}>{f}</li>)}
      </ul>
    </>
  );
}
