// Pure helpers for Xero report and invoice-detail JSON (no network, safe to unit test).

interface ReportCell { Value?: string }
interface ReportRow { RowType: string; Title?: string; Cells?: ReportCell[]; Rows?: ReportRow[] }
export interface XeroReport { ReportName?: string; ReportTitles?: string[]; Rows?: ReportRow[] }

export interface PnlLine {
  kind: "heading" | "row" | "total" | "highlight";
  label: string;
  amount: number | null;
  /** every period column, as Xero orders them (newest first when periods > 0) */
  amounts: (number | null)[];
}

const num = (v?: string) => {
  if (v === undefined || v === "") return null;
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

/**
 * Flatten a Xero ProfitAndLoss report (single period) into display lines.
 * Titled sections become heading + rows + total; untitled sections (Gross Profit, Net Profit) become highlights.
 */
export function flattenPnl(report: XeroReport): PnlLine[] {
  const lines: PnlLine[] = [];
  for (const section of report.Rows ?? []) {
    if (section.RowType !== "Section") continue;
    const title = section.Title?.trim() ?? "";
    if (title) lines.push({ kind: "heading", label: title, amount: null, amounts: [] });
    for (const row of section.Rows ?? []) {
      const [label, ...values] = row.Cells ?? [];
      const amounts = values.map((v) => num(v?.Value));
      const line = { label: label?.Value ?? "", amount: amounts[0] ?? null, amounts };
      if (row.RowType === "SummaryRow") lines.push({ kind: "total", ...line });
      else if (row.RowType === "Row") lines.push({ kind: title ? "row" : "highlight", ...line });
    }
  }
  return lines;
}

/**
 * Month-by-month P&L (owner, 13 Nov 2026: "Aug, Sep, Oct each shown"). A range of whole months from..to becomes one
 * Xero call: the last month with periods = months − 1, timeframe MONTH. null when the range isn't whole months or is
 * 1 or more than 12 months. `labels` oldest first ("Aug 2026").
 */
export function monthCompare(from: string, to: string): { fromDate: string; toDate: string; periods: number; labels: string[] } | null {
  const f = /^(\d{4})-(\d{2})-01$/.exec(from), t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(to);
  if (!f || !t) return null;
  const ty = Number(t[1]), tm = Number(t[2]);
  if (Number(t[3]) !== new Date(Date.UTC(ty, tm, 0)).getUTCDate()) return null;
  const n = (ty - Number(f[1])) * 12 + tm - Number(f[2]) + 1;
  if (n < 2 || n > 12) return null;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const labels = Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(Number(f[1]), Number(f[2]) - 1 + i, 1));
    return `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  });
  return { fromDate: `${t[1]}-${t[2]}-01`, toDate: to, periods: n - 1, labels };
}

// ---- Invoice detail ----

export interface XeroInvoiceDetail {
  InvoiceID: string;
  InvoiceNumber?: string;
  Reference?: string;
  Type: string;
  Status: string;
  Contact?: { ContactID?: string; Name?: string; EmailAddress?: string };
  DateString?: string;
  DueDateString?: string;
  FullyPaidOnDate?: string;
  SubTotal?: number;
  TotalTax?: number;
  Total?: number;
  AmountDue?: number;
  AmountPaid?: number;
  AmountCredited?: number;
  SentToContact?: boolean;
  LineItems?: { Description?: string; Quantity?: number; UnitAmount?: number; LineAmount?: number; AccountCode?: string }[];
  Payments?: { PaymentID: string; Date?: string; Amount?: number; Reference?: string }[];
  CreditNotes?: { CreditNoteID: string; CreditNoteNumber?: string; Total?: number; AppliedAmount?: number; DateString?: string }[];
}

/** Xero sometimes returns "/Date(1717200000000+0000)/" instead of an ISO string. */
export function xeroDate(value?: string): string {
  if (!value) return "";
  const ms = /\/Date\((-?\d+)/.exec(value);
  if (ms) return new Date(Number(ms[1])).toISOString().slice(0, 10);
  return value.slice(0, 10);
}

export function toDetail(inv: XeroInvoiceDetail) {
  return {
    id: inv.InvoiceID,
    number: inv.InvoiceNumber ?? "",
    reference: inv.Reference ?? "",
    type: inv.Type,
    status: inv.Status,
    contact: inv.Contact?.Name ?? "",
    contactId: inv.Contact?.ContactID ?? "",
    contactEmail: inv.Contact?.EmailAddress ?? "",
    date: xeroDate(inv.DateString),
    dueDate: xeroDate(inv.DueDateString),
    fullyPaidOn: xeroDate(inv.FullyPaidOnDate),
    sentToContact: inv.SentToContact ?? false,
    subTotal: inv.SubTotal ?? 0,
    tax: inv.TotalTax ?? 0,
    total: inv.Total ?? 0,
    amountDue: inv.AmountDue ?? 0,
    amountPaid: inv.AmountPaid ?? 0,
    amountCredited: inv.AmountCredited ?? 0,
    lines: (inv.LineItems ?? []).map((l) => ({
      description: l.Description ?? "",
      quantity: l.Quantity ?? 0,
      unitAmount: l.UnitAmount ?? 0,
      amount: l.LineAmount ?? 0,
      accountCode: l.AccountCode ?? "",
    })),
    payments: (inv.Payments ?? []).map((p) => ({
      id: p.PaymentID,
      date: xeroDate(p.Date),
      amount: p.Amount ?? 0,
      reference: p.Reference ?? "",
    })),
    credits: (inv.CreditNotes ?? []).map((c) => ({
      id: c.CreditNoteID,
      number: c.CreditNoteNumber ?? "",
      date: xeroDate(c.DateString),
      amount: c.AppliedAmount ?? c.Total ?? 0,
    })),
  };
}

export type InvoiceDetail = ReturnType<typeof toDetail>;
