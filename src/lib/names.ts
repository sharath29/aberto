/** Data providers sometimes mask a surname down to an initial ("Kellie J."), which is not enough to identify anyone. */
export function isIncompleteName(name: string): boolean {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length < 2 || /^[A-Za-z]\.?$/.test(parts[parts.length - 1]!);
}
