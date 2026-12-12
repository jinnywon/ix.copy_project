import "server-only";
import { xeroGet, xeroGetAll, xeroPost } from "./xero";
import type { OrgCode } from "./orgs";
import type { AuditResult } from "./audit";
import { addPayload, noticeOf, planNotices, removePayload, type Notice, type NoticeRow, type XInvoice, type XRepeating } from "./invoice-notice-core";

// Reads for lib/invoice-notice-core.ts and the writes (Bulk actions → Apply, History → Undo). See the core file.

export interface NoticeStats { invoices: number; repeating: number; withNotice: number; withNoticeNotSending: number }

/** Rows for the invoices dated `date` (YYYY-MM-DD) — read only. */
export async function planInvoiceNotices(org: OrgCode, date: string): Promise<NoticeRow[]> {
  return (await planInvoiceNoticesWithStats(org, date)).rows;
}

export async function planInvoiceNoticesWithStats(org: OrgCode, date: string): Promise<{ rows: NoticeRow[]; stats: NoticeStats }> {
  const [y, m, d] = date.split("-").map(Number);
  const reps = (await xeroGet<{ RepeatingInvoices?: XRepeating[] }>(org, "/RepeatingInvoices")).RepeatingInvoices ?? [];
  const { items } = await xeroGetAll<XInvoice>(org, "/Invoices", "Invoices", {
    where: `Type=="ACCREC"&&Date==DateTime(${y},${m},${d})`,
    Statuses: "AUTHORISED,DRAFT",
  });
  const live = reps.filter((r) => r.Status !== "DELETED" && (r.Type ?? "ACCREC") === "ACCREC");
  const withN = live.filter((r) => noticeOf(r));
  return {
    rows: planNotices(live, items, date),
    stats: { invoices: items.length, repeating: live.length, withNotice: withN.length, withNoticeNotSending: withN.filter((r) => !r.ApprovedForSending).length },
  };
}

async function invoicesById(org: OrgCode, ids: string[]): Promise<Map<string, XInvoice>> {
  const out = new Map<string, XInvoice>();
  for (let i = 0; i < ids.length; i += 40) {
    const d = await xeroGet<{ Invoices?: XInvoice[] }>(org, "/Invoices", { IDs: ids.slice(i, i + 40).join(",") });
    for (const inv of d.Invoices ?? []) out.set(inv.InvoiceID, inv);
  }
  return out;
}

interface Saved { InvoiceID?: string; ValidationErrors?: { Message?: string }[]; HasErrors?: boolean }

async function postInvoices(org: OrgCode, payloads: { InvoiceID: string }[], key: string): Promise<Map<string, string | null>> {
  const res = new Map<string, string | null>();
  for (let i = 0; i < payloads.length; i += 50) {
    const part = payloads.slice(i, i + 50);
    try {
      const { json } = await xeroPost<{ Invoices?: Saved[] }>(org, "/Invoices", { Invoices: part }, { params: { summarizeErrors: "false" }, idempotencyKey: `${key}-${i}` });
      (json.Invoices ?? []).forEach((s, j) => {
        const err = s.ValidationErrors?.map((v) => v.Message).filter(Boolean).join("; ");
        res.set(part[j].InvoiceID, err || null);
      });
    } catch (e) {
      for (const p of part) res.set(p.InvoiceID, e instanceof Error ? e.message : String(e));
    }
  }
  return res;
}

/** Adds the NOTICE to the chosen rows that are still "ok" when looked at again now. */
export async function applyInvoiceNotices(org: OrgCode, rows: NoticeRow[], batchId: string): Promise<AuditResult[]> {
  const cur = await invoicesById(org, rows.map((r) => r.id));
  const todo: { row: NoticeRow; payload: ReturnType<typeof addPayload> }[] = [];
  const results: AuditResult[] = [];
  for (const r of rows) {
    const inv = cur.get(r.id);
    if (!inv) { results.push({ contactId: r.id, invoiceId: r.id, before: r.before, after: r.after, ok: false, error: "Invoice not found" }); continue; }
    todo.push({ row: r, payload: addPayload(inv, r.notice) });
  }
  const saved = await postInvoices(org, todo.map((t) => t.payload), batchId);
  for (const t of todo) {
    const err = saved.get(t.row.id);
    results.push({ contactId: t.row.id, invoiceId: t.row.id, before: t.row.before, after: t.row.after, ok: err === null, ...(err ? { error: err } : {}), op: t.row.notice });
  }
  return results;
}

/** Undo: takes the added NOTICE line off again (where it is still there). */
export async function undoInvoiceNotices(org: OrgCode, done: AuditResult[], batchId: string): Promise<AuditResult[]> {
  const cur = await invoicesById(org, done.map((r) => r.invoiceId ?? r.contactId));
  const todo: { r: AuditResult; payload: NonNullable<ReturnType<typeof removePayload>> }[] = [];
  const results: AuditResult[] = [];
  for (const r of done) {
    const id = r.invoiceId ?? r.contactId;
    const inv = cur.get(id);
    const p = inv ? removePayload(inv, r.op as Notice) : null;
    if (!p) { results.push({ contactId: id, invoiceId: id, before: r.after, after: r.before, ok: false, error: "NOTICE line not found any more" }); continue; }
    todo.push({ r, payload: p });
  }
  const saved = await postInvoices(org, todo.map((t) => t.payload), batchId);
  for (const t of todo) {
    const id = t.r.invoiceId ?? t.r.contactId;
    const err = saved.get(id);
    results.push({ contactId: id, invoiceId: id, before: t.r.after, after: t.r.before, ok: err === null, ...(err ? { error: err } : {}) });
  }
  return results;
}
