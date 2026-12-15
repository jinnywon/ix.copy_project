import { refType } from "./team-sales.ts";

// Repeating check (owner, 14 Oct 2026) — read-only report over the repeating invoices (Xero API).
//
// 1) Star lines on S1–S5 templates whose next invoice is this month (the owner's rules):
//    *    no date and no amount  = a memo → leave it
//    *    extra                  = dated this month
//    **   extra                  = last month's extra billed this month (kept), or a billing month MM/YYYY = this month
//    ***  older extra            = must carry the billing month MM/YYYY: this month → bill now; earlier → delete; none → fix
// 2) Due list: every repeating line that says when periodic work is due ("Due Feb May Aug Nov", "Next due Nov 2026",
//    "due: 03/2027"), with the per-service price, flagged when due this / next month or when a next-due date has passed.
// Pure — unit tested (tests/rep-check.test.ts).

export interface RepLine { Description?: string; UnitAmount?: number; Quantity?: number; LineAmount?: number; ItemCode?: string }
export interface RepTemplate {
  RepeatingInvoiceID: string;
  Type?: string;
  Status?: string;
  Reference?: string;
  Contact?: { Name?: string; ContactID?: string };
  LineItems?: RepLine[];
  Schedule?: { NextScheduledDateString?: string; NextScheduledDate?: string };
  LineAmountTypes?: string; // Exclusive | Inclusive | NoTax
}
export interface Ym { y: number; m: number }

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
export const monthName = (m: number) => MON[m - 1][0].toUpperCase() + MON[m - 1].slice(1);
export const idx = (a: Ym) => a.y * 12 + a.m - 1;
export const fromIdx = (i: number): Ym => ({ y: Math.floor(i / 12), m: (i % 12) + 1 });
export const ymText = (a: Ym) => `${String(a.m).padStart(2, "0")}/${a.y}`;
export const amountOf = (l: RepLine) => l.LineAmount ?? (l.UnitAmount ?? 0) * (l.Quantity ?? 1);

/** "2026-10-30" → { y: 2026, m: 10 } */
export function nextInvoiceMonth(t: RepTemplate): Ym | null {
  const m = /^(\d{4})-(\d{2})/.exec(t.Schedule?.NextScheduledDateString ?? "");
  return m ? { y: +m[1], m: +m[2] } : null;
}

export const isLive = (t: RepTemplate) => t.Status !== "DELETED" && (t.Type ?? "ACCREC") === "ACCREC";
/** Mon–Fri 08:00–14:59 Sydney: Invoice Review's repeating invoices are kept read every 2 hours (owner, 19 Oct 2026). */
export function inRepeatingWarmWindow(now = new Date()): boolean {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Sydney", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const day = p.find((x) => x.type === "weekday")?.value ?? "";
  const hour = Number(p.find((x) => x.type === "hour")?.value);
  return !["Sat", "Sun"].includes(day) && hour >= 8 && hour <= 14;
}

export const isTeamRef = (ref: string) => /\bS[1-5]/i.test(ref);

// Team filter (Review / Due list / Monthly report). A team takes every reference code starting with its name
// (S4 → S4, S44, S4D …) plus the extra codes below (owner, 15 Oct 2026: S4 also has G24 and G4P),
// minus the codes that belong to another team (owner, 18 Oct 2026: S35 is S5's, not S3's).
export const TEAM_EXTRA: Record<string, string[]> = { S4: ["G24", "G4P"], S5: ["S35"] };
export const TEAM_EXCLUDE: Record<string, string[]> = { S3: ["S35"] };
/** "S44,G24 [Month Year]" → ["S44", "G24"] */
export const refCodes = (ref: string) => refType(ref).toUpperCase().split(/\s*,\s*/).filter(Boolean);
export const codeInTeam = (team: string, code: string) =>
  (code.startsWith(team) && !(TEAM_EXCLUDE[team] ?? []).includes(code)) || (TEAM_EXTRA[team] ?? []).includes(code);
