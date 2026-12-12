// Pure helpers for shaping Xero invoice data (no network, safe to unit test).

export interface XeroInvoice {
  InvoiceID: string;
  InvoiceNumber?: string;
  Reference?: string;
  Type: string;
  Status: string;
  Contact?: { ContactID?: string; Name?: string };
  DateString?: string;
  DueDateString?: string;
  Total?: number;
  AmountDue?: number;
  AmountPaid?: number;
  CurrencyCode?: string;
}

export interface InvoiceRow {
  id: string;
  number: string;
  reference: string;
  contact: string;
  contactId: string;
  status: string;
  date: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  total: number;
  amountDue: number;
  amountPaid: number;
  daysOverdue: number; // 0 when not overdue
}

export const ALLOWED_STATUSES = ["DRAFT", "SUBMITTED", "AUTHORISED", "PAID", "VOIDED", "DELETED"] as const;

export function ymd(value?: string): string {
  return value ? value.slice(0, 10) : "";
}

export function daysOverdue(dueDate: string, amountDue: number, today: string): number {
  if (!dueDate || amountDue <= 0) return 0;
  const diff = (Date.parse(today) - Date.parse(dueDate)) / 86_400_000;
  return diff > 0 ? Math.floor(diff) : 0;
}

export function toRow(inv: XeroInvoice, today: string): InvoiceRow {
  const dueDate = ymd(inv.DueDateString);
  const amountDue = inv.AmountDue ?? 0;
  return {
    id: inv.InvoiceID,
    number: inv.InvoiceNumber ?? "",
    reference: inv.Reference ?? "",
    contact: inv.Contact?.Name ?? "",
    contactId: inv.Contact?.ContactID ?? "",
    status: inv.Status,
    date: ymd(inv.DateString),
    dueDate,
    total: inv.Total ?? 0,
    amountDue,
    amountPaid: inv.AmountPaid ?? 0,
    daysOverdue: daysOverdue(dueDate, amountDue, today),
  };
}

/** Today in Sydney as YYYY-MM-DD (Xero dates are org-local, no timezone). */
export function sydneyToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(now);
}

/** Current hour (0–23) in Sydney. */
export function sydneyHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Sydney", hour: "2-digit", hourCycle: "h23" }).format(now));
}

/** Build a Xero `where` clause from simple filters. Values are validated first. */
export function buildWhere(opts: {
  type: "ACCREC" | "ACCPAY";
  contactId?: string;
  dateFrom?: string;
  dateTo?: string;
}): string {
  const parts = [`Type=="${opts.type}"`];
  if (opts.contactId) parts.push(`Contact.ContactID==guid("${opts.contactId}")`);
  const dt = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return `DateTime(${y},${m},${day})`;
  };
  if (opts.dateFrom) parts.push(`Date>=${dt(opts.dateFrom)}`);
  if (opts.dateTo) parts.push(`Date<=${dt(opts.dateTo)}`);
  return parts.join(" AND ");
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface InvoiceQuery {
  statuses: string[];
  type: "ACCREC" | "ACCPAY";
  contactId: string;
  dateFrom: string;
  dateTo: string;
  overdueOnly: boolean;
}

/** Validate invoice filters from a query string. Returns an error message or the parsed query. */
export function parseInvoiceQuery(q: URLSearchParams): { error: string } | { query: InvoiceQuery } {
  const statuses = (q.get("status") ?? "AUTHORISED").toUpperCase().split(",").filter(Boolean);
  const type = (q.get("type") ?? "ACCREC").toUpperCase();
  const contactId = q.get("contactId") ?? "";
  const dateFrom = q.get("dateFrom") ?? "";
  const dateTo = q.get("dateTo") ?? "";

  if (statuses.length === 0 || statuses.some((s) => !(ALLOWED_STATUSES as readonly string[]).includes(s)))
    return { error: `status must be one of ${ALLOWED_STATUSES.join(", ")}` };
  if (type !== "ACCREC" && type !== "ACCPAY") return { error: "type must be ACCREC or ACCPAY" };
  if (contactId && !GUID_RE.test(contactId)) return { error: "contactId must be a Xero ContactID (GUID)" };
  if ((dateFrom && !DATE_RE.test(dateFrom)) || (dateTo && !DATE_RE.test(dateTo)))
    return { error: "dates must be YYYY-MM-DD" };

  return { query: { statuses, type, contactId, dateFrom, dateTo, overdueOnly: q.get("overdue") === "1" } };
}

// ---- Aged receivables / payables (computed from unpaid invoices) ----

export const AGING_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export function agingBucket(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "current";
  if (daysOverdue <= 30) return "d1_30";
  if (daysOverdue <= 60) return "d31_60";
  if (daysOverdue <= 90) return "d61_90";
  return "d90plus";
}

export interface AgedContact {
  contactId: string;
  contact: string;
  invoiceCount: number;
  oldestDueDate: string;
  buckets: Record<AgingBucket, number>;
  overdue: number; // everything except "current"
  total: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function emptyBuckets(): Record<AgingBucket, number> {
  return { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
}

/** Group unpaid rows by contact, sorted by overdue amount (largest first). */
export function ageByContact(rows: InvoiceRow[]): { contacts: AgedContact[]; totals: Record<AgingBucket, number> & { overdue: number; total: number } } {
  const map = new Map<string, AgedContact>();
  for (const r of rows) {
    if (r.amountDue <= 0) continue;
    const key = r.contactId || r.contact;
    let c = map.get(key);
    if (!c) {
      c = { contactId: r.contactId, contact: r.contact, invoiceCount: 0, oldestDueDate: r.dueDate, buckets: emptyBuckets(), overdue: 0, total: 0 };
      map.set(key, c);
    }
    c.invoiceCount++;
    if (r.dueDate && (!c.oldestDueDate || r.dueDate < c.oldestDueDate)) c.oldestDueDate = r.dueDate;
    c.buckets[agingBucket(r.daysOverdue)] += r.amountDue;
    c.total += r.amountDue;
    if (r.daysOverdue > 0) c.overdue += r.amountDue;
  }

  const totals = { ...emptyBuckets(), overdue: 0, total: 0 };
  const contacts = [...map.values()].map((c) => {
    for (const b of AGING_BUCKETS) {
      c.buckets[b] = round2(c.buckets[b]);
      totals[b] += c.buckets[b];
    }
    c.overdue = round2(c.overdue);
    c.total = round2(c.total);
    totals.overdue += c.overdue;
    totals.total += c.total;
    return c;
  });
  for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = round2(totals[k]);

  contacts.sort((a, b) => b.overdue - a.overdue || b.total - a.total);
  return { contacts, totals };
}
