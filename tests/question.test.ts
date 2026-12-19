import { describe, expect, it } from "vitest";
import { extractQuestion } from "@/lib/question";
import { applyEvent, initialView } from "@/lib/mission-state";
import { buildPath, defaultSelectedKey, needsYouCount } from "@/lib/path-model";
import type { LokiEvent, Mission } from "@/types";

const SAID = "Oct 27 is a placeholder, not a promise. Your playbook says the first email goes out only after Scott has been liked. I'm least sure when you will get to the likes and requests. Question: should I move both first emails to three business days after you confirm they went out? I'd say yes.";

describe("the question Aberto ended with", () => {
  it("is read out of its message, with what it said it would choose", () => {
    expect(extractQuestion(SAID)).toEqual({ question: "should I move both first emails to three business days after you confirm they went out?", suggestion: "I'd say yes.", context: null });
  });
  it("keeps the context Aberto wrote for the question, never the report above it", () => {
    const q = extractQuestion("Recorded your call with Scott and paused his cold cadence.\n\nScott said Max holds the budget, and I do not know which Max he means. Which Max did Scott mean: Maxwell Anderson, the founder, or Max Lee, the VP Sales? I'd guess Maxwell.")!;
    expect(q.context).toBe("Scott said Max holds the budget, and I do not know which Max he means.");
    expect(q.question).toBe("Which Max did Scott mean: Maxwell Anderson, the founder, or Max Lee, the VP Sales?");
    expect(q.suggestion).toBe("I'd guess Maxwell.");
  });
  it("shows no context when the question is not in a paragraph of its own", () => {
    expect(extractQuestion("Recorded your call. Which Max did Scott mean?")!.context).toBeNull();
    expect(extractQuestion("Which of the two?")!.context).toBeNull();
  });
  it("is the last question when there are several, and has no suggestion when Aberto made none", () => {
    expect(extractQuestion("Is it ready? Probably not. Which of the two do you prefer?")).toEqual({ question: "Which of the two do you prefer?", suggestion: null, context: null });
  });
  it("is nothing when the message asks nothing", () => {
    expect(extractQuestion("Nothing changed. I will keep watching.")).toBeNull();
    expect(extractQuestion(null)).toBeNull();
  });
});

describe("the path says what Aberto is waiting for", () => {
  const mission: Mission = { id: "m", company: "Ketch", domain: null, goal: "g", status: "awaiting_seller", thread_id: "m", last_checked_at: null, next_check_at: null, follow_up_at: null, follow_up_note: null, summary: null, created_at: "2026-10-26T09:00:00.000Z" };
  let seq = 0;
  const ev = (type: string, payload: Record<string, unknown>): LokiEvent => ({ seq: ++seq, mission_id: "m", type, payload, is_demo: false, processed_at: null, created_at: "2026-10-26T10:00:00.000Z" });
  const run = (events: LokiEvent[]) => events.reduce(applyEvent, { ...initialView({ mission }), status: "awaiting_seller" as const });

  it("shows the question itself, selects it, and counts it, instead of an unexplained 'waiting for you'", () => {
    const v = run([ev("agent.message", { text: SAID }), ev("run.ended", { state: "awaiting_seller" })]);
    const node = buildPath(v).find((n) => n.kind === "question")!;
    expect(node).toMatchObject({ phase: "now", title: "Aberto has a question for you", detail: "should I move both first emails to three business days after you confirm they went out?" });
    expect(defaultSelectedKey(buildPath(v))).toBe("question");
    expect(needsYouCount(v)).toBe(1);
    expect(buildPath(v).some((n) => n.kind === "here")).toBe(false);
  });

  it("goes away once the seller has answered", () => {
    const v = run([ev("agent.message", { text: SAID }), ev("seller.message", { text: "Yes." })]);
    expect(buildPath(v).some((n) => n.kind === "question")).toBe(false);
    expect(needsYouCount(v)).toBe(0);
  });

  it("shows what the seller was looking at on their message in the chat", () => {
    const v = run([ev("seller.message", { text: "Shorter please", context: { kind: "touch", label: "Email 2 to Priya Nair" } }), ev("seller.message", { text: "Thanks" })]);
    const sent = v.feed.filter((f) => f.kind === "seller");
    expect(sent.map((f) => f.about)).toEqual(["Email 2 to Priya Nair", undefined]);
  });

  it("gives way to a real approval or task when one is waiting, so there is one thing to do first", () => {
    const v = run([ev("agent.message", { text: SAID }), ev("approval.requested", { interruptId: "i1", kind: "approval", summary: "Email to Scott", draft: {}, reason: "r" })]);
    expect(buildPath(v).some((n) => n.kind === "question")).toBe(false);
    expect(needsYouCount(v)).toBe(1);
  });

  it("says what went wrong when Aberto stopped, and what to do", () => {
    const v = run([ev("agent.message", { text: "Working on it." }), ev("run.failed", { message: "model timed out" })]);
    expect(buildPath(v).find((n) => n.kind === "here")!.title).toBe("Aberto stopped: press Wake now to continue");
  });

  it("says Aberto is waiting for a reply in the chat when it finished without asking anything", () => {
    const v = run([ev("agent.message", { text: "Here is where things stand. Nothing needs you." })]);
    expect(buildPath(v).find((n) => n.kind === "here")!.title).toBe("Aberto finished and is waiting for your reply in the chat");
  });
});