export const refInTeam = (team: string, ref: string) => refCodes(ref).some((c) => codeInTeam(team, c));

/**
 * Dates written in a line. Service dates: dd/mm, dd/mm/yyyy, "14,28/09/2026", "9/10, 11/10" (a dd/mm without a year is
 * the latest such month not after the invoice month). Billing months: MM/YYYY ("10/2026").
 */
export function lineDates(text: string, inv: Ym): { service: Ym[]; billing: Ym[] } {
  let s = text;
  const service: Ym[] = [], billing: Ym[] = [];
  const full = /\b(?:\d{1,2}\s*,\s*)*(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4}|\d{2})\b/g;
  s = s.replace(full, (_a, d, m, y) => {
    const mm = +m, yy = +y < 100 ? 2000 + +y : +y;
    if (+d >= 1 && +d <= 31 && mm >= 1 && mm <= 12) service.push({ y: yy, m: mm });
    return " ";
  });
  s = s.replace(/\b(\d{1,2})\s*\/\s*(\d{4})\b/g, (_a, m, y) => {
    if (+m >= 1 && +m <= 12) billing.push({ y: +y, m: +m });
    return " ";
  });
  const short = /\b(\d{1,2})\s*\/\s*(\d{1,2})\b(?!\s*\/)/g;
  let k: RegExpExecArray | null;
  while ((k = short.exec(s))) {
    const d = +k[1], m = +k[2];
    if (d < 1 || d > 31 || m < 1 || m > 12) continue;
    service.push({ y: m > inv.m ? inv.y - 1 : inv.y, m });
  }
  return { service, billing };
}

export interface StarIssue { stars: number; text: string; amount: number; why: string }

/**
 * The month written after "commence(d / ing)": "as of 10/09/2026", "12/2026", "28/09", "Sep 2026", "Dec". A date
 * without a year is this year (next year when it is more than 6 months before the invoice month).
 */
export function commencedMonth(text: string, inv: Ym): Ym | null {
  const at = /commenc\w*\s*(?:as\s+(?:of|from)|from|on|in)?\s*:?\s*/i.exec(text);
  if (!at) return null;
  const s = text.slice(at.index + at[0].length, at.index + at[0].length + 24);
  const yearOf = (m: number, y?: string) => (y ? (y.length === 2 ? 2000 + +y : +y) : m < inv.m - 6 ? inv.y + 1 : inv.y);
  const ok = (m: number) => m >= 1 && m <= 12;
  let r: RegExpExecArray | null;
  if ((r = /^(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4}|\d{2})\b/.exec(s)) && ok(+r[2])) return { y: yearOf(+r[2], r[3]), m: +r[2] };
  if ((r = /^(\d{1,2})\s*\/\s*(\d{4})\b/.exec(s)) && ok(+r[1])) return { y: +r[2], m: +r[1] };
  if ((r = /^(\d{1,2})\s*\/\s*(\d{1,2})(?!\s*\/|\d)/.exec(s)) && ok(+r[2])) return { y: yearOf(+r[2]), m: +r[2] };
  if ((r = new RegExp(`^(?:\\d{1,2}\\s+)?${MON_RE}\\s*,?\\s*(\\d{4})?`, "i").exec(s))) {
    const mm = MON.indexOf(r[1].toLowerCase().slice(0, 3)) + 1;
    return { y: yearOf(mm, r[2]), m: mm };
  }
  return null;
}

/**
 * Review only (owner, 23–24 Nov 2026): a line without a star that is ONLY dates — "08,22/10", "01/10/2026 - 31/10/2026",
 * "08/10, 02/11", "10/2026" — is flagged when any date is outside the invoice month. A line with words is a note
 * ("Recently serviced 10/2026", "(02/05/08/11)") and is not flagged for its dates. "24/7" is not a date.
 */
