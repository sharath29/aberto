import { describe, expect, it } from "vitest";
import { extents, layoutNodes } from "@/lib/constellation-layout";
import type { Stakeholder } from "@/types";

const SIZE = { width: 640, height: 640 };
const roles = ["potential_champion", "economic_buyer", "technical_evaluator", "business_user", "executive_sponsor", "influencer", "blocker"];
const s = (i: number, over: Partial<Stakeholder> = {}): Stakeholder => ({
  id: `id-${i}`, mission_id: "m", name: `Person ${i}`, title: "t", role_hypothesis: roles[i % roles.length], evidence: [], confidence: "low",
  relationship_status: "identified", is_missing_role: false, priority: (i % 5) + 1, prev_priority: null, profile_url: null, rationale: null, email: null, email_status: null, email_note: null, photo_url: null, updated_at: "", ...over,
});
const center = { x: 320, y: 320 };
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("layoutNodes", () => {
  it("is deterministic", () => {
    const people = Array.from({ length: 8 }, (_, i) => s(i));
    expect(layoutNodes(people, SIZE)).toEqual(layoutNodes(people, SIZE));
  });
  it("puts priority 1 closer to the centre than priority 5", () => {
    const [a, b] = layoutNodes([s(0, { priority: 1 }), s(1, { priority: 5 })], SIZE);
    expect(dist(a, center)).toBeLessThan(dist(b, center));
  });
  it("keeps ten nodes at least 36px apart, including several in one role and priority", () => {
    const people = [...Array.from({ length: 7 }, (_, i) => s(i)), s(7, { role_hypothesis: "potential_champion", priority: 1 }), s(8, { role_hypothesis: "potential_champion", priority: 1 }), s(9, { role_hypothesis: "potential_champion", priority: 1 })];
    const nodes = layoutNodes(people, SIZE);
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) expect(dist(nodes[i], nodes[j])).toBeGreaterThanOrEqual(36);
  });
  it("places a missing role at the rim", () => {
    const [a, b] = layoutNodes([s(0, { priority: 1 }), s(1, { is_missing_role: true, name: "Not found yet" })], SIZE);
    expect(dist(b, center)).toBeGreaterThan(dist(a, center));
    const { rx, ry } = extents(SIZE);
    expect(dist(b, center)).toBeGreaterThan(0.85 * Math.min(rx, ry));
  });
  it("keeps every node inside the canvas", () => {
    for (const n of layoutNodes(Array.from({ length: 12 }, (_, i) => s(i)), SIZE)) {
      expect(n.x).toBeGreaterThan(0);
      expect(n.x).toBeLessThan(640);
      expect(n.y).toBeGreaterThan(0);
      expect(n.y).toBeLessThan(640);
    }
  });
  it("gives a previous position only when the priority changed", () => {
    const [moved, still] = layoutNodes([s(0, { priority: 1, prev_priority: 4 }), s(1, { priority: 2, prev_priority: null })], SIZE);
    expect(moved.prevX).not.toBeNull();
    expect(still.prevX).toBeNull();
  });
  it("keeps every node clear of the account disc, even on a short, wide canvas", () => {
    const wide = { width: 760, height: 420 };
    const c = { x: 380, y: 210 };
    for (const role of ["blocker", "influencer", "business_user", "potential_champion"]) {
      const [n] = layoutNodes([s(0, { priority: 1, role_hypothesis: role })], wide);
      expect(Math.hypot(n.x - c.x, n.y - c.y)).toBeGreaterThanOrEqual(70);
    }
  });
  it("handles an empty group", () => {
    expect(layoutNodes([], SIZE)).toEqual([]);
  });
});

import { fmtDay, fmtWhen, toDateInput } from "@/lib/dates";

describe("dates set by day alone", () => {
  it("read as the same calendar day in every timezone", () => {
    const iso = "2026-10-28T09:00:00.000Z";
    for (const tz of ["Pacific/Honolulu", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"]) {
      const prev = process.env.TZ;
      process.env.TZ = tz;
      expect([fmtDay(iso), fmtWhen(iso), toDateInput(iso)]).toEqual(["Oct 28", "Oct 28", "2026-10-28"]);
      process.env.TZ = prev;
    }
  });
});

import { onlyIf } from "@/lib/dates";

describe("a condition, however Aberto wrote it", () => {
  it("reads as one phrase", () => {
    expect(onlyIf("if she accepts the note")).toBe("only if she accepts the note");
    expect(onlyIf("only if Priya replies")).toBe("only if Priya replies");
    expect(onlyIf("Priya replies")).toBe("only if Priya replies");
  });
});
