import { amountOf, fromIdx, idx, isDateOnly, lineDates, monthName, plainDateIssue, ymText, type RepLine, type StarIssue, type Ym } from "./rep-check.ts";

// Repeating check → Review only (owner, 25 Nov 2026). The Monthly report keeps the original star rules (starIssue).
// One warning per line: every problem found on a line is joined into one "why".
//
// Items: regular Cleaning / Gardening lines (ItemCode "Cleaning" / "Gardening") keep the original rules. Any other
// Item (ex, rx, Consumable…, ml, mb, m1, Rubbish …) may have a star or not — a missing star is never a flag — but a
// billed line with an Item that names actual service dates is checked against the invoice month.
// *      service dates in the invoice month; or a billing month (11/2026 or 112026) = the invoice month + the service day(s)
// **     last month's service dates (this month's may be added); no billing month (that is a single * line)
// ***    never approved — always flagged
// Commenced / Terminated: a complete date; flagged when it has passed, is missing or is incomplete (xx/11, 00/11, 11/2026)
// Credit / Refund (negative amount): single *, the affected service date(s) or period, exactly one billing month = this month
// Lines without a star: notes, except date-only lines and the special rules above.
// Placeholder service dates (xx/11, 00/11) are flagged on * / ** lines and on billed non-regular Item lines without a star.
// A date without a year takes the year closest to the invoice month (05/12 on a November invoice = Dec, next month).
// Pure — unit tested (tests/rep-check-review.test.ts).

const MON = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const mon = (i: number) => { const a = fromIdx(i); return `${monthName(a.m)} ${a.y}`; };

/** Regular service Items keep the original rules (ItemCode as written by Xero-Setup: "Cleaning", "Gardening"). */
export const isRegularItem = (code?: string) => /^\s*(cleaning|gardening)\s*$/i.test(code ?? "");
const hasItem = (code?: string) => !!(code ?? "").trim() && (code ?? "").trim() !== ".";

// A date written as part of a note is not a service date: "as of 11/10/2024", "Recently serviced 10/2026",
// "scheduled for 05/12/2026", "Next due 03/2027", "until 30/07/2029", "updated 05/11/2026".
const NOTE_DATE = new RegExp(
  "\\b(?:as\\s+(?:of|from)|since|until|till|effective|updated(?:\\s+on)?|scheduled(?:\\s+(?:for|on))?|" +
    "(?:recent(?:ly)?|last)\\s+(?:serviced?|done|cleaned|visit(?:ed)?)(?:\\s+(?:on|in))?|serviced\\s+(?:on|in)|" +
    "next\\s+(?:due|service|clean\\w*|visit)(?:\\s+(?:on|is|in))?|due(?:\\s+(?:on|in))?)\\s*:?\\s*" +
    "(?:\\d{1,2}\\s*(?:,\\s*\\d{1,2}\\s*)*\\/\\s*\\d{1,2}(?:\\s*\\/\\s*\\d{2,4})?|\\d{1,2}\\s*\\/\\s*\\d{4}|(?:0[1-9]|1[0-2])20\\d{2}|\\d{1,2}\\s+" + MON + "(?:\\s+\\d{4})?|" + MON + "\\s+\\d{4})",
  "gi",
);
const NOT_DATE = /\b24\s*\/\s*7\b|\b\d\s*\/\s*\d{1,2}\s*(?=(?:days?|hours?|hrs?|weeks?|months?|years?|yearly|price|rate|load|shift)\b)/gi;
const MONTH_LIST = /\(\s*\d{1,2}(?:\s*\/\s*\d{1,2}){2,}\s*\)/g; // "(02/05/08/11)" — scheduled service months
const PLACEHOLDER = /(?:^|[^\w.])((?:xx|00)(?:\s*,\s*(?:xx|00|\d{1,2}))*\s*\/\s*\d{1,2}(?:\s*\/\s*\d{2,4})?)/i;
// Billing (application) month: 11/2026 or 112026, not part of a dd/mm/yyyy, not in brackets.
const BILL = /(^|[^\d/])((0?[1-9]|1[0-2])\s*\/\s*(20\d{2})|(0[1-9]|1[0-2])(20\d{2}))(?![\d/])/g;
const PRICE = /\d[\d,]*\.\d{2}\s*\/\s*\d+(?:\.\d+)?/g; // "380.25/1647.73"


