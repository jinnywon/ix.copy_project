import { test } from "node:test";
import assert from "node:assert/strict";
import { linesNet, previewOp, restorePayload, xeroPayload, type CurrentInvoice } from "../lib/invoice-plan.ts";

const draft: CurrentInvoice = {
  id: "i-31", number: "INV-13031", status: "DRAFT", type: "ACCREC", contactName: "- One off jobs",
  date: "2026-09-27", dueDate: "", reference: "104/279 Avoca St Randwick", amountPaid: 0, updatedAt: "t1",
  lines: [{ lineItemId: "l1", description: "104/279 Avoca St Randwick\nBruce", quantity: 1, unitAmount: 385, itemCode: "Cleaning", accountCode: "200", taxType: "OUTPUT" }],
};

test("update: the owner's INV-13031 by hand — 100% disc, approve, ref 'address - 385', due +7 days", () => {
  const op = {
    kind: "update" as const, invoiceId: "i-31", approve: true, reference: "104/279 Avoca St Randwick - 385",
    lines: [{ ...draft.lines[0], discountRate: 100 }],
  };
  const row = previewOp(op, draft);
  assert.deepEqual(row.problems, []);
  assert.equal(row.totalBefore, 385);
  assert.equal(row.totalAfter, 0);
  assert.deepEqual(row.changes.map((c) => c.field), ["Status", "Due date", "Reference", "Lines"]);
  assert.deepEqual(xeroPayload(op, draft), {
    InvoiceID: "i-31", DueDate: "2026-10-04", Reference: "104/279 Avoca St Randwick - 385", Status: "AUTHORISED",
    LineItems: [{ LineItemID: "l1", Description: "104/279 Avoca St Randwick\nBruce", Quantity: 1, UnitAmount: 385, ItemCode: "Cleaning", AccountCode: "200", TaxType: "OUTPUT", DiscountRate: 100 }],
  });
  assert.equal((xeroPayload(op, draft, true).LineItems as { LineAmount: number }[])[0].LineAmount, 0);
  assert.deepEqual(restorePayload(draft, op), {
    InvoiceID: "i-31", Reference: "104/279 Avoca St Randwick",
    LineItems: [{ LineItemID: "l1", Description: "104/279 Avoca St Randwick\nBruce", Quantity: 1, UnitAmount: 385, ItemCode: "Cleaning", AccountCode: "200", TaxType: "OUTPUT" }],
  });
});

test("create: due date defaults to 7 days after the invoice date", () => {
  const op = { kind: "create" as const, contactId: "c", contactName: "- One off jobs", date: "2026-09-30", status: "AUTHORISED" as const,
    lines: [{ description: "x", quantity: 2, unitAmount: 50, discountRate: 10 }] };
  assert.equal(xeroPayload(op, undefined).DueDate, "2026-10-07");
  assert.equal(previewOp(op).totalAfter, 90);
  assert.equal(linesNet(op.lines), 90);
});

test("problems: delete only drafts, void not paid, nothing to change, bad dates", () => {
  const paid = { ...draft, status: "PAID", amountPaid: 100 };
  assert.match(previewOp({ kind: "delete", invoiceId: "i-31" }, paid).problems[0], /Only drafts/);
  assert.match(previewOp({ kind: "void", invoiceId: "i-31" }, paid).problems[0], /Can't void/);
  assert.match(previewOp({ kind: "update", invoiceId: "i-31", reference: draft.reference }, draft).problems[0], /Nothing would change/);
  assert.match(previewOp({ kind: "update", invoiceId: "i-31", date: "27/09/2026" }, draft).problems[0], /YYYY-MM-DD/);
  assert.match(previewOp({ kind: "void", invoiceId: "x" }).problems[0], /not found/);
  assert.equal(previewOp({ kind: "void", invoiceId: "i-31" }, { ...draft, status: "PAID", amountPaid: 0 }).problems.length, 0); // $0 paid
});

test("update: move a draft to the FOC contact (only drafts)", () => {
  const op = { kind: "update" as const, invoiceId: "i-31", contactId: "c-foc", contactName: "- One off jobs (FOC)" };
  const row = previewOp(op, draft);
  assert.deepEqual(row.problems, []);
  assert.deepEqual(row.changes[0], { field: "Contact", before: "- One off jobs", after: "- One off jobs (FOC)" });
  assert.deepEqual(xeroPayload(op, draft), { InvoiceID: "i-31", Contact: { ContactID: "c-foc" } });
  assert.match(previewOp(op, { ...draft, status: "AUTHORISED" }).problems[0], /only change on a draft/);
});
