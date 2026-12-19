const DAY = 86_400_000;
const parse = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00.000Z`);
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const weekend = (ms: number) => [0, 6].includes(new Date(ms).getUTCDay());

/** The date itself if it is a weekday, otherwise the Monday after it. Dates are YYYY-MM-DD. */
export function nextBusinessDay(date: string): string {
  let ms = parse(date);
  while (weekend(ms)) ms += DAY;
  return fmt(ms);
}

/** `n` business days after the first business day on or after `start`. Day 0 is the start itself. */
export function addBusinessDays(start: string, n: number): string {
  let ms = parse(nextBusinessDay(start));
  for (let left = n; left > 0; ) {
    ms += DAY;
    if (!weekend(ms)) left--;
  }
  return fmt(ms);
}

/** Weekdays from `a` to `b`, so that addBusinessDays(a, businessDaysBetween(a, b)) is b when b is a weekday. */
export function businessDaysBetween(a: string, b: string): number {
  let count = 0;
  for (let ms = parse(nextBusinessDay(a)); ms < parse(b); ) {
    ms += DAY;
    if (!weekend(ms)) count++;
  }
  return count;
}
