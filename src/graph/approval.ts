/**
 * Whether a chat message only approves what Aberto suggested ("Yes, go with your suggestion.", "ok, thanks"). It says nothing about
 * the account, so the graph leaves it out instead of drawing a conversation that joins nothing.
 */
export function isBareApproval(text: string): boolean {
  const words = text.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; ) {
    const phrase = APPROVALS.find((p) => p.every((w, j) => words[i + j] === w));
    if (!phrase) return false;
    i += phrase.length;
  }
  return true;
}
// Longest first, so "go with your suggestion" is tried before "go with that".
const APPROVALS = [
  "go with aberto's suggestion", "go with your suggestion", "go with that", "sounds good", "looks good", "go ahead", "do it", "do that", "thank you",
  "yes", "yep", "yeah", "yup", "ok", "okay", "sure", "agreed", "approved", "fine", "perfect", "great", "thanks", "please", "lgtm",
]
  .map((p) => p.split(" "))
  .sort((a, b) => b.length - a.length);