const NOT_DATE = /\b24\s*\/\s*7\b|\b\d\s*\/\s*\d{1,2}\s*(?=(?:days?|hours?|hrs?|weeks?|months?|years?|yearly|price|rate|load|shift)\b)/gi;
const DATE_TOKEN = /\b\d{1,2}(?:\s*\([^)]*\))?(?:\s*,\s*\d{1,2}(?:\s*\([^)]*\))?)*\s*\/\s*\d{1,2}(?:\s*\/\s*(?:\d{4}|\d{2}))?\b|\b\d{1,2}\s*\/\s*\d{4}\b/g;
export const isDateOnly = (text: string) => text.search(DATE_TOKEN) >= 0 && /^[\s,;|&\-–—]*$/.test(text.replace(DATE_TOKEN, " "));
export function plainDateIssue(text: string, one: string, amount: number, inv: Ym): StarIssue | null {
  if (!isDateOnly(text)) return null;
  const { service, billing } = lineDates(text.replace(NOT_DATE, " "), inv);
  const cur = idx(inv);
  const all = [...service, ...billing].map(idx);
  const old = all.filter((i) => i < cur), later = all.filter((i) => i > cur);
  if (old.length) {
    const latest = Math.max(...old), a = fromIdx(latest);
    const when = latest === cur - 1 ? "last month" : "an earlier month";
    return { stars: 0, text: one, amount, why: `dated ${monthName(a.m)} ${a.y} (${when}) — update or remove the old date` };
  }
  if (later.length) {
    const a = fromIdx(Math.min(...later));
    return { stars: 0, text: one, amount, why: `dated ${monthName(a.m)} ${a.y} (later than this invoice) — check the date` };
  }
  return null;
}

/**
 * The owner's star rules for one line; null = fine (or a memo). `plainDates` (Review only) also checks date-only lines
 * without a star; the Monthly report leaves it off (Brian's original rules).
 */
export function starIssue(desc: string, amount: number, inv: Ym, { plainDates = false } = {}): StarIssue | null {
  const text = desc.trim();
  const m = /^(\*+)/.exec(text);
  const one = text.replace(/\s*\n\s*/g, " | ");
  // "commenced as of 10/09/2026" (a note, with or without an item): once that month has passed the line must be
  // updated (owner, 22 Oct 2026). This month or later: left alone.
  const cm = commencedMonth(text, inv);
  if (cm && cm.y * 12 + cm.m < inv.y * 12 + inv.m) {
    return { stars: m ? m[1].length : 0, text: one, amount, why: `commenced ${monthName(cm.m)} ${cm.y} — it has started: update the line, remove the note` };
  }
  if (!m) return plainDates ? plainDateIssue(text, one, amount, inv) : null;
  const stars = m[1].length;
  const issue = (why: string): StarIssue => ({ stars, text: one, amount, why });
  if (/commenc|on hold|\bhold\b|\buntil\b/i.test(text)) return null; // handled by Xero Reset / a note, not an extra
  const { service, billing } = lineDates(text, inv);
  const cur = idx(inv), prev = cur - 1;
  const billNow = billing.some((b) => idx(b) === cur);
  const lastBill = billing.length ? Math.max(...billing.map(idx)) : null;
  const lastSvc = service.length ? Math.max(...service.map(idx)) : null;
  const mon = (i: number) => { const a = fromIdx(i); return `${monthName(a.m)} ${a.y}`; };

  if (stars >= 3) {
    if (billNow) return null;
    if (lastBill === null) return issue(`*** needs the billing month (e.g. ${ymText(inv)})`);
    if (lastBill < cur) return issue(`billing month ${mon(lastBill)} has passed → delete`);
    return issue(`billing month ${mon(lastBill)} is later than this invoice`);
  }
  if (stars === 2) {
    if (billNow) return null;
    if (lastSvc === null) return issue(lastBill === null ? "** extra without a date" : `billing month ${mon(lastBill)} is not this month`);
    if (lastSvc === prev) return null;
    if (lastSvc === cur) return issue(`dated this month (${mon(lastSvc)}) → should be *`);
    if (lastSvc < prev) return issue(`dated ${mon(lastSvc)} (older than last month) → *** with billing month ${ymText(inv)}, or delete`);
    return issue(`dated ${mon(lastSvc)} — later than this invoice`);
  }
  // one star
  const last = Math.max(lastSvc ?? -1, lastBill ?? -1);
  if (last < 0) return amount !== 0 ? issue("* extra with an amount but no date") : null; // no date, no amount = memo
  if (last === cur) return null;
  if (last > cur && amount === 0) return null; // a dated note about the future
  if (last === prev) return issue(`dated last month (${mon(last)}) → should be ** to bill now, or delete if billed`);
  if (last < prev) return issue(`dated ${mon(last)} → old extra: delete, or *** with billing month ${ymText(inv)}`);
  return issue(`dated ${mon(last)} — later than this invoice`);
}

