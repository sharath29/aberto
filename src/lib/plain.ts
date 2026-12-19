/** Removes the markdown a chat message should never show: bold, headings, code ticks and list markers. */
export function plainText(text: string): string {
  return text
    .replace(/\*\*|__|`/g, "")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*[-*•][ \t]+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

/** A blank left in a draft, like [Seller name], {{first_name}} or <name>. */
export function findPlaceholder(texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const m = t?.match(/\[[^\]\n]*[A-Za-z][^\]\n]*\]|\{\{[^}\n]*\}\}|<[A-Za-z][^>\n]{0,30}>/);
    if (m) return m[0];
  }
  return null;
}
