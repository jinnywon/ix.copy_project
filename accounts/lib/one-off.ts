// Timeless Clean one-off jobs → draft sales invoices on the "- One off jobs" contact (pure, unit tested).
// Owner's format (29 Sep 2026), one job per line, columns separated by tabs (pasted from the job sheet):
//
//   9월 21일	월요일	IB 소개	2/16 Warners Ave North Bondi	$430.00	캐시
//   date     weekday source     address                         amount   payment
//
// A cell with a line break (e.g. "홈청소 지원⏎Jenny") comes from Excel wrapped in quotes over two lines — one cell.
//
// Invoice: one line — item Cleaning · account 200 · GST on Income · qty 1 · price = amount. Description = the address,
// then any detail lines written under the job (owner, 19 Oct 2026; who referred it is no longer added). The
// payment column is preview only. A price written on its own line under the job is used instead of the row's amount.

/**
 * Two contacts (owner, 29 Sep 2026), each with its own paste box — the invoices are made the same way on both:
 * approved with 100% discount ($0, shown as Paid), due +7 days, reference = "address - price". Only the contact differs:
 *   regular — "- One off jobs"      ·  foc — "- One off jobs (FOC)"
 */
export const ONE_OFF_CONTACTS = { regular: "- One off jobs", foc: "- One off jobs (FOC)" } as const;
export type OneOffKind = keyof typeof ONE_OFF_CONTACTS;
export const ONE_OFF_CONTACT = ONE_OFF_CONTACTS.regular;

export interface OneOffJob {
  line: number; // 1-based line in the pasted text
  raw: string;
  date: string; // YYYY-MM-DD
  source: string;
  address: string;
  amount: number; // excl. GST
  payment: string;
  description: string;
  problems: string[];
}

const MONEY = /^\$?\s*(\d[\d,]*(?:\.\d+)?)$/;
const WEEKDAY = /^(월|화|수|목|금|토|일)요일$|^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?$/i;

/** "9월 21일", "21/09", "21/09/2026", "2026-09-21" → YYYY-MM-DD (year from `today` when not given). */
export function parseJobDate(cell: string, today: string): string | null {
  const year = Number(today.slice(0, 4));
  let y = year, m = 0, d = 0;
  let r: RegExpExecArray | null;
  if ((r = /^(\d{1,2})\s*월\s*(\d{1,2})\s*일$/.exec(cell))) [m, d] = [Number(r[1]), Number(r[2])];
  else if ((r = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?$/.exec(cell))) {
    [d, m] = [Number(r[1]), Number(r[2])];
    if (r[3]) y = r[3].length === 2 ? 2000 + Number(r[3]) : Number(r[3]);
  } else if ((r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cell))) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** "IB 소개" → "IB" (소개 = referral); each line of a multi-line cell on its own. */
export const sourceLabel = (s: string) =>
  s.split("\n").map((l) => l.replace(/\s*소개\s*$/, "").trim()).filter(Boolean).join("\n");

/**
 * Tab-separated rows as Excel copies them: a cell holding a line break or a quote is wrapped in "…" ("" = a quote).
 * Returns each row's cells and the 1-based line it starts on.
 */
export function tsvRows(text: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let atCellStart = true;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: rowLine, cells });
    cells = [];
    cell = "";
    atCellStart = true;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else { if (ch === "\n") line++; cell += ch; }
      continue;
    }
    if (ch === '"' && atCellStart) { quoted = true; atCellStart = false; continue; }
    if (ch === "\t") { cells.push(cell); cell = ""; atCellStart = true; continue; }
    if (ch === "\n") { endRow(); line++; rowLine = line; continue; }
    cell += ch;
    atCellStart = false;
  }
  endRow();
  return rows;
}

