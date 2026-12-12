// "Accounts repeating Clients (same quotes)" on Client list (owner, 1 Nov 2026): repeating invoices whose regular amount
// is the same as another client's in the same organisation — a bank line of that amount then has several matches, so
// reconciling is slow. Goal: no two clients on the same amount. Pure (unit tested).
//
// The regular amount = the lines above the dashed line ("-----" in the description); the extras are under it. A template
// without a dashed line: every line except "ex…" items (exCleaning, exGarden … — the extras, as Invoice Review counts them).

export interface SQLine { Description?: string; ItemCode?: string; UnitAmount?: number; Quantity?: number; LineAmount?: number }
export interface SQTemplate {
  RepeatingInvoiceID: string;
  Type?: string;
  Status?: string;
  Reference?: string;
  Contact?: { Name?: string; ContactID?: string };
  LineItems?: SQLine[];
  Schedule?: { NextScheduledDateString?: string };
  LineAmountTypes?: string;
}
export interface SQRow { id: string; name: string; ref: string; next: string; quote: number; extras: number; tax: string }
export interface SQGroup { quote: number; rows: SQRow[] }

const cents = (l: SQLine) => Math.round((l.LineAmount ?? (l.UnitAmount ?? 0) * (l.Quantity ?? 1)) * 100);
const DASHES = /^[\s.]*-{5,}[\s.]*$/;

/** Regular amount and extras of one template, in cents. */
export function quoteOf(t: SQTemplate): { quote: number; extras: number } {
  const lines = t.LineItems ?? [];
  const cut = lines.findIndex((l) => DASHES.test(l.Description ?? "") || DASHES.test(l.ItemCode ?? ""));
  let quote = 0, extras = 0;
  lines.forEach((l, i) => {
    const extra = cut >= 0 ? i > cut : /^ex/i.test(l.ItemCode ?? "");
    if (extra) extras += cents(l); else quote += cents(l);
  });
  return { quote, extras };
}

/** Live sales repeating invoices sharing a regular amount with another one — smallest amount first. */
export function sameQuotes(list: SQTemplate[]): SQGroup[] {
  // the same figure as tax inclusive / exclusive is a different bank amount: grouped apart
  const by = new Map<string, SQRow[]>();
  for (const t of list) {
    if ((t.Type ?? "ACCREC") !== "ACCREC" || (t.Status ?? "AUTHORISED") !== "AUTHORISED") continue;
    const { quote, extras } = quoteOf(t);
    if (quote <= 0) continue;
    const row: SQRow = {
      id: t.RepeatingInvoiceID, name: t.Contact?.Name ?? "", ref: t.Reference ?? "", next: (t.Schedule?.NextScheduledDateString ?? "").slice(0, 10),
      quote, extras, tax: t.LineAmountTypes ?? "",
    };
    const k = `${quote}|${row.tax}`;
    by.set(k, [...(by.get(k) ?? []), row]);
  }
  return [...by.values()].filter((rows) => rows.length > 1).sort((a, b) => a[0].quote - b[0].quote || a[0].tax.localeCompare(b[0].tax))
    .map((rows) => ({ quote: rows[0].quote, rows: rows.sort((a, b) => a.name.localeCompare(b.name)) }));
}
