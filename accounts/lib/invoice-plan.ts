// Command box (Timeless Clean → Bulk actions): the AI turns a written request into a list of invoice changes; this
// module checks that list against Xero's current invoices, shows before → after, and builds the Xero payloads.
// Pure — unit tested. Nothing here talks to Xero.
//
// Allowed changes (owner, 29 Sep 2026: "anything I ask in words", one-offs included), sales invoices only:
//   create · update (reference, dates, lines, approve) · void (approved) · delete (drafts).
// Payments, bank, contacts, bills and emailing are not possible from here.

import { addDays, DUE_DAYS } from "./one-off.ts"; // .ts so the node test runner can load it

export interface PlanLine {
  lineItemId?: string;
  description: string;
  quantity: number;
  unitAmount: number; // excl. GST
  discountRate?: number; // 0–100
  itemCode?: string;
  accountCode?: string;
  taxType?: string;
}

export type PlanOp =
  | { kind: "create"; contactId: string; contactName: string; date: string; dueDate?: string; reference?: string; status: "DRAFT" | "AUTHORISED"; lines: PlanLine[] }
  | { kind: "update"; invoiceId: string; contactId?: string; contactName?: string; reference?: string; date?: string; dueDate?: string; approve?: boolean; lines?: PlanLine[] }
  | { kind: "void"; invoiceId: string }
  | { kind: "delete"; invoiceId: string };

/** An invoice as it is in Xero right now (what an update / void / delete is checked against). */
export interface CurrentInvoice {
  id: string;
  number: string;
  status: string; // DRAFT | SUBMITTED | AUTHORISED | PAID | VOIDED | DELETED
  type: string; // ACCREC = sales
  contactName: string;
  date: string;
  dueDate: string;
  reference: string;
  lines: PlanLine[];
  amountPaid: number;
  updatedAt: string; // Xero UpdatedDateUTC — an apply skips invoices changed since the preview
}

