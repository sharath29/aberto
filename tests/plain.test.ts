import { describe, expect, it } from "vitest";
import { plainText, wordCount } from "@/lib/plain";

describe("plainText", () => {
  it("strips markdown the chat should never show", () => {
    expect(plainText("**Why partial**\n- **Known:** big\n  - nested\n\n\n\nEnd")).toBe("Why partial\nKnown: big\nnested\n\nEnd");
    expect(plainText("## Heading\n`code` and __bold__")).toBe("Heading\ncode and bold");
  });
  it("leaves ordinary sentences alone", () => {
    expect(plainText("Stripe is a partial fit. I would start with one pod.")).toBe("Stripe is a partial fit. I would start with one pod.");
  });
});

describe("wordCount", () => {
  it("counts words, not characters", () => {
    expect(wordCount("  one two   three\nfour ")).toBe(4);
    expect(wordCount("")).toBe(0);
  });
});
