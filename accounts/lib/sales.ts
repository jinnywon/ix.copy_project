import "server-only";
import type { OrgCode } from "./orgs";
import { xeroGetAll } from "./xero";
import { monthRange, recentMonths } from "./months";
import { computeSegments, lineAmounts, wwTotal, type SegDoc, type Segment } from "./segments";
import { oneOffPrice, TEAM_RULES_FROM, teamSales, type TeamSales } from "./team-sales";

export { recentMonths };

// Monthly sales, by invoice date (owner, 28 Sep 2026: voided invoices are NOT sales):
//   sales invoices (awaiting payment + paid) − sales credit notes − overpayments − prepayments.
// Xero's "Receivable Invoice Summary" Gross total also counts voided invoices, so it = this total + `voided`.
// Reconciled on Aug 2026 to the cent for TCCS, TPM and TF that way; SOR was 246.87 (0.009%) under the report
// (report has ~20 more lines than the API returns).

export interface MonthSales {
  org: OrgCode;
  month: string; // YYYY-MM
  invoiceCount: number; // incl. voided
  voidedCount: number;
  voided: { gross: number; net: number }; // voided invoices — not in any amount here (Xero's report includes them)
  creditCount: number; // credit notes + overpayments + prepayments
  gross: number; // incl. GST
  net: number; // excl. GST
  outstanding: number; // still unpaid today on those invoices, less unused credit
  segments: Segment[]; // per-org breakdown (lib/segments.ts); empty for orgs without one
  liveInvoices: number; // sales invoices issued this month, not voided
  ww: { gross: number; net: number; invoices: number }; // documents with "ww" (not "www") in the reference
  www: { gross: number; net: number; invoices: number }; // documents with "www" in the reference
  wwNoR: { gross: number; net: number; invoices: number }; // "ww" without "wwr…" (shown for TF)
  teams: TeamSales | null; // by team / person from the reference type (lib/team-sales.ts) — from Sep 2026
}

interface Doc {
  Status: string;
  InvoiceNumber?: string;
  CreditNoteNumber?: string;
  DateString?: string;
  Total?: number;
  SubTotal?: number;
  AmountDue?: number;
  RemainingCredit?: number;
  Reference?: string;
  Contact?: { Name?: string };
  LineAmountTypes?: string;
  LineItems?: { AccountCode?: string; Description?: string; LineAmount?: number; TaxAmount?: number }[];
}

