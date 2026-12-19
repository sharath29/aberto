export const humanize = (s: string) => {
  const t = s.replace(/_/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const PRIORITY_WORDS: Record<number, string> = { 1: "approach first", 2: "approach soon", 3: "consider", 4: "later", 5: "hold" };

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

const EMAIL_STATUS: Record<string, string> = {
  DELIVERABLE: "deliverable",
  HIGH_PROBABILITY: "high probability",
  CATCH_ALL: "catch-all domain, unconfirmed",
};
export const emailStatusWords = (status: string | null) => (status ? EMAIL_STATUS[status.toUpperCase()] ?? status.toLowerCase().replace(/_/g, " ") : "");