// A service period written as a month-and-year range (owner, 9 Dec 2026), e.g. a back charge billed with this month's
// billing month: "October 2025 to September 2026", "Oct 2025 – Sep 2026", "Aug–Oct 2026", "(Aug-Oct 2026)".
// The end needs a year; the start takes the end's year when it has none ("Aug–Oct 2026" = Aug 2026 – Oct 2026).
const PERIOD = new RegExp(`\\b(${MON})\\s*(\\d{4})?\\s*(?:to|through|[-–—])\\s*(${MON})\\s*,?\\s*(\\d{4})\\b`, "gi");
const monthOf = (w: string) => MONTHS.indexOf(w.toLowerCase().slice(0, 3)) + 1;

/** Month-and-year service periods in a line (start and end month). */
export function servicePeriods(text: string): { from: Ym; to: Ym }[] {
  const out: { from: Ym; to: Ym }[] = [];
  for (const r of text.matchAll(PERIOD)) {
    const to = { y: +r[4], m: monthOf(r[3]) };
    const fm = monthOf(r[1]);
    const from = { y: r[2] ? +r[2] : fm > to.m ? to.y - 1 : to.y, m: fm };
    if (idx(from) <= idx(to)) out.push({ from, to });
  }
  return out;
}

const stripBrackets = (s: string) => s.replace(/\([^)]*\)/g, " ");

/**
 * The year of a date written without one: the year that puts it closest to the invoice month (a tie goes to the
 * past). On a November 2026 invoice "05/12" is Dec 2026 (next month), "15/09" Sep 2026; on a January invoice "28/12"
 * is last December. (The original rules read a later month as last year — the Monthly report keeps that.)
 */
export function nearestYear(m: number, inv: Ym): number {
  const ys = [inv.y - 1, inv.y, inv.y + 1];
  const d = (y: number) => Math.abs(y * 12 + m - (inv.y * 12 + inv.m));
  return ys.reduce((best, y) => (d(y) < d(best) ? y : best));
}
/** Writes the year into every dd/mm (and "08,22/10") that has none, so later readers cannot misread it. */
export function withYears(text: string, inv: Ym): string {
  return text.replace(/\b((?:\d{1,2}\s*,\s*)*)(\d{1,2})\s*\/\s*(\d{1,2})\b(?!\s*\/\s*\d)/g, (a, list: string, d: string, m: string) =>
    +d >= 1 && +d <= 31 && +m >= 1 && +m <= 12 ? `${list}${d}/${m}/${nearestYear(+m, inv)}` : a);
}

/** Billing months written outside brackets ("11/2026", "112026"), and the text with them taken out. */
export function billingMonths(text: string): { months: Ym[]; rest: string } {
  const months: Ym[] = [];
  const outside = stripBrackets(text);
  for (const m of outside.matchAll(BILL)) months.push(m[3] ? { y: +m[4], m: +m[3] } : { y: +m[6], m: +m[5] });
  return { months, rest: text.replace(BILL, (_a, pre) => `${pre} `) };
}

/** Service dates written as dates (dd/mm, dd/mm/yyyy, "08,22/10", ranges), notes and billing months left out. */
export function serviceDates(text: string, inv: Ym): Ym[] {
  const s = billingMonths(text.replace(NOTE_DATE, " ")).rest.replace(MONTH_LIST, " ").replace(NOT_DATE, " ").replace(PRICE, " ");
  return lineDates(withYears(s, inv), inv).service; // month-only tokens left here were in brackets (a period), not service days
}

// ---- Commenced / Terminated ----
const START_END = /\b(commenc\w*|terminat\w*)\b\s*(?:as\s+(?:of|from)|from|on|in|at|effective)?\s*:?\s*/i;