export interface PreviewRow {
  action: "create" | "update" | "void" | "delete";
  invoice: string; // number, or "new"
  contact: string;
  changes: { field: string; before: string; after: string }[];
  totalBefore: number | null; // excl. GST, after discounts
  totalAfter: number | null;
  problems: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const lineNet = (l: PlanLine) => round2(l.quantity * l.unitAmount * (1 - (l.discountRate ?? 0) / 100));
export const linesNet = (ls: PlanLine[]) => round2(ls.reduce((s, l) => s + lineNet(l), 0));

const showLine = (l: PlanLine) =>
  `${l.description.replace(/\n/g, " / ")} · ${l.quantity} × ${l.unitAmount.toFixed(2)}${l.discountRate ? ` · disc ${l.discountRate}%` : ""}` +
  `${l.itemCode ? ` · ${l.itemCode}` : ""}${l.accountCode ? ` (${l.accountCode})` : ""}`;
const showLines = (ls: PlanLine[]) => ls.map(showLine).join("\n");

function lineProblems(ls: PlanLine[]): string[] {
  const out: string[] = [];
  if (!ls.length) out.push("No lines");
  for (const l of ls) {
    if (!(l.quantity > 0)) out.push(`Quantity must be above 0 (${l.description.slice(0, 30)})`);
    if (!(l.unitAmount >= 0)) out.push(`Price must be 0 or more (${l.description.slice(0, 30)})`);
    if (l.discountRate !== undefined && !(l.discountRate >= 0 && l.discountRate <= 100)) out.push("Discount must be 0–100%");
  }
  return out;
}

/** Check one change against the invoice it touches and describe it before → after. */
export function previewOp(op: PlanOp, cur?: CurrentInvoice): PreviewRow {
  const problems: string[] = [];
  if (op.kind === "create") {
    if (!DATE.test(op.date)) problems.push("Invoice date must be YYYY-MM-DD");
    if (op.dueDate && !DATE.test(op.dueDate)) problems.push("Due date must be YYYY-MM-DD");
    problems.push(...lineProblems(op.lines));
    const due = op.dueDate ?? (DATE.test(op.date) ? addDays(op.date, DUE_DAYS) : "");
    return {
      action: "create", invoice: "new", contact: op.contactName, problems,
      changes: [
        { field: "Status", before: "", after: op.status === "AUTHORISED" ? "Approved" : "Draft" },
        { field: "Date", before: "", after: op.date },
        { field: "Due date", before: "", after: due },
        { field: "Reference", before: "", after: op.reference ?? "" },
        { field: "Lines", before: "", after: showLines(op.lines) },
      ],
      totalBefore: null,
      totalAfter: linesNet(op.lines),
    };
  }

  if (!cur) {
    return { action: op.kind, invoice: op.invoiceId, contact: "", changes: [], totalBefore: null, totalAfter: null, problems: ["Invoice not found"] };
  }
  const base = { invoice: cur.number, contact: cur.contactName, totalBefore: linesNet(cur.lines) };
  if (cur.type !== "ACCREC") problems.push("Only sales invoices can be changed here");

  if (op.kind === "void") {
    if (cur.status !== "AUTHORISED" && cur.status !== "SUBMITTED" && !(cur.status === "PAID" && cur.amountPaid === 0)) {
      problems.push(`Can't void a ${cur.status} invoice${cur.amountPaid ? " with payments" : ""}`);
    }
    return { ...base, action: "void", changes: [{ field: "Status", before: cur.status, after: "VOIDED" }], totalAfter: 0, problems };
  }
  if (op.kind === "delete") {
    if (cur.status !== "DRAFT" && cur.status !== "SUBMITTED") problems.push(`Only drafts can be deleted (this one is ${cur.status}) — void it instead`);
    return { ...base, action: "delete", changes: [{ field: "Status", before: cur.status, after: "DELETED" }], totalAfter: 0, problems };
  }

  // update
  if (!["DRAFT", "SUBMITTED", "AUTHORISED"].includes(cur.status)) problems.push(`A ${cur.status} invoice can't be edited`);
  if (cur.amountPaid > 0 && op.lines) problems.push("Lines can't change on an invoice with payments");
  if (op.date && !DATE.test(op.date)) problems.push("Invoice date must be YYYY-MM-DD");
  if (op.dueDate && !DATE.test(op.dueDate)) problems.push("Due date must be YYYY-MM-DD");
  if (op.lines) problems.push(...lineProblems(op.lines));
  const changes: PreviewRow["changes"] = [];
  const date = op.date ?? cur.date;
  if (op.approve && cur.status !== "AUTHORISED") changes.push({ field: "Status", before: cur.status, after: "AUTHORISED" });
  if (op.contactId && op.contactName !== cur.contactName) {
    if (cur.status !== "DRAFT" && cur.status !== "SUBMITTED") problems.push("The contact can only change on a draft");
    changes.push({ field: "Contact", before: cur.contactName, after: op.contactName ?? op.contactId });
  }
  if (op.date && op.date !== cur.date) changes.push({ field: "Date", before: cur.date, after: op.date });
  const due = op.dueDate ?? (op.approve && !cur.dueDate && DATE.test(date) ? addDays(date, DUE_DAYS) : undefined);
  if (due && due !== cur.dueDate) changes.push({ field: "Due date", before: cur.dueDate, after: due });
  if (op.reference !== undefined && op.reference !== cur.reference) changes.push({ field: "Reference", before: cur.reference, after: op.reference });
  if (op.lines) {
    const before = showLines(cur.lines), after = showLines(op.lines);
    if (before !== after) changes.push({ field: "Lines", before, after });
  }
  if (!changes.length) problems.push("Nothing would change");
  return { ...base, action: "update", changes, totalAfter: op.lines ? linesNet(op.lines) : base.totalBefore, problems };
}

const xeroLine = (l: PlanLine, withLineAmount: boolean) => ({
  ...(l.lineItemId ? { LineItemID: l.lineItemId } : {}),
  Description: l.description,
  Quantity: l.quantity,
  UnitAmount: l.unitAmount,
  ...(l.itemCode ? { ItemCode: l.itemCode } : {}),
  ...(l.accountCode ? { AccountCode: l.accountCode } : {}),
  ...(l.taxType ? { TaxType: l.taxType } : {}),
  ...(l.discountRate ? { DiscountRate: l.discountRate } : {}),
  ...(withLineAmount && l.discountRate ? { LineAmount: lineNet(l) } : {}),
});

/**
 * The Xero body for one change. `withLineAmount` also sends the discounted line total — used as a retry when Xero
 * answers "The line total … does not match" (seen on its repeating-invoice API with discounts).
 */
export function xeroPayload(op: PlanOp, cur: CurrentInvoice | undefined, withLineAmount = false): Record<string, unknown> {
  if (op.kind === "create") {
    return {
      Type: "ACCREC",
      Contact: { ContactID: op.contactId },
      Date: op.date,
      DueDate: op.dueDate ?? addDays(op.date, DUE_DAYS),
      LineAmountTypes: "Exclusive",
      Status: op.status,
      ...(op.reference ? { Reference: op.reference } : {}),
      LineItems: op.lines.map((l) => xeroLine(l, withLineAmount)),
    };
  }
  if (op.kind === "void") return { InvoiceID: op.invoiceId, Status: "VOIDED" };
  if (op.kind === "delete") return { InvoiceID: op.invoiceId, Status: "DELETED" };
  const date = op.date ?? cur?.date ?? "";
  const due = op.dueDate ?? (op.approve && !cur?.dueDate && date ? addDays(date, DUE_DAYS) : undefined);
  return {
    InvoiceID: op.invoiceId,
    ...(op.contactId ? { Contact: { ContactID: op.contactId } } : {}),
    ...(op.date ? { Date: op.date } : {}),
    ...(due ? { DueDate: due } : {}),
    ...(op.reference !== undefined ? { Reference: op.reference } : {}),
    ...(op.approve ? { Status: "AUTHORISED" } : {}),
    ...(op.lines ? { LineItems: op.lines.map((l) => xeroLine(l, withLineAmount)) } : {}),
  };
}

/** What Undo puts back for an update: the fields the change touched, as they were. */
export function restorePayload(cur: CurrentInvoice, touched: PlanOp): Record<string, unknown> {
  if (touched.kind !== "update") return {};
  return {
    InvoiceID: cur.id,
    ...(touched.date ? { Date: cur.date } : {}),
    ...(touched.dueDate || touched.approve ? (cur.dueDate ? { DueDate: cur.dueDate } : {}) : {}),
    ...(touched.reference !== undefined ? { Reference: cur.reference } : {}),
    ...(touched.lines ? { LineItems: cur.lines.map((l) => xeroLine(l, false)) } : {}),
  };
}
