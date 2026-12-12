// SUV schedule (Sydney University Village) → draft sales invoice lines (owner, 16 Nov 2026).
//
// The SUV sheet is a running log. Each job row has, in column E ("Xero"), a ready description such as
// "2811/   1.75hr  /14-Oct", column C the hours and column D the dollars. Rows with numbers but no job text are the
// staff's subtotal rows (each is one group); a row with "INV-…" marks a group that has been invoiced. Staff pick the
// groups of this month to put on one draft (owner, 16 Nov 2026: SUV tab only, current month, choose between groups).
// Checked against INV-184712: the group after the 3.5 / $192.50 subtotal, up to the 108.25 / $6,006.25 total.
//
// Pure functions only (no Xero, no file access) so they can be tested.

export const SUV_CONTACT_NAME = "w Sydney University Village - Camperdown";

export const SUV_URGENT_RATE = 65;

export type Cell = string | number | boolean | Date | null | undefined;

export interface SuvLine {
  row: number; // 1-based sheet row
  room: string;
  hours: number;
  amount: number; // column D, ex GST
  rate: number; // amount / hours, 2 dp
  day: number;
  month: number; // 1–12
  year: number;
  urgent: boolean;
  description: string; // "2811/ 1.75hr /14-Oct", "[Urgent clean]\n1506/ 2.5hr /15-Oct"
}

export interface SuvSkipped { row: number; text: string; why: string }

export interface SuvParse {
  lines: SuvLine[]; // invoice order: by date (sheet order within a day), urgent lines last
  skipped: SuvSkipped[];
  firstRow: number;
  lastRow: number;
  subtotal: number; // sum of line amounts, 2 dp
  hours: number;
  checkTotal: number | null; // the sheet's own subtotal row for this group (column D), when there is one
  checkRow: number | null;
  from: string; // "14/10/2026"
  to: string;
  workMonth: string; // "Oct 2026" — month of the last job
}

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const LINE_RE = /^\s*([\d.]+[A-Za-z]?)\s*\/\s*([\d.]*)\s*hrs?\s*\/\s*(\d{1,2})-([A-Za-z]{3})\s*(\[[^\]]*\])?\s*$/;

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: Cell): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\s*-?[\d,]*\.?\d+\s*$/.test(v)) return Number(v.replace(/,/g, ""));
  return null;
};
const text = (v: Cell) => (v == null ? "" : v instanceof Date ? "" : String(v)).trim();

