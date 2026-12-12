// CommBiz bank lines kept on the server for Rec Auto OK (owner, 27 Oct 2026). Pure functions, unit tested.
// Xero's bank feed cuts the text ("Fast Transfer From MARK SMITHERSINV NPP"); CommBiz has it whole
// ("… MARK SMITHERS INV-30473"). The XERO bar's CommBiz helper sends the last days' lines here when Transaction History
// is opened, and Rec Auto OK on any PC asks for the lines of the same amount near a Xero line's date.

export interface BankLine { d: string; a: number; text: string; inv: string[]; sp: string[] }

const KEEP_DAYS = 10;
const MAX = 5000;
const digits = (list: string[] | null) =>
  (list ?? []).map((x) => x.replace(/\D/g, "").replace(/^0+/, "")).filter(Boolean);

/** A line as sent by the helper → a clean BankLine (invoice / SP numbers worked out again here), or null. */
export function cleanLine(v: unknown): BankLine | null {
  const o = v as { d?: unknown; a?: unknown; text?: unknown };
  const d = String(o?.d ?? ""), a = toCents(o?.a), text = String(o?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !(a > 0) || a > 1e10 || !text) return null;
  return {
    d, a, text,
    inv: invNums(text),
    sp: [...new Set(digits(text.match(/\b(?:SP|BMC|DP)\s*\d{2,}/gi)))],
  };
}

/**
 * Invoice numbers in a bank text: "INV-30473", or, with no "INV", a number shaped like one of ours (SOR 6 digits from
 * 15…19, TPM / TCCS / TF 5 digits from 3… / 4…) standing on its own — "MARY LAMBERT Invoice 185128", "MATTHEW KENNEDY
 * 33370", "STRATA PLAN 11958 Cleaning 187168" (owner, 2 Nov 2026: staff found these by hand). Not a plan / SP /
 * Direct Credit / account number. Rec Auto OK still ticks only an invoice of that exact number and amount.
 */
export function invNums(text: string): string[] {
  const inv = digits(text.match(/INV[\s#:.-]*\d{5,7}/gi));
  if (inv.length) return [...new Set(inv)];
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![\dA-Za-z/.,$-])(\d{5,6})(?![\d/.,])/g)) {
    if (!/^(?:1[5-9]\d{4}|[34]\d{4})$/.test(m[1])) continue;
    if (/(?:credit|plan|plan\s+no\.?|sp|bmc|dp|bsb|a\/c|acc(?:ount)?|id|no\.?|ph)\s*[:#]?\s*$/i.test(text.slice(Math.max(0, (m.index ?? 0) - 20), m.index))) continue;
    out.push(m[1]);
  }
  return [...new Set(out)];
}

/**
 * Amount in cents. The spec is whole cents (63515), but an agent may send dollars: "$635.15", "1,114.66" or 635.15 —
 * anything with a decimal point is read as dollars (owner's Grok uploads, 28 Oct 2026).
 */
export function toCents(v: unknown): number {
  if (typeof v === "number") return Number.isInteger(v) ? v : Math.round(v * 100);
  const t = String(v ?? "").replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) return 0;
  return t.includes(".") ? Math.round(parseFloat(t) * 100) : parseInt(t, 10);
}

/**
 * Two copies of one bank transaction (owner, 28 Oct 2026: the CommBiz screen gives "STRIPE | STRIPE_VV…", Grok gives
 * "STRIPE STRIPE_VV…" or "DEPOSIT Ritchies …", and sometimes more text: "… 26AR920416HF2E5W /ROC/…/INV-183965").
 * Same date and amount, and the texts are the same apart from spaces / "|" / a leading DEPOSIT, or one continues the other.
 */
const norm = (t: string) => t.toLowerCase().replace(/^\s*deposit\s+/, "").replace(/[^a-z0-9]/g, "");
export function sameTxn(x: BankLine, y: BankLine): boolean {
  if (x.d !== y.d || x.a !== y.a) return false;
  const a = norm(x.text), b = norm(y.text);
  if (!a || !b) return false;
  return a === b || (a.length >= 10 && b.startsWith(a)) || (b.length >= 10 && a.startsWith(b));
}

/** One line per transaction: copies are joined (the longer text, every invoice / SP number). */
export function collapse(lines: BankLine[]): BankLine[] {
  const out: BankLine[] = [];
  for (const l of lines) {
    const m = out.find((o) => sameTxn(o, l));
    if (!m) { out.push({ ...l, inv: [...l.inv], sp: [...l.sp] }); continue; }
    if (l.text.length > m.text.length) m.text = l.text;
    m.inv = [...new Set([...m.inv, ...l.inv])];
    m.sp = [...new Set([...m.sp, ...l.sp])];
  }
  return out;
}

const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86400000;
const key = (l: BankLine) => `${l.d}|${l.a}|${l.text}`;

/** Saved lines + new ones: no duplicates, only the last 10 days (from `today`), newest 5000 at most. */
export function mergeLines(saved: BankLine[], add: BankLine[], today: string): { lines: BankLine[]; added: number } {
  const seen = new Set(saved.map(key));
  let added = 0;
  const all = [...saved];
  for (const l of add) if (!seen.has(key(l))) { seen.add(key(l)); all.push(l); added++; }
  const from = dayNum(today) - KEEP_DAYS;
  const lines = collapse(all.filter((l) => dayNum(l.d) >= from)).sort((x, y) => x.d.localeCompare(y.d)).slice(-MAX);
  return { lines, added };
}

/** The lines of exactly this amount within 3 days of the date (the bar picks: same date wins, else the only one). */
export function linesFor(lines: BankLine[], q: { d: string; a: number }): BankLine[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.d) || !(q.a > 0)) return [];
  const t = dayNum(q.d);
  // lines saved before 2 Nov 2026 have only "INV-…" numbers: read again
  return collapse(lines.filter((l) => l.a === q.a && Math.abs(dayNum(l.d) - t) <= 3)).slice(0, 10)
    .map((l) => (l.inv.length ? l : { ...l, inv: invNums(l.text) }));
}