/** The date written after Commenced / Terminated: complete, incomplete (xx/11, 00/11, 11/2026, Dec 2026) or missing. */
export function startEndDate(text: string, inv: Ym): { word: string; state: "ok" | "incomplete" | "missing"; at?: Ym; raw?: string } | null {
  const k = START_END.exec(text);
  if (!k) return null;
  const word = /^commenc/i.test(k[1]) ? "Commenced" : "Terminated";
  const s = text.slice(k.index + k[0].length, k.index + k[0].length + 24);
  const yearOf = (m: number, y?: string) => (y ? (y.length === 2 ? 2000 + +y : +y) : nearestYear(m, inv));
  let r: RegExpExecArray | null;
  if ((r = /^((?:xx|00|\?\?)\s*\/\s*\d{1,2}(?:\s*\/\s*\d{2,4})?|\d{1,2}\s*\/\s*(?:xx|00)(?:\s*\/\s*\d{2,4})?)/i.exec(s))) return { word, state: "incomplete", raw: r[1] };
  if ((r = /^(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4}|\d{2})\b/.exec(s)) && +r[1] >= 1 && +r[1] <= 31 && +r[2] >= 1 && +r[2] <= 12) return { word, state: "ok", at: { y: yearOf(+r[2], r[3]), m: +r[2] } };
  if ((r = /^(\d{1,2})\s*\/\s*(\d{4})\b/.exec(s))) return { word, state: "incomplete", raw: r[0] };
  if ((r = /^(\d{1,2})\s*\/\s*(\d{1,2})(?!\s*\/|\d)/.exec(s)) && +r[1] >= 1 && +r[1] <= 31 && +r[2] >= 1 && +r[2] <= 12) return { word, state: "ok", at: { y: yearOf(+r[2]), m: +r[2] } };
  if ((r = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MON})\\s*,?\\s*(\\d{4})?`, "i").exec(s))) {
    const m = MONTHS.indexOf(r[2].toLowerCase().slice(0, 3)) + 1;
    return { word, state: "ok", at: { y: yearOf(m, r[3]), m } };
  }
  if ((r = new RegExp(`^${MON}(?:\\s*,?\\s*\\d{4})?`, "i").exec(s))) return { word, state: "incomplete", raw: r[0].trim() };
  return { word, state: "missing" };
}

// ---- the Review check ----

/** Review's check of one repeating-invoice line; null = fine. */
export function reviewIssue(line: RepLine, inv: Ym): StarIssue | null {
  const text = (line.Description ?? "").trim();
  const one = text.replace(/\s*\n\s*/g, " | ");
  const amount = amountOf(line);
  const stars = /^(\*+)/.exec(text)?.[1].length ?? 0;
  const cur = idx(inv), prev = cur - 1;
  const why: string[] = [];
  const out = () => (why.length ? { stars, text: one, amount, why: [...new Set(why)].join("; ") } : null);

  if (stars >= 3) why.push("*** is not an approved format — use * or **");

  // Commenced / Terminated — with or without an Item or a star; the line's other date checks are left to it
  const se = startEndDate(text, inv);
  if (se) {
    if (se.state === "missing") why.push(`${se.word} with no date`);
    else if (se.state === "incomplete") why.push(`${se.word} date incomplete (${se.raw}) — write the full date`);
    else if (se.at && idx(se.at) < cur) {
      why.push(se.word === "Commenced"
        ? `commenced ${mon(idx(se.at))} — it has started: update the line, remove the note`
        : `terminated ${mon(idx(se.at))} — it has ended: remove the line`);
    }
    return out();
  }

  const credit = (amount < 0 && (hasItem(line.ItemCode) || stars > 0)) || (stars > 0 && /^\*+\s*(?:credit|refund)\b/i.test(text));
  if (credit) {
    if (stars !== 1) why.push(`${stars ? "*".repeat(stars) : "no *"} Credit/Refund — use a single *`);
    const { months } = billingMonths(text);
    const svc = serviceDates(text, inv).map(idx);
    const period = new RegExp(`\\b${MON}`, "i").test(text) || /\(\s*\d{1,2}\s*\/\s*\d{4}\s*\)/.test(text);
    const affected = svc.length > 0 || period;
    if (!affected) why.push("Credit/Refund without the affected service date(s) or period");
    // every date in this invoice month (e.g. "*Site key bond fee … 03/12" on a December invoice): the date shows the
    // month it applies, so no separate billing month is needed (owner, 9 Dec 2026). A period or an earlier date still needs one.
    const thisMonthOnly = svc.length > 0 && svc.every((i) => i === cur) && !new RegExp(`\\b${MON}`, "i").test(text.replace(NOTE_DATE, " ")) && !/\(\s*\d{1,2}\s*\/\s*\d{4}\s*\)/.test(text);
    if (!months.length && thisMonthOnly) return out();
    if (!months.length) why.push(`Credit/Refund without the billing month (${ymText(inv)})`);
    else if (months.length > 1) why.push(`Credit/Refund has ${months.length} billing months (${months.map(ymText).join(", ")}) — write it once`);
    else if (idx(months[0]) !== cur) why.push(`Credit/Refund billing month ${ymText(months[0])} is not this invoice (${ymText(inv)})`);
    return out();
  }

  if (stars >= 3) return out();
  const ph = PLACEHOLDER.exec(text);
  if (stars > 0 && ph) why.push(`service date not confirmed (${ph[1].trim()})`);

  if (stars === 0) {
    // date-only lines (as before, PR #64)
    if (isDateOnly(text)) return plainDateIssue(withYears(text.replace(NOT_DATE, " "), inv), one, amount, inv);
    // a billed line with a non-regular Item that names actual service dates (a missing star is not a flag)
    if (!hasItem(line.ItemCode) || isRegularItem(line.ItemCode) || amount === 0) return out();
    if (/\bon\s+hold\b|\buntil\b/i.test(text)) return out();
    if (ph) why.push(`service date not confirmed (${ph[1].trim()})`);
    const svc = serviceDates(text, inv).map(idx);
    if (!svc.length) return out();
    const bill = billingMonths(text.replace(NOTE_DATE, " ")).months.map(idx);
    if (bill.length > 1) why.push(`${bill.length} billing months (${bill.map((i) => ymText(fromIdx(i))).join(", ")}) — write it once`);
    else if (bill.length === 1 && bill[0] !== cur) why.push(`billing month ${ymText(fromIdx(bill[0]))} is not this invoice (${ymText(inv)})`);
    else if (bill.length === 1) { if (svc.some((i) => i > cur)) why.push(`dated ${mon(Math.max(...svc))} — later than this invoice`); }
    else {
      const off = svc.filter((i) => i !== cur);
      if (off.length) {
        const i = off.some((x) => x < cur) ? Math.max(...off.filter((x) => x < cur)) : Math.min(...off);
        why.push(i < cur ? `dated ${mon(i)} — not this invoice month: add the billing month ${ymText(inv)} with a single *, or delete if billed` : `dated ${mon(i)} — later than this invoice`);
      }
    }
    return out();
  }

  if (/\bon\s+hold\b|\bhold\b|\buntil\b/i.test(text)) return out(); // a note, as in the original rules
  const svc = serviceDates(text, inv).map(idx);
  const bill = billingMonths(text.replace(NOTE_DATE, " ")).months.map(idx);

  if (stars === 2) {
    if (bill.length) why.push(`** with a billing month (${bill.map((i) => ymText(fromIdx(i))).join(", ")}) — use a single * for a billing month`);
    if (!svc.length) { if (!ph) why.push("** extra without a service date"); return out(); }
    const older = svc.filter((i) => i < prev), later = svc.filter((i) => i > cur);
    if (older.length) why.push(`dated ${mon(Math.min(...older))} (older than last month) → single * with billing month ${ymText(inv)}, or delete`);
    if (later.length) why.push(`dated ${mon(Math.max(...later))} — later than this invoice`);
    if (!svc.includes(prev) && !older.length && !later.length) why.push(`dated this month (${mon(cur)}) only → should be *`);
    return out();
  }

  // one star
  if (bill.length > 1) why.push(`${bill.length} billing months (${bill.map((i) => ymText(fromIdx(i))).join(", ")}) — write it once`);
  else if (bill.length === 1 && bill[0] !== cur) why.push(`billing month ${ymText(fromIdx(bill[0]))} is not this invoice (${ymText(inv)})`);
  else if (bill.length === 1) {
    // a service period (month-and-year range) counts as the service dates of a back charge
    const per = svc.length ? [] : servicePeriods(text.replace(NOTE_DATE, " "));
    if (!svc.length && !ph && !per.length) why.push(`billing month ${ymText(inv)} without the actual service day(s)`);
    const lateEnd = per.map((p) => idx(p.to)).filter((i) => i > cur);
    if (lateEnd.length) why.push(`service period ends ${mon(Math.max(...lateEnd))} — later than this invoice`);
    if (svc.some((i) => i > cur)) why.push(`dated ${mon(Math.max(...svc))} — later than this invoice`);
    return out();
  }
  if (bill.length) return out();
  if (!svc.length) {
    if (!ph && amount !== 0) why.push("* extra with an amount but no date"); // no date, no amount = a memo (original rule)
    return out();
  }
  const off = svc.filter((i) => i !== cur);
  if (!off.length) return out();
  if (amount === 0 && off.every((i) => i > cur) && svc.every((i) => i > cur)) return out(); // a dated note about the future (original rule)
  const old = off.filter((i) => i < cur);
  if (old.length) {
    const i = Math.max(...old);
    why.push(i === prev && old.every((x) => x === prev) && !svc.includes(cur)
      ? `dated last month (${mon(i)}) → should be ** to bill now, or delete if billed`
      : `dated ${mon(old.length > 1 ? Math.min(...old) : i)} → not this month: single * with billing month ${ymText(inv)}, or delete`);
  }
  if (off.some((i) => i > cur)) why.push(`dated ${mon(Math.max(...off))} — later than this invoice`);
  return out();
}
