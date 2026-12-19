/** Lower-case host without protocol, "www." or path: "https://www.Ketch.com/about" becomes "ketch.com". */
export function normalizeDomain(input: string): string {
  return input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0]!;
}

const SUFFIXES = new Set(["inc", "llc", "ltd", "corp", "corporation", "co", "company", "gmbh", "plc"]);

function nameTokens(name: string): string[] {
  const tokens = name.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && SUFFIXES.has(tokens[tokens.length - 1]!)) tokens.pop();
  return tokens;
}

/** True when `candidate` is the same company as `target`, or a longer name starting with the target as a whole word. */
export function companyMatches(candidate: string, target: string): boolean {
  const a = nameTokens(candidate);
  const b = nameTokens(target);
  if (!a.length || !b.length) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (!short.every((t, i) => long[i] === t)) return false;
  return long.length === short.length || long === a; // a longer *candidate* may extend the target; a shorter candidate must be equal
}

/** True when the email's domain is the company's domain or one of its subdomains. */
export function emailMatchesDomain(email: string, domain: string): boolean {
  const host = email.split("@")[1]?.toLowerCase();
  const d = normalizeDomain(domain);
  return !!host && (host === d || host.endsWith(`.${d}`));
}

/** True when two domains are the same company: equal, or one is a subdomain of the other. */
export function sameDomain(a: string, b: string): boolean {
  const x = normalizeDomain(a);
  const y = normalizeDomain(b);
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}