export function parseOneOff(text: string, today: string): OneOffJob[] {
  const clean = text.replace(/\r/g, "");
  // Tabs (pasted from Excel) → TSV with quoted cells; a row without tabs (typed) → columns split on 2+ spaces.
  const rows = (clean.includes("\t")
    ? tsvRows(clean)
    : clean.split("\n").map((l, i) => ({ line: i + 1, cells: [l] })).filter((r) => r.cells[0].trim())
  ).map((r) => (r.cells.length === 1 ? { ...r, cells: r.cells[0].split(/\s{2,}/) } : r));

  // Owner, 19 Oct 2026: a job can go on over the next lines — a line with just a price ("250") is the price, other
  // single lines ("Dean, mode management", "end of lease cleaning") are details for the description. A line with a
  // date, or with several columns, starts the next job.
  const groups: { line: number; main: string[]; more: string[] }[] = [];
  for (const { line, cells: rawCells } of rows) {
    const cells = rawCells.map((c) => c.trim()).filter(Boolean);
    if (!cells.length) continue;
    if (!groups.length || cells.length > 1 || parseJobDate(cells[0], today)) groups.push({ line, main: cells, more: [] });
    else groups.at(-1)!.more.push(cells.join(" "));
  }

  return groups.map(({ line, main: cells, more }) => {
    const problems: string[] = [];
    const date = parseJobDate(cells[0], today);
    if (!date) problems.push(`No date at the start (e.g. "9월 21일" or "21/09")`);
    let amountAt = -1;
    // The FIRST amount after the date is the job's price; later cells (payment, extra amounts like "$57.00 스팀 포함")
    // are ignored — owner, 29 Sep 2026 (taking the last amount made INV-13030/13031 wrong).
    for (let j = 1; j < cells.length; j++) if (MONEY.test(cells[j])) { amountAt = j; break; }
    // A price on its own line below wins (owner, 19 Oct 2026); any other line below is a detail.
    const priceLine = more.find((l) => MONEY.test(l));
    const details = more.filter((l) => l !== priceLine);
    const priceText = priceLine ?? (amountAt > 0 ? cells[amountAt] : "");
    const amount = priceText ? Number(MONEY.exec(priceText)![1].replace(/,/g, "")) : NaN;
    if (!priceText) problems.push('No amount (e.g. "$430.00", or "430" on the next line)');
    else if (!(amount > 0)) problems.push("Amount must be above 0");
    const middle = (amountAt > 0 ? cells.slice(1, amountAt) : cells.slice(1)).filter((c) => !WEEKDAY.test(c));
    const address = middle.at(-1) ?? "";
    // who referred it ("홈청소 지원 / Jenny", "IB 소개") — preview only; not in the invoice (owner, 19 Oct 2026)
    const source = sourceLabel(middle.slice(0, -1).join(" "));
    if (!address) problems.push("No address before the amount");
    if (date && date > today) problems.push(`Date ${date} is in the future`);
    return {
      line,
      raw: [cells.join(" · "), ...more].join(" ⏎ "),
      date: date ?? "",
      source,
      address,
      amount: Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0,
      payment: amountAt > 0 ? cells.slice(amountAt + 1).join(" ") : "",
      description: [address, ...details].join("\n"),
      problems,
    };
  });
}

/** Price as the owner writes it in the reference: 385 → "385", 1250.5 → "1250.50". */
export const refPrice = (n: number) => (Math.abs(n - Math.round(n)) < 0.005 ? String(Math.round(n)) : n.toFixed(2));

/** Reference = "address - price" (owner, 29 Sep 2026: INV-13031 "104/279 Avoca St Randwick - 385"). */
export const referenceFor = (address: string, price: number) => `${address} - ${refPrice(price)}`.slice(0, 255);
export const oneOffReference = (job: OneOffJob) => referenceFor(job.address, job.amount);

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Default due date: 7 days after the invoice date (owner, 29 Sep 2026). Xero needs one to approve. */
export const DUE_DAYS = 7;

export function oneOffInvoice(contactId: string, job: OneOffJob, kind: OneOffKind) {
  return {
    Type: "ACCREC",
    Contact: { ContactID: contactId },
    Date: job.date,
    LineAmountTypes: "Exclusive",
    DueDate: addDays(job.date, DUE_DAYS),
    Status: "AUTHORISED",
    Reference: oneOffReference(job),
    LineItems: [
      {
        Description: job.description,
        Quantity: 1,
        UnitAmount: job.amount,
        ItemCode: "Cleaning",
        AccountCode: "200",
        TaxType: "OUTPUT",
        DiscountRate: 100,
      },
    ],
  };
}
