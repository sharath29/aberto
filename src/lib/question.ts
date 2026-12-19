export interface AskedQuestion {
  /** The question, as Aberto put it. */
  question: string;
  /** What Aberto said it would choose ("I'd say yes"), when it said so. */
  suggestion: string | null;
  /** The context Aberto wrote for this question, so it can be read without the chat. Null when Aberto gave none. */
  context: string | null;
}

const SUGGESTS = /\b(?:i['’]d|i would|i['’]ll|my (?:recommendation|suggestion) is|i recommend|i suggest)\b[^.?!]*[.?!]?/i;

/**
 * The question Aberto ended its message with, so the path can say what Aberto is waiting for instead of only that it is waiting.
 * Aberto is asked to put the question in its own last paragraph: a sentence or two of context, the question, and the answer it would choose.
 * The context is that paragraph's own opening, never the report above it. A message that is one paragraph has no context to show.
 */
export function extractQuestion(text: string | null | undefined): AskedQuestion | null {
  const paragraphs = (text ?? "").split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  const last = [...paragraphs].reverse().find((p) => p.includes("?"));
  if (!last) return null;
  const sentences = last.match(/[^.?!]+[.?!]+|[^.?!]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const at = sentences.map((s, i) => (s.endsWith("?") ? i : -1)).filter((i) => i >= 0).pop();
  if (at === undefined) return null;
  const question = sentences[at].replace(/^(?:one )?question\s*:\s*/i, "").trim();
  const after = sentences.slice(at + 1).find((s) => SUGGESTS.test(s));
  const context = paragraphs.length > 1 ? sentences.slice(0, at).join(" ").trim() : "";
  return { question, suggestion: after ?? null, context: context || null };
}
