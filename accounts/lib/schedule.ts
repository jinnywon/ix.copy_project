// When the server reads Xero by itself (owner, 22 Oct 2026 — SOR's daily Xero limit was used up by 15-minute reads):
//   Outstanding payments, Accounts tabs, Skipped-payment paid dates  → Mon–Fri 12:00 Sydney, once
//   Invoice Review (repeating invoices, 5 orgs incl. TC)              → every day 12:00 Sydney (owner, 17 Nov 2026)
// In between, a view answers from the saved copy; the page's Refresh reads Xero now. Pure (tested).

export const DAILY_NOON = [12];
export const REVIEW_HOURS = [12];
export const REVIEW_EVERY_DAY = true;

const TZ = "Australia/Sydney";

function parts(t: number) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(t));
  const g = (k: string) => Number(p.find((x) => x.type === k)?.value);
  return { y: g("year"), m: g("month"), d: g("day"), h: g("hour"), mi: g("minute") };
}

/** The instant (ms) of Sydney wall time y-m-d h:00. */
export function sydneyInstant(y: number, m: number, d: number, h: number): number {
  const want = Date.UTC(y, m - 1, d, h);
  let t = want - 10 * 3600_000;
  for (let i = 0; i < 3; i++) {
    const p = parts(t);
    t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
  }
  return t;
}

/** The most recent scheduled read time (Mon–Fri, or every day with `everyDay`, at one of `hours` Sydney) at or before `now`. */
export function lastSlot(hours: number[], now = Date.now(), everyDay = false): number {
  const today = parts(now);
  for (let back = 0; back < 8; back++) {
    const noon = Date.UTC(today.y, today.m - 1, today.d - back, 12);
    const day = new Date(noon);
    const wd = day.getUTCDay();
    if (!everyDay && (wd === 0 || wd === 6)) continue;
    for (const h of [...hours].sort((a, b) => b - a)) {
      const t = sydneyInstant(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h);
      if (t <= now) return t;
    }
  }
  return now - 7 * 86400_000;
}

/** The next scheduled read time after `now`. */
export function nextSlot(hours: number[], now = Date.now(), everyDay = false): number {
  const today = parts(now);
  for (let ahead = 0; ahead < 8; ahead++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + ahead, 12));
    const wd = day.getUTCDay();
    if (!everyDay && (wd === 0 || wd === 6)) continue;
    for (const h of [...hours].sort((a, b) => a - b)) {
      const t = sydneyInstant(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h);
      if (t > now) return t;
    }
  }
  return now + 7 * 86400_000;
}

/** How old a saved copy may be before it is read again: back to the last scheduled time (a copy from before it is due). */
export const freshFor = (hours: number[], now = Date.now(), everyDay = false) => Math.max(60_000, now - lastSlot(hours, now, everyDay));

/** "Wed 22 Oct, 12:00 pm" in Sydney. */
export const whenText = (t: number) =>
  new Date(t).toLocaleString("en-AU", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
