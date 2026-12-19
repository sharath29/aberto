import { describe, expect, it } from "vitest";
import { linkedinKindOf } from "@/lib/touch-kind";
import type { PathStep } from "@/types";

const t = (n: number, kind: PathStep["kind"], message: PathStep["message"] = null): PathStep => ({ id: `t${n}`, mission_id: "m", kind, title: "t", summary: null, angle: null, detail: null, person: "P", message, at: null, condition: null, draft: null, owner: "agent", done_when: null, parent_id: "c", touch_no: n, approval: null, stop_reason: null, why: "w", state: "scheduled", edited_by: "agent", proposal: null, outcome: null, woken_at: null, created_at: "", updated_at: "" });

describe("what a LinkedIn touch is", () => {
  it("reads the kind a touch says, and otherwise its place: the first LinkedIn touch is the request, later ones are messages", () => {
    const all = [t(1, "linkedin"), t(2, "email"), t(3, "linkedin")];
    expect(linkedinKindOf(all[0], all)).toBe("connect");
    expect(linkedinKindOf(all[2], all)).toBe("message");
    expect(linkedinKindOf(t(3, "linkedin", { body: "x", kind: "connect" }), all)).toBe("connect");
  });
});
