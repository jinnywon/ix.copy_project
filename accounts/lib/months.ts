// Calendar-month helpers (pure, unit tested).

/** "2024-02" -> { y: 2024, m: 2, lastDay: 29 } — the whole month, 1st to its last day. */
export function monthRange(month: string): { y: number; m: number; lastDay: number } {
  const [y, m] = month.split("-").map(Number);
  return { y, m, lastDay: new Date(Date.UTC(y, m, 0)).getUTCDate() };
}

/**
 * Months to show, newest first: `count` completed months ending last month,
 * preceded by the current (unfinished) month when `includeCurrent` is set.
 * Each month always covers the 1st to its last day (28/29/30/31).
 */
export function recentMonths(today: string, count: number, includeCurrent = false): string[] {
  let [y, m] = today.slice(0, 7).split("-").map(Number);
  const out: string[] = [];
  if (includeCurrent) out.push(`${y}-${String(m).padStart(2, "0")}`);
  m--;
  if (m === 0) { m = 12; y--; }
  for (let i = 0; i < count; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m--;
    if (m === 0) { m = 12; y--; }
  }
  return out;
}


/** Every month from `start` to `end` inclusive (YYYY-MM), oldest first; empty if start > end. */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.split("-").map(Number);
  const [ey, em] = end.split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m === 13) { m = 1; y++; }
  }
  return out;
}

/** The month before `month` (YYYY-MM). */
export function previousMonth(month: string): string {
  let [y, m] = month.split("-").map(Number);
  m--;
  if (m === 0) { m = 12; y--; }
  return `${y}-${String(m).padStart(2, "0")}`;
}

/** Hour (Sydney) from which a month's figures are recorded on its record day. */
export const RECORD_HOUR = 7;

/** The day repeating invoices run: the 30th (February: its last day) — new repeating invoices start then. */
export function repeatingRunDate(month: string): string {
  return `${month}-${String(Math.min(30, monthRange(month).lastDay)).padStart(2, "0")}`;
}

/**
 * The day a month's figures are recorded: the 1st of the next month, from 07:00 Sydney (owner, 1 Oct 2026 — "on the
 * 1st of every month, do the month before"; was the 30th). The month's repeating invoices have run by then.
 */
export function recordDate(month: string): string {
  let [y, m] = month.split("-").map(Number);
  m++;
  if (m === 13) { m = 1; y++; }
  return `${y}-${String(m).padStart(2, "0")}-01`;
}

/** The newest month whose record time has come, given Sydney's date and hour. */
export function latestRecordableMonth(today: string, hour: number): string {
  const last = previousMonth(today.slice(0, 7));
  return today > recordDate(last) || hour >= RECORD_HOUR ? last : previousMonth(last);
}

/** Whole days from `a` to `b` (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}