export interface FixRow {
  org: string; id: string; site: string; ref: string; next: string; issues: StarIssue[];
}

/**
 * Star issues on the S1–S5 templates whose next invoice is in month `inv`. `check` replaces the per-line check (Review
 * passes reviewIssue from rep-check-review.ts); without it the original star rules run (Monthly report).
 */
export function starFixes(org: string, templates: RepTemplate[], inv: Ym, opts: { plainDates?: boolean; check?: (l: RepLine, inv: Ym) => StarIssue | null } = {}): FixRow[] {
  const out: FixRow[] = [];
  for (const t of templates) {
    // S1–S5 references, plus every TeamForce repeating invoice ("TF [Month Year]" has no S code — owner, 23 Oct 2026)
    if (!isLive(t) || !(isTeamRef(t.Reference ?? "") || org === "TF")) continue;
    const n = nextInvoiceMonth(t);
    if (!n || idx(n) !== idx(inv)) continue;
    const issues = (t.LineItems ?? [])
      .map((l) => (opts.check ? opts.check(l, inv) : starIssue(l.Description ?? "", amountOf(l), inv, opts)))
      .filter((x): x is StarIssue => !!x);
    if (issues.length) {
      out.push({ org, id: t.RepeatingInvoiceID, site: t.Contact?.Name ?? "", ref: t.Reference ?? "", next: t.Schedule?.NextScheduledDateString ?? "", issues });
    }
  }
  return out.sort((a, b) => a.site.localeCompare(b.site));
}

// ---- Due list ----

export interface DueInfo { months: number[]; next: Ym | null; text: string; warn?: string }

// Months a year for each service frequency (owner, 14 Dec 2026). Monthly work has no scheduled months.
const FREQ_COUNT: [RegExp, number][] = [
  [/\b(?:yearly|annual(?:ly)?|12\s*[-\s]?monthly)\b/i, 1],
  [/\b(?:(?:6|six)\s*[-\s]?monthly|half[\s-]*yearly|bi[\s-]*annual(?:ly)?)\b/i, 2],
  [/\b(?:quarterly|(?:3|three)\s*[-\s]?monthly)\b/i, 4],
  [/\b(?:2|two)\s*[-\s]?monthly\b/i, 6],
];
/** The service frequency written first in a description and its months a year ("Quarterly" → 4); null if none. */
export function frequencyOf(desc: string): { word: string; count: number } | null {
  let best: { word: string; count: number; at: number } | null = null;
  for (const [re, count] of FREQ_COUNT) {
    const r = re.exec(desc);
    if (r && (!best || r.index < best.at)) best = { word: r[0].trim(), count, at: r.index };
  }
  return best && { word: best.word, count: best.count };
}

/**
 * Every line break as "\n" (owner, 15 Dec 2026): Xero can send "\r\n", "\r", "\u2028" or "\u2029", and the schedule rules
 * read a description line by line — "03 06 09 12" must be a line of its own whatever the break.
 */
export const oneBreak = (s: string) => s.replace(/\r\n?|[\u2028\u2029]/g, "\n");

