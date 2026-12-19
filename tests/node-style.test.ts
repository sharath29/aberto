import { describe, expect, it } from "vitest";
import { channelOf } from "@/components/room/node-style";
import type { PathNode } from "@/lib/path-model";

const node = (over: Partial<PathNode>): PathNode => ({ key: "k", phase: "ahead", kind: "task", title: "A task", tone: "normal", locked: false, ...over });

describe("which channel logo a row wears", () => {
  it("is the channel of an email or LinkedIn touch", () => {
    expect(channelOf(node({ kind: "email" }))).toBe("email");
    expect(channelOf(node({ kind: "linkedin" }))).toBe("linkedin");
  });
  it("is the one channel of a sequence that uses just one, and none for a sequence that mixes them", () => {
    expect(channelOf(node({ kind: "outreach", channels: ["email"] }))).toBe("email");
    expect(channelOf(node({ kind: "outreach", channels: ["linkedin"] }))).toBe("linkedin");
    expect(channelOf(node({ kind: "outreach", channels: ["linkedin", "email"] }))).toBeNull();
  });
  it("is read from the words of a task or an approval that names its channel", () => {
    expect(channelOf(node({ kind: "task", title: "Warm up Nathan Oliver on LinkedIn" }))).toBe("linkedin");
    expect(channelOf(node({ kind: "approval", title: "Approve: Email to Priya Nair" }))).toBe("email");
    expect(channelOf(node({ kind: "approval", title: "Approve: LinkedIn to Priya Nair" }))).toBe("linkedin");
    expect(channelOf(node({ kind: "task", title: "Get a warm introduction to the CFO" }))).toBeNull();
  });
  it("is none for a loading placeholder", () => {
    expect(channelOf(node({ kind: "email", skeleton: true }))).toBeNull();
  });
});