function toSegDoc(d: Doc, sign: 1 | -1): SegDoc {
  return {
    sign,
    number: d.InvoiceNumber ?? d.CreditNoteNumber ?? (sign === 1 ? "invoice" : "credit"),
    date: (d.DateString ?? "").slice(0, 10),
    invoice: sign === 1 && d.Status !== "VOIDED",
    contact: d.Contact?.Name ?? "",
    reference: d.Reference ?? "",
    gross: d.Total ?? 0,
    net: d.SubTotal ?? 0,
    lines: (d.LineItems ?? [])
      .filter((l) => l.AccountCode)
      .map((l) => ({ account: l.AccountCode!, description: l.Description, ...lineAmounts(l.LineAmount ?? 0, l.TaxAmount ?? 0, d.LineAmountTypes) })),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const monthWhere = (month: string) => {
  const { y, m, lastDay } = monthRange(month);
  return `Date>=DateTime(${y},${m},1) AND Date<=DateTime(${y},${m},${lastDay})`;
};
const cache = new Map<string, { at: number; data: MonthSales }>();

export async function monthSales(org: OrgCode, month: string, currentMonth: string): Promise<MonthSales> {
  const key = `${org}:${month}`;
  // Past months rarely change; the current month moves every day.
  const ttl = month >= currentMonth ? 10 * 60_000 : 6 * 3_600_000;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.data;

  const range = monthWhere(month);
  const live = `(Status=="AUTHORISED" OR Status=="PAID")`;
  // 4 requests per month; callers run one month per org at a time (Xero allows 5 concurrent per org).
  const [inv, cn, ov, pp] = await Promise.all([
    // Full invoices (not summaryOnly): the breakdown needs line account codes.
    xeroGetAll<Doc>(org, "/Invoices", "Invoices", { where: `Type=="ACCREC" AND ${range}`, Statuses: "AUTHORISED,PAID,VOIDED" }, 30),
    xeroGetAll<Doc>(org, "/CreditNotes", "CreditNotes", { where: `Type=="ACCRECCREDIT" AND ${live} AND ${range}` }, 30),
    xeroGetAll<Doc>(org, "/Overpayments", "Overpayments", { where: `Type=="RECEIVE-OVERPAYMENT" AND ${live} AND ${range}` }, 30),
    xeroGetAll<Doc>(org, "/Prepayments", "Prepayments", { where: `Type=="RECEIVE-PREPAYMENT" AND ${live} AND ${range}` }, 30),
  ]);
  const sum = (rows: Doc[], f: (d: Doc) => number | undefined) => rows.reduce((s, d) => s + (f(d) ?? 0), 0);
  const credits = [...cn.items, ...ov.items, ...pp.items];
  const issued = inv.items.filter((d) => d.Status !== "VOIDED");
  const voided = inv.items.filter((d) => d.Status === "VOIDED");
  const segDocs = [...issued.map((d) => toSegDoc(d, 1)), ...credits.map((d) => toSegDoc(d, -1))];

  const data: MonthSales = {
    org,
    month,
    invoiceCount: inv.items.length,
    voidedCount: voided.length,
    voided: { gross: round2(sum(voided, (d) => d.Total)), net: round2(sum(voided, (d) => d.SubTotal)) },
    creditCount: credits.length,
    gross: round2(sum(issued, (d) => d.Total) - sum(credits, (d) => d.Total)),
    net: round2(sum(issued, (d) => d.SubTotal) - sum(credits, (d) => d.SubTotal)),
    outstanding: round2(sum(issued, (d) => d.AmountDue) - sum(credits, (d) => d.RemainingCredit)),
    segments: computeSegments(org, segDocs, month),
    liveInvoices: issued.length,
    ww: wwTotal(segDocs, "ww"),
    www: wwTotal(segDocs, "www"),
    wwNoR: wwTotal(segDocs, "wwNoR"),
    teams: month >= TEAM_RULES_FROM ? teamSales(org, segDocs, month) : null,
  };
  cache.set(key, { at: Date.now(), data });
  return data;
}

export interface OneOffSales { net: number; gross: number; invoices: number; noPrice: number }
const oneOffCache = new Map<string, { at: number; data: OneOffSales | null }>();

/**
 * Timeless Clean one-off jobs in a month (owner's sheet, 1 Oct 2026 — part of the www line from Sep 2026): its PAID
 * invoices dated that month. They are $0 (100% discount), so the amount is the price at the end of the reference
 * ("2/16 Warners Ave North Bondi - 430" → 430, excl. GST; incl. GST = × 1.1). null when Timeless Clean is not connected.
 */
export async function timelessCleanOneOffs(month: string, currentMonth: string): Promise<OneOffSales | null> {
  if (month < TEAM_RULES_FROM) return null;
  const ttl = month >= currentMonth ? 10 * 60_000 : 6 * 3_600_000;
  const hit = oneOffCache.get(month);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  let data: OneOffSales | null = null;
  try {
    const { items } = await xeroGetAll<{ Reference?: string }>("TC", "/Invoices", "Invoices", {
      where: `Type=="ACCREC" AND ${monthWhere(month)}`,
      Statuses: "PAID",
      summaryOnly: "true",
    }, 5);
    let net = 0, noPrice = 0;
    for (const d of items) {
      const p = oneOffPrice(d.Reference ?? "");
      if (p === null) noPrice++;
      else net += p;
    }
    data = { net: round2(net), gross: round2(net * 1.1), invoices: items.length - noPrice, noPrice };
  } catch {
    data = null; // not connected / Xero unreachable — shown as blank
  }
  oneOffCache.set(month, { at: Date.now(), data });
  return data;
}

/** Run tasks with at most `limit` in flight (Xero allows 5 concurrent calls per organisation). */
export async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]();
      }
    }),
  );
  return out;
}