/** Every frequency written in a description, one per months-a-year count (first wording kept): "3 Monthly", "2 Monthly". */
export function frequenciesOf(desc: string): { word: string; count: number }[] {
  const found: { word: string; count: number; at: number }[] = [];
  for (const [re, count] of FREQ_COUNT) {
    const r = new RegExp(re.source, "i").exec(desc);
    if (r) found.push({ word: r[0].trim(), count, at: r.index });
  }
  return found.sort((a, b) => a.at - b.at).map(({ word, count }) => ({ word, count }));
}

/**
 * When periodic work is due, from a line's description; null when it says nothing (or only "due to …"). The months
 * written are trusted; `warn` says when they do not fit (owner, 14–15 Dec 2026):
 *   - "N visits per annum" written → N months expected (it covers mixed schedules: "Apr to Sep – 3 Monthly / Oct to Mar –
 *     2 Monthly"); a single frequency that disagrees with N is flagged separately ("Quarterly but 6 visits per annum");
 *   - no visit count, one frequency → that frequency's months ("Quarterly" 4);
 *   - no visit count, different frequencies → no month-count warning (the count cannot be known).
 */
export function dueInfo(desc: string): DueInfo | null {
  desc = oneBreak(desc);
  const d = scheduleOf(desc);
  if (!d || !d.months.length) return d;
  const s = desc.replace(/\bdue\s+to\b[^\n]*/gi, " ");
  const n = d.months.length, written = `${n} month${n === 1 ? "" : "s"} written`;
  const fs = frequenciesOf(s);
  const pa = /\b(\d+)\s+visits?\s+(?:per|a)\s+(?:annum|year)\b/i.exec(s);
  const warn: string[] = [];
  if (pa) {
    const v = +pa[1];
    if (v !== n) warn.push(`${pa[0].trim()}: ${written} (expected ${v})`);
    if (fs.length === 1 && fs[0].count !== v) warn.push(`${fs[0].word} but ${pa[0].trim()} — check the frequency (${fs[0].word} = ${fs[0].count} a year)`);
  } else if (fs.length === 1 && fs[0].count !== n) {
    warn.push(`${fs[0].word}: ${written} (expected ${fs[0].count})`);
  }
  return warn.length ? { ...d, warn: warn.join("; ") } : d;
}

// one month on its own line: "12", "(06)", "Dec", "December" — read only for non-monthly work (owner, 14 Dec 2026)
const ONE_NUM = /^\(?\s*(0[1-9]|1[0-2])\s*\)?$/;
const ONE_NAME = /^\(?\s*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*\)?$/i;

