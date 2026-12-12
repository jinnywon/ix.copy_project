// Repeating (sales) invoice totals — pure logic, unit tested.
import { xeroDate } from "./reports.ts"; // .ts so the node test runner can load it

export interface XeroRepeating {
  RepeatingInvoiceID: string;
  Type?: string; // ACCREC (sales) | ACCPAY (bills)
  Status?: string; // DRAFT | AUTHORISED | DELETED
  ApprovedForSending?: boolean;
  Contact?: { Name?: string };
  Reference?: string;
  LineItems?: { Description?: string; ItemCode?: string; Quantity?: number; LineAmount?: number }[];
  Total?: number;
  SubTotal?: number;
  Schedule?: { Period?: number; Unit?: string; NextScheduledDate?: string; EndDate?: string };
}

export interface RepeatingSummary {
  templates: number;
  perRun: number; // sum of one run of every template, incl. GST
  perRunNet: number; // same, excl. GST
  monthly: number; // monthly equivalent incl. GST (weekly × 52/12, every 3 months ÷ 3, …)
  monthlyNet: number; // same, excl. GST
  willBe: { draft: number; approved: number; approvedAndSent: number };
  frequencies: { label: string; count: number; perRun: number }[];
  nextRun: string; // earliest next scheduled date
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** How many runs of this schedule happen per month on average. 0 for unknown schedules. */
export function runsPerMonth(unit?: string, period?: number): number {
  const p = period && period > 0 ? period : 1;
  if (unit === "MONTHLY") return 1 / p;
  if (unit === "WEEKLY") return 52 / 12 / p;
  return 0;
}

export function scheduleLabel(unit?: string, period?: number): string {
  const p = period && period > 0 ? period : 1;
  const u = unit === "WEEKLY" ? "Week" : unit === "MONTHLY" ? "Month" : unit ?? "?";
  return `Every ${p} ${u}${p > 1 ? "s" : ""}`;
}

/** Active sales templates: not deleted, and not past their end date. */
export function isActive(r: XeroRepeating, today: string): boolean {
  if ((r.Type ?? "ACCREC") !== "ACCREC" || r.Status === "DELETED") return false;
  const end = xeroDate(r.Schedule?.EndDate);
  return !end || end >= today;
}

export function summarise(all: XeroRepeating[], today: string): RepeatingSummary {
  const rows = all.filter((r) => isActive(r, today));
  const freq = new Map<string, { count: number; perRun: number }>();
  let perRun = 0, perRunNet = 0, monthly = 0, monthlyNet = 0, next = "";
  const willBe = { draft: 0, approved: 0, approvedAndSent: 0 };

  for (const r of rows) {
    const total = r.Total ?? 0;
    const k = runsPerMonth(r.Schedule?.Unit, r.Schedule?.Period);
    perRun += total;
    perRunNet += r.SubTotal ?? 0;
    monthly += total * k;
    monthlyNet += (r.SubTotal ?? 0) * k;
    if (r.Status === "DRAFT") willBe.draft++;
    else if (r.ApprovedForSending) willBe.approvedAndSent++;
    else willBe.approved++;
    const label = scheduleLabel(r.Schedule?.Unit, r.Schedule?.Period);
    const f = freq.get(label) ?? { count: 0, perRun: 0 };
    f.count++;
    f.perRun += total;
    freq.set(label, f);
    const n = xeroDate(r.Schedule?.NextScheduledDate);
    if (n && (!next || n < next)) next = n;
  }

  return {
    templates: rows.length,
    perRun: round2(perRun),
    perRunNet: round2(perRunNet),
    monthly: round2(monthly),
    monthlyNet: round2(monthlyNet),
    willBe,
    frequencies: [...freq.entries()]
      .map(([label, f]) => ({ label, count: f.count, perRun: round2(f.perRun) }))
      .sort((a, b) => b.count - a.count),
    nextRun: next,
  };
}

// ---- Repeating-based sales groups (organisations without invoice-based monthly sales, e.g. Timeless Clean) ----

export interface LineCounts {
  all: number; // every line
  described: number; // lines with a description that is not just a separator (".", "-", blank)
  priced: number; // lines with a non-zero amount
}
export interface RepeatingGroup {
  key: string;
  label: string;
  gross: number;
  net: number;
  count: number; // templates
  lines?: LineCounts; // lines inside those templates (FOC = one template listing every FOC site)
}

export function lineCounts(rows: XeroRepeating[]): LineCounts {
  const lines = rows.flatMap((r) => r.LineItems ?? []);
  const isSeparator = (d?: string) => !d || /^[\s.\-_=*]*$/.test(d);
  return {
    all: lines.length,
    described: lines.filter((l) => !isSeparator(l.Description) && l.ItemCode !== ".").length,
    priced: lines.filter((l) => (l.LineAmount ?? 0) !== 0).length,
  };
}

/**
 * Timeless Clean (owner's sheet, 1 Oct 2026), by contact name of the active repeating templates:
 *   Invoices only = contact starts "- .."  ·  FOC = contact starts "-" (not "- ..")  ·  Timeless Clean only = the rest (key "cash").
 * The old one-template bundles "- FOC (Residential)" and "- Invoices only" are left out of every group: their sites now
 * have their own templates, so counting both would double them (owner, 1 Oct 2026).
 */
/** Timeless Clean's old one-template bundles, replaced by one template per site (owner, 1 Oct 2026). */
export const OLD_BUNDLES = ["- foc (residential)", "- invoices only"];

export function timelessCleanGroups(all: XeroRepeating[], today: string): RepeatingGroup[] {
  const name = (r: XeroRepeating) => (r.Contact?.Name ?? "").trim().toLowerCase();
  const rows = all.filter((r) => isActive(r, today) && !OLD_BUNDLES.includes(name(r)));
  const isInvoicesOnly = (r: XeroRepeating) => /^-\s*\.\./.test(name(r));
  const isFoc = (r: XeroRepeating) => !isInvoicesOnly(r) && name(r).startsWith("-");
  const group = (key: string, label: string, pick: (r: XeroRepeating) => boolean): RepeatingGroup => {
    const hit = rows.filter(pick);
    return {
      key,
      label,
      gross: round2(hit.reduce((s, r) => s + (r.Total ?? 0), 0)),
      net: round2(hit.reduce((s, r) => s + (r.SubTotal ?? 0), 0)),
      count: hit.length,
      lines: lineCounts(hit),
    };
  };
  return [
    group("all", "All (repeating total)", () => true),
    group("foc", "FOC", isFoc),
    group("invoices-only", "Invoices only", isInvoicesOnly),
    group("cash", "only", (r) => !isFoc(r) && !isInvoicesOnly(r)),
  ];
}

export interface TemplateRow {
  id: string;
  contact: string;
  reference: string;
  schedule: string;
  nextRun: string;
  willBe: "Draft" | "Approved" | "Approved for sending";
  total: number; // one run, incl. GST
  net: number; // one run, excl. GST
  monthly: number; // monthly equivalent incl. GST
  monthlyNet: number;
}

/** Active sales templates as a list (the Repeating tab's per-organisation table). */
export function templateRows(all: XeroRepeating[], today: string): TemplateRow[] {
  return all
    .filter((r) => isActive(r, today))
    .map((r) => {
      const perMonth = runsPerMonth(r.Schedule?.Unit, r.Schedule?.Period);
      return {
        id: r.RepeatingInvoiceID,
        contact: r.Contact?.Name ?? "",
        reference: r.Reference ?? "",
        schedule: scheduleLabel(r.Schedule?.Unit, r.Schedule?.Period),
        nextRun: xeroDate(r.Schedule?.NextScheduledDate),
        willBe: r.Status === "DRAFT" ? "Draft" : r.ApprovedForSending ? "Approved for sending" : "Approved",
        total: round2(r.Total ?? 0),
        net: round2(r.SubTotal ?? 0),
        monthly: round2((r.Total ?? 0) * perMonth),
        monthlyNet: round2((r.SubTotal ?? 0) * perMonth),
      };
    });
}
