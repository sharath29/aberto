import type { CSSProperties } from "react";
import type { GraphNode, GraphNodeType } from "@/graph/types";
import { GRAPH_COLORS, NODE_KINDS, nodeStyle } from "./graph-style";

const sample = (type: GraphNodeType, over: Partial<GraphNode> = {}): GraphNode => ({ id: type, label: type, type, subtitle: null, summary: null, role: null, champion: false, possibleBlocker: false, isNew: false, createdAt: "", ...over });

/** A small circle drawn exactly as the canvas draws that node: fill, outline, dash and glow come from nodeStyle. */
export function NodeSwatch({ node, inferred = false, size = 12 }: { node: GraphNode; inferred?: boolean; size?: number }) {
  const s = nodeStyle(node, inferred);
  const style: CSSProperties = {
    width: size,
    height: size,
    background: s.fill,
    border: s.strokeWidth > 0 ? `${Math.min(2, s.strokeWidth)}px ${s.dash ? "dashed" : "solid"} ${s.stroke}` : undefined,
    boxShadow: s.halo ? `0 0 0 2px ${s.halo}66` : undefined,
  };
  return <span aria-hidden="true" className="box-border inline-block shrink-0 rounded-full" style={style} />;
}

/**
 * What the colours, lines and rings on the graph mean. `types` lists the kinds of node on screen, so the legend names only what
 * is drawn (the card shows no teams or topics). `onDark` is for the legend that sits inside the dark canvas.
 */
export function GraphLegend({ onDark = false, types }: { onDark?: boolean; types?: GraphNodeType[] }) {
  const shown = NODE_KINDS.filter((k) => !types || types.includes(k.type));
  const item = "flex items-center gap-1.5";
  return (
    <div className={`flex flex-col gap-1.5 text-xs ${onDark ? "text-[#c9c7d9]" : "text-muted"}`}>
      <ul aria-label="Kinds of node" className="flex flex-wrap gap-x-3.5 gap-y-1">
        {shown.map((k) => (
          <li key={k.type} className={item}>
            <NodeSwatch node={sample(k.type)} />
            {k.label}
          </li>
        ))}
      </ul>
      <ul aria-label="Lines and rings" className="flex flex-wrap gap-x-3.5 gap-y-1">
        <li className={item}><span aria-hidden="true" className="w-[18px] border-t-[1.5px] border-solid" style={{ borderColor: GRAPH_COLORS.known }} />Known</li>
        <li className={item}><span aria-hidden="true" className="w-[18px] border-t-[1.5px] border-dashed" style={{ borderColor: GRAPH_COLORS.inferred }} />Inferred</li>
        <li className={item}><NodeSwatch node={sample("person", { champion: true })} />Champion</li>
        <li className={item}><NodeSwatch node={sample("person", { possibleBlocker: true })} />Possible blocker</li>
        <li className={item}><NodeSwatch node={sample("person")} inferred />Only guessed</li>
      </ul>
    </div>
  );
}