function scheduleOf(desc: string): DueInfo | null {
  const s = desc.replace(/\bdue\s+to\b[^\n]*/gi, " ");
  const nx = new RegExp(`\\b(?:next\\s*)?due\\b\\s*(?:is|on|in)?\\s*:?\\s*(?:\\d{1,2}\\s+)?${MON_RE}\\s*,?\\s*(\\d{4}|\\d{2})(?![\\d/])`, "i").exec(s);
  if (nx) {
    const y = +nx[2] < 100 ? 2000 + +nx[2] : +nx[2];
    return { months: [], next: { y, m: MON.indexOf(nx[1].toLowerCase().slice(0, 3)) + 1 }, text: nx[0].trim() };
  }
  const mmyy = /\b(?:next\s*)?due\b\s*:?\s*(\d{1,2})\s*\/\s*(\d{4})\b/i.exec(s);
  if (mmyy && +mmyy[1] >= 1 && +mmyy[1] <= 12) return { months: [], next: { y: +mmyy[2], m: +mmyy[1] }, text: mmyy[0].trim() };
  const list = new RegExp(`\\bdue\\b\\s*(?:in|on)?\\s*:?\\s*((?:${MON_RE}(?:\\s*(?:,|&|and)?\\s*)?)+)`, "i").exec(s);
  if (list) {
    const months = [...new Set((list[1].match(new RegExp(MON_RE, "gi")) ?? []).map((w) => MON.indexOf(w.toLowerCase().slice(0, 3)) + 1))].sort((a, b) => a - b);
    if (months.length) return { months, next: null, text: list[0].trim() };
  }
  // a line of month names only, no "Due" (owner, 5 Nov 2026: "//Quarterly Gardening / 4 visits per annum / Feb May Aug Nov")
  const only = new RegExp(`^\\s*(?:${MON_RE}\\s*(?:,|&|/|-|and)?\\s*){2,}$`, "im").exec(s);
  if (only) {
    const months = [...new Set((only[0].match(new RegExp(MON_RE, "gi")) ?? []).map((w) => MON.indexOf(w.toLowerCase().slice(0, 3)) + 1))].sort((a, b) => a - b);
    if (months.length >= 2) return { months, next: null, text: only[0].trim() };
  }
  // a line of month numbers (owner, 14 Dec 2026): "03 06 09 12", "02, 05, 08, 11", "(06, 12)", "(01 04 07 10)",
  // "(02/05/08/11)", "Due 3 6 9 12". The whole line is the list: two-digit months 01–12 in rising order (any 1–2 digit
  // after "Due"), separated by spaces or commas; slashes only inside brackets with 3+ months. So dates ("06, 20/11",
  // "02,05/10", "15/10/2026"), prices ("179.48"), quantities and billing months ("112026", "11/2026") are not read.
  const nums = numericMonths(s);
  if (nums) return { months: nums.months, next: null, text: nums.text };
  // not monthly work, no month written (owner, 5 Nov 2026: "list everything that is not done every month") — on the
  // list with no due month: Quarterly / 6 monthly / Annual …, or fewer than 12 visits a year
  const pa = /\b(\d+)\s+visits?\s+(?:per|a)\s+(?:annum|year)\b/i.exec(s);
  const fq = /\b(quarterly|half[\s-]*yearly|bi[\s-]*annual(?:ly)?|six[\s-]*monthly|\d+\s*[-\s]?monthly|annual(?:ly)?|yearly|every\s+\d+\s+(?:months|weeks))\b/i.exec(s)
    ?? (pa && +pa[1] < 12 ? pa : null);
  if (!fq || /^\s*1\s*[-\s]?monthly$/i.test(fq[0])) return null;
  // a single month on its own line, with that non-monthly frequency ("Yearly" + "12" / "Dec")
  if (!/weeks/i.test(fq[0])) {
    for (const raw of s.split("\n")) {
      const line = raw.trim();
      let r: RegExpExecArray | null;
      if ((r = ONE_NUM.exec(line))) return { months: [+r[1]], next: null, text: line };
      if ((r = ONE_NAME.exec(line))) return { months: [MON.indexOf(r[1].toLowerCase().slice(0, 3)) + 1], next: null, text: line };
    }
  }
  return { months: [], next: null, text: fq[0].trim() };
}

