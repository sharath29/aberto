const DEFAULT_SLOT = "T09:00:00.000Z";

/** A step set by date alone sits at a default time. It is a calendar date, so it reads the same in every timezone. */
const isCalendarDate = (iso: string) => iso.endsWith(DEFAULT_SLOT);

/** "Oct 28", or "Oct 28, 3:00 PM" when the time is not the default morning slot. */
export function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(isCalendarDate(iso) ? { timeZone: "UTC" } : {}) });
}

export function fmtWhen(iso: string): string {
  if (isCalendarDate(iso)) return fmtDay(iso);
  return `${fmtDay(iso)}, ${new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

/** A condition as Aberto may have written it ("if she replies", "only if she replies") read as one phrase: "only if she replies". */
export function onlyIf(condition: string): string {
  return `only if ${condition.trim().replace(/^(only\s+)?if\s+/i, "")}`;
}

/** Value for an <input type="date">. */
export function toDateInput(iso: string | null): string {
  if (!iso) return "";
  if (isCalendarDate(iso)) return iso.slice(0, 10);
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