/** Year of a date cell: a JS Date, or an Excel serial number (46315 = 20 Oct 2026). */
function yearOf(v: Cell): number | null {
  if (v instanceof Date && !isNaN(v.getTime())) return v.getFullYear();
  const n = num(v);
  if (n != null && n > 30000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).getUTCFullYear();
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const monName = (m: number) => MON[m - 1][0].toUpperCase() + MON[m - 1].slice(1);

export interface SuvGroup extends SuvParse {
  id: number; // 0-based, in sheet order
  invoiced: string | null; // "INV-181490" when the group's total row (or the row after it) has an invoice number
}

/**
 * Every group on the sheet: job rows up to a subtotal row (green row with hours and dollars, no room). The last group
 * may have no subtotal row yet. `fallbackYear` when no date cell gives one.
 */
export function parseSuvGroups(rows: Cell[][], fallbackYear: number): SuvGroup[] {
  type Item = { kind: "line"; row: number; cells: Cell[]; m: RegExpMatchArray } | { kind: "total"; row: number; amount: number; inv: string | null };
  const items: Item[] = [];
  rows.forEach((cells, i) => {
    const row = i + 1;
    const e = text(cells[4]);
    const m = e.match(LINE_RE);
    if (m) { items.push({ kind: "line", row, cells, m }); return; }
    const inv = e.match(/INV-\d+/i)?.[0].toUpperCase() ?? null;
    const d = num(cells[3]);
    // a subtotal row: dollars in D and no room in F (job rows without a Xero text have a room number)
    if (inv || (d != null && d > 0 && num(cells[5]) == null && !text(cells[5]))) items.push({ kind: "total", row, amount: d ?? 0, inv });
  });

  const groups: SuvGroup[] = [];
  let year = fallbackYear;
  let cur: Extract<Item, { kind: "line" }>[] = [];
  const close = (total: Extract<Item, { kind: "total" }> | null, next: Item | undefined) => {
    if (!cur.length) return;
    const lines: SuvLine[] = [];
    const skipped: SuvSkipped[] = [];
    for (const { cells, m, row } of cur) {
      year = yearOf(cells[1]) ?? yearOf(cells[0]) ?? year;
      const e = text(cells[4]);
      const hours = num(cells[2]);
      const amount = num(cells[3]);
      const month = MON.indexOf(m[4].toLowerCase()) + 1;
      const day = Number(m[3]);
      if (!hours || !amount || hours <= 0 || amount <= 0) { skipped.push({ row, text: e, why: "no hours or amount" }); continue; }
      if (!month || !day) { skipped.push({ row, text: e, why: "no date" }); continue; }
      const rate = r2(amount / hours);
      // urgent: tagged "[Urgent]" / Due Date "Urgent", or charged at the urgent rate (INV-184712: 1506, 1521, 9103.5 at $65)
      const urgent = /urgent/i.test(m[5] ?? "") || /urgent/i.test(text(cells[13])) || rate === SUV_URGENT_RATE;
      const base = `${m[1]}/ ${fmtHours(hours)}hr /${pad(day)}-${monName(month)}`;
      lines.push({ row, room: m[1], hours, amount: r2(amount), rate, day, month, year, urgent, description: urgent ? `[Urgent clean]\n${base}` : base });
    }
    const invoiced = total?.inv ?? (next?.kind === "total" ? next.inv : null);
    groups.push({
      ...summarise(lines, skipped, cur[0].row, cur[cur.length - 1].row),
      checkTotal: total && !total.inv ? r2(total.amount) : total?.inv && total.amount > 0 ? r2(total.amount) : null,
      checkRow: total ? total.row : null,
      id: groups.length,
      invoiced,
    });
    cur = [];
  };
  items.forEach((it, i) => {
    if (it.kind === "line") cur.push(it);
    else close(it, items[i + 1]);
  });
  close(null, undefined);
  return groups;
}

const dateKey = (l: SuvLine) => l.year * 10000 + l.month * 100 + l.day;

function summarise(lines: SuvLine[], skipped: SuvSkipped[], firstRow: number, lastRow: number): SuvParse {
  // invoice order: date, then sheet order; urgent cleans at the end (as on INV-184712)
  const ordered = [...lines].sort((a, b) => Number(a.urgent) - Number(b.urgent) || dateKey(a) - dateKey(b) || a.row - b.row);
  const dated = [...lines].sort((a, b) => dateKey(a) - dateKey(b) || a.row - b.row);
  const f = dated[0], t = dated[dated.length - 1];
  const dmy = (l?: SuvLine) => (l ? `${pad(l.day)}/${pad(l.month)}/${l.year}` : "");
  return {
    lines: ordered,
    skipped,
    firstRow,
    lastRow,
    subtotal: r2(lines.reduce((s, l) => s + l.amount, 0)),
    hours: r2(lines.reduce((s, l) => s + l.hours, 0)),
    checkTotal: null,
    checkRow: null,
    from: dmy(f),
    to: dmy(t),
    workMonth: t ? `${monName(t.month)} ${t.year}` : "",
  };
}

/** Groups with a job in this month (YYYY-MM), owner 16 Nov 2026: "current month only". */
export function suvGroupsInMonth(groups: SuvGroup[], month: string): SuvGroup[] {
  const [y, m] = month.split("-").map(Number);
  return groups.filter((g) => g.lines.some((l) => l.year === y && l.month === m));
}

/** The chosen groups as one invoice (lines re-ordered together; check total = sum of their sheet totals). */
export function combineSuvGroups(groups: SuvGroup[]): SuvParse {
  const sorted = [...groups].sort((a, b) => a.firstRow - b.firstRow);
  const p = summarise(sorted.flatMap((g) => g.lines), sorted.flatMap((g) => g.skipped), sorted[0]?.firstRow ?? 0, sorted[sorted.length - 1]?.lastRow ?? 0);
  const checks = sorted.map((g) => g.checkTotal);
  p.checkTotal = checks.length && checks.every((c) => c != null) ? r2(checks.reduce((s, c) => s + (c as number), 0)) : null;
  p.checkRow = sorted.length === 1 ? sorted[0].checkRow : null;
  return p;
}

/** The newest group (kept for the tests and the first version). */
export function parseSuvRows(rows: Cell[][], fallbackYear: number): SuvParse {
  const g = parseSuvGroups(rows, fallbackYear);
  return g.length ? g[g.length - 1] : summarise([], [], 0, 0);
}

function fmtHours(h: number): string {
  return String(r2(h));
}

/** First description line: "Requested by William Thomas-Sam\n(14/10/2026~20/10/2026)". */
export function suvHeaderLine(requestedBy: string, p: Pick<SuvParse, "from" | "to">): string {
  const who = requestedBy.trim();
  const range = p.from && p.to ? `(${p.from}~${p.to})` : "";
  return [who ? `Requested by ${who}` : "", range].filter(Boolean).join("\n");
}

/** Reference like the last SUV invoice: "www [Oct 2026]" — the prefix from the last reference, else "www". */
export function suvReference(lastReference: string | undefined, workMonth: string): string {
  const prefix = (lastReference ?? "").replace(/\s*\[[^\]]*\]\s*$/, "").trim() || "www";
  return workMonth ? `${prefix} [${workMonth}]` : prefix;
}

/** "Requested by X" from the first line of the last SUV invoice. */
export function suvRequester(firstDescription: string | undefined): string {
  const m = (firstDescription ?? "").match(/Requested by\s+([^\n(]+)/i);
  return m ? m[1].trim() : "";
}