/** A description line that is only a list of month numbers ("03 06 09 12") → [3, 6, 9, 12]; null otherwise. */
export function numericMonths(desc: string): { months: number[]; text: string } | null {
  for (const raw of desc.split("\n")) {
    const line = raw.trim();
    let body: string | null = null, loose = false;
    let r: RegExpExecArray | null;
    if ((r = /^due\s*(?:in|on)?\s*:?\s*\(?\s*([\d\s,]+?)\s*\)?$/i.exec(line))) { body = r[1]; loose = true; }
    else if ((r = /^\(\s*(\d{2}(?:\s*\/\s*\d{2}){2,})\s*\)$/.exec(line))) body = r[1].replace(/\//g, " ");
    else if ((r = /^\(?\s*(\d{2}(?:\s*,?\s+\d{2}|\s*,\s*\d{2})+)\s*\)?$/.exec(line))) body = r[1];
    if (!body) continue;
    const parts = body.split(/[\s,]+/).filter(Boolean);
    if (parts.length < 2 || parts.some((p) => !(loose ? /^\d{1,2}$/ : /^\d{2}$/).test(p))) continue;
    const months = parts.map(Number);
    if (months.every((m, i) => m >= 1 && m <= 12 && (i === 0 || m > months[i - 1]))) return { months, text: line };
  }
  return null;
}

/** "463.31/service", "65 per service" → 65 */
export function perService(desc: string): number | null {
  const m = /([\d,]+(?:\.\d+)?)\s*(?:per\s+service|\/\s*service)/i.exec(desc);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

export type DueState = "this" | "next" | "passed" | "";
export interface DueRow {
  org: string; id: string; cid: string; site: string; ref: string; item: string; due: string; months: number[]; next: string;
  /** the schedule as written in Xero ("03 06 09 12", "Due Dec", "(06, 12)") — shown on screen (owner, 15 Dec 2026); `due` keeps
   *  the months read from it ("Mar Jun Sep Dec") for sorting. Missing on Monthly reports saved before 15 Dec 2026. */
  dueText?: string;
  perService: number | null; amount: number; state: DueState;
  /** months written ≠ the frequency ("Quarterly: 2 months written (expected 4)"); the months are still used */
  warn?: string;
}

const HOLD = /\bhold\b/i; // "ON HOLD", "Schedule on hold", "HOLD until further notice" (not "holder", "household")

/** Every line with a scheduled month, on every live template, except lines on hold. `inv` = this month. */
export function dueRows(org: string, templates: RepTemplate[], inv: Ym): DueRow[] {
  const cur = idx(inv), nxt = cur + 1;
  const out: DueRow[] = [];
  for (const t of templates) {
    if (!isLive(t)) continue;
    for (const l of t.LineItems ?? []) {
      const desc = oneBreak(l.Description ?? "");
      const d = dueInfo(desc);
      // listed only with an actual scheduled month (months or a next-due month), and never when it says HOLD
      // (owner, 15 Dec 2026: "2 monthly" alone → not listed; "… | ON HOLD" → not listed, months or not)
      if (!d || (!d.months.length && !d.next) || HOLD.test(desc)) continue;
      let state: DueState = "";
      if (d.next) {
        const i = idx(d.next);
        state = i < cur ? "passed" : i === cur ? "this" : i === nxt ? "next" : "";
      } else if (d.months.includes(inv.m)) state = "this";
      else if (d.months.includes(fromIdx(nxt).m)) state = "next";
      out.push({
        org, id: t.RepeatingInvoiceID, cid: t.Contact?.ContactID ?? "", site: t.Contact?.Name ?? "", ref: t.Reference ?? "",
        item: desc.split("\n")[0].replace(/^\s*\*+\s*/, "").trim(),
        due: d.next ? `Next due ${monthName(d.next.m)} ${d.next.y}` : d.months.length ? d.months.map(monthName).join(" ") : `${d.text} (no month)`,
        dueText: d.text.replace(/[ \t]*\n[ \t]*/g, " ").trim(), // one line; spaces, commas and slashes as written
        months: d.months, next: d.next ? ymText(d.next) : "",
        perService: perService(desc), amount: Math.round(amountOf(l) * 100) / 100, state,
        ...(d.warn ? { warn: d.warn } : {}),
      });
    }
  }
  return out;
}

// ---- Monthly report, saved on the repeating run day (owner, 14 Oct 2026) ----
// On the 30th the month's invoices have gone out and the templates already point at next month. The report lists:
//   1) this month's due extras that the invoice just sent does NOT bill (a billed one has an amount line for the work)
//   2) next month's due extras
//   3) the star lines to fix for next month's invoice
// "Extras" = due lines with no amount on the template — a line with an amount is billed every month (monthly average).

export interface InvLine { Description?: string; UnitAmount?: number; Quantity?: number; LineAmount?: number }
export interface MonthInvoice { Contact?: { ContactID?: string }; LineItems?: InvLine[] }

const GENERIC = new Set(["quarterly", "monthly", "yearly", "annual", "annually", "biannual", "half", "service", "services",
  "cleaning", "clean", "visits", "visit", "annum", "every", "months", "month", "weekly", "fortnightly", "extra", "extras",
  "with", "from", "including", "inc", "and", "the", "for", "per", "due", "next", "required", "when"]);
const words = (s: string) => (s.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !GENERIC.has(w));

/** Did one of these invoice lines bill this due work? An amount line with the same per-service price, or naming the work. */
export function isBilled(due: Pick<DueRow, "item" | "perService">, lines: InvLine[]): boolean {
  const key = [...new Set(words(due.item))];
  for (const l of lines) {
    const amt = l.LineAmount ?? (l.UnitAmount ?? 0) * (l.Quantity ?? 1);
    if (!(amt > 0)) continue;
    if (due.perService != null && Math.abs((l.UnitAmount ?? 0) - due.perService) < 0.01) return true;
    if (key.length) {
      const have = new Set(words(l.Description ?? ""));
      const hit = key.filter((w) => have.has(w)).length;
      if (hit >= Math.min(2, key.length)) return true;
    }
  }
  return false;
}

export interface TaxRow { org: string; id: string; site: string; ref: string; next: string; amounts: string }
const AMOUNTS_TEXT: Record<string, string> = { Inclusive: "Tax Inclusive", NoTax: "No Tax" };

/** Every live repeating invoice must be "Tax Exclusive" (owner, 15 Oct 2026) — the ones that are not. Shown on Review only. */
export function taxNotExclusive(org: string, templates: RepTemplate[]): TaxRow[] {
  return templates
    .filter((t) => isLive(t) && t.LineAmountTypes && t.LineAmountTypes !== "Exclusive")
    .map((t) => ({
      org, id: t.RepeatingInvoiceID, site: t.Contact?.Name ?? "", ref: t.Reference ?? "",
      next: t.Schedule?.NextScheduledDateString ?? "", amounts: AMOUNTS_TEXT[t.LineAmountTypes!] ?? t.LineAmountTypes!,
    }))
    .sort((a, b) => a.site.localeCompare(b.site));
}

export interface MonthlyPart { notBilled: DueRow[]; nextDue: DueRow[]; fixes: FixRow[] }

/** One organisation's part of the run-day report. `run` = the month whose invoices just went out. */
export function monthlyPart(org: string, templates: RepTemplate[], invoices: MonthInvoice[], run: Ym): MonthlyPart {
  const byContact = new Map<string, InvLine[]>();
  for (const inv of invoices) {
    const c = inv.Contact?.ContactID;
    if (!c) continue;
    byContact.set(c, [...(byContact.get(c) ?? []), ...(inv.LineItems ?? [])]);
  }
  // extras only; a line that has not commenced yet ("Commenced as of 12/2026") is not due
  const notStarted = (d: DueRow) => {
    const c = /commenc\D*?(?:(\d{1,2})\s*\/\s*)?(\d{1,2})\s*\/\s*(\d{4})/i.exec(d.item);
    return !!c && +c[3] * 12 + +c[2] - 1 > idx(run);
  };
  const rows = dueRows(org, templates, run).filter((d) => d.amount === 0 && !notStarted(d));
  return {
    notBilled: rows.filter((d) => d.state === "this" && !isBilled(d, byContact.get(d.cid) ?? [])),
    nextDue: rows.filter((d) => d.state === "next"),
    fixes: starFixes(org, templates, fromIdx(idx(run) + 1)),
  };
}

/** Xero's repeating-invoice edit page, switching to the right organisation first (as on the XCHK reports). */
export const repeatingEditUrl = (shortCode: string, id: string) =>
  `https://go.xero.com/organisationlogin/default.aspx?shortcode=${encodeURIComponent(shortCode)}&redirecturl=${encodeURIComponent(`/RepeatTransactions/Edit.aspx?invoiceID=${id}&type=AR`)}`;
