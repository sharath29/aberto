import type { Stakeholder } from "@/types";

/** Centre angle (degrees, 0 = right, clockwise in screen space) for each buying role. */
export const ROLE_SECTORS: Record<string, number> = {
  potential_champion: 300,
  economic_buyer: 60,
  technical_evaluator: 180,
  business_user: 240,
  executive_sponsor: 20,
  influencer: 120,
  blocker: 90,
};

const MARGIN_X = 88;
const MARGIN_Y = 96;
/** A node plus its label occupies roughly this box, so neighbours keep clear in x or in y. */
const LABEL_W = 124;
const LABEL_H = 108;
const MISSING_RADIUS = 0.95;
/** Pixels between the account disc centre and any node centre. */
const CENTER_CLEARANCE = 112;

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export const roleKey = (role: string) => role.trim().toLowerCase().replace(/[\s-]+/g, "_");
export const priorityRadius = (p: number) => 0.5 + (Math.min(Math.max(p, 1), 5) - 1) * 0.125;

/** Half-axes of the usable ellipse, so a wide canvas is filled instead of leaving margins. */
export function extents(size: { width: number; height: number }) {
  return { cx: size.width / 2, cy: size.height / 2, rx: size.width / 2 - MARGIN_X, ry: size.height / 2 - MARGIN_Y };
}

export interface LaidOutNode {
  id: string;
  x: number;
  y: number;
  prevX: number | null;
  prevY: number | null;
  angle: number;
  radius: number;
}

export function layoutNodes(stakeholders: Stakeholder[], size: { width: number; height: number }): LaidOutNode[] {
  const { cx, cy, rx, ry } = extents(size);
  const toXY = (angleDeg: number, f: number) => ({ x: cx + f * rx * Math.cos((angleDeg * Math.PI) / 180), y: cy + f * ry * Math.sin((angleDeg * Math.PI) / 180) });

  const ordered = [...stakeholders].sort((a, b) => a.id.localeCompare(b.id));
  const pts = ordered.map((s) => {
    const base = ROLE_SECTORS[roleKey(s.role_hypothesis)] ?? hash01(`role:${s.role_hypothesis}`) * 360;
    const angle = base + (hash01(s.id) - 0.5) * 28;
    const frac = s.is_missing_role ? MISSING_RADIUS : priorityRadius(s.priority);
    return { s, angle, ...toXY(angle, frac) };
  });

  const minU = Math.max(0.3, CENTER_CLEARANCE / Math.min(rx, ry));
  for (let iter = 0; iter < 80; iter++) {
    let moved = false;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i];
        const b = pts[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const needX = LABEL_W - Math.abs(dx);
        const needY = LABEL_H - Math.abs(dy);
        if (needX <= 0 || needY <= 0) continue;
        // Separate along whichever axis needs the smaller move.
        if (needX < needY) {
          const sx = (dx >= 0 ? 1 : -1) * (needX / 2 + 0.5);
          a.x -= sx;
          b.x += sx;
        } else {
          const sy = (dy >= 0 ? 1 : -1) * (needY / 2 + 0.5);
          a.y -= sy;
          b.y += sy;
        }
        moved = true;
      }
    }
    for (const p of pts) {
      const nx = (p.x - cx) / rx;
      const ny = (p.y - cy) / ry;
      const u = Math.hypot(nx, ny) || 1;
      const clamped = Math.min(Math.max(u, minU), 1);
      p.x = cx + (nx / u) * clamped * rx;
      p.y = cy + (ny / u) * clamped * ry;
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < CENTER_CLEARANCE) {
        const ux = d > 0.001 ? (p.x - cx) / d : 1;
        const uy = d > 0.001 ? (p.y - cy) / d : 0;
        p.x = cx + ux * CENTER_CLEARANCE;
        p.y = cy + uy * CENTER_CLEARANCE;
      }
    }
    if (!moved) break;
  }

  const byId = new Map(
    pts.map((p) => {
      const prev = p.s.prev_priority !== null && p.s.prev_priority !== p.s.priority && !p.s.is_missing_role ? toXY(p.angle, priorityRadius(p.s.prev_priority)) : null;
      const node: LaidOutNode = { id: p.s.id, x: p.x, y: p.y, prevX: prev?.x ?? null, prevY: prev?.y ?? null, angle: p.angle, radius: Math.hypot(p.x - cx, p.y - cy) };
      return [p.s.id, node];
    }),
  );
  return stakeholders.map((s) => byId.get(s.id)!);
}
