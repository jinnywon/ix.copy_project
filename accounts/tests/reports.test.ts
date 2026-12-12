import { test } from "node:test";
import assert from "node:assert/strict";
import { ageByContact, agingBucket, parseInvoiceQuery, type InvoiceRow } from "../lib/invoices.ts";
import { flattenPnl, monthCompare, toDetail, xeroDate } from "../lib/reports.ts";

const row = (contact: string, amountDue: number, daysOverdue: number, dueDate = "2026-09-01"): InvoiceRow => ({
  id: Math.random().toString(), number: "", reference: "", contact, contactId: contact, status: "AUTHORISED",
  date: "", dueDate, total: amountDue, amountDue, amountPaid: 0, daysOverdue,
});

test("agingBucket boundaries", () => {
  assert.equal(agingBucket(0), "current");
  assert.equal(agingBucket(1), "d1_30");
  assert.equal(agingBucket(30), "d1_30");
  assert.equal(agingBucket(31), "d31_60");
  assert.equal(agingBucket(90), "d61_90");
  assert.equal(agingBucket(91), "d90plus");
});

test("ageByContact groups, totals and sorts by overdue", () => {
  const { contacts, totals } = ageByContact([
    row("A", 100, 0), row("A", 50.1, 45, "2026-08-01"), row("B", 500, 120), row("C", 0, 200),
  ]);
  assert.deepEqual(contacts.map((c) => c.contact), ["B", "A"]); // C owes nothing
  assert.equal(contacts[1].invoiceCount, 2);
  assert.equal(contacts[1].oldestDueDate, "2026-08-01");
  assert.equal(contacts[1].overdue, 50.1);
  assert.equal(contacts[1].total, 150.1);
  assert.equal(totals.total, 650.1);
  assert.equal(totals.d90plus, 500);
  assert.equal(totals.overdue, 550.1);
});

test("parseInvoiceQuery validates input", () => {
  assert.ok("query" in parseInvoiceQuery(new URLSearchParams("status=authorised,paid&type=accpay")));
  assert.ok("error" in parseInvoiceQuery(new URLSearchParams("status=NOPE")));
  assert.ok("error" in parseInvoiceQuery(new URLSearchParams("contactId=x\") OR 1==1")));
  assert.ok("error" in parseInvoiceQuery(new URLSearchParams("dateFrom=2026-1-1")));
});

test("flattenPnl turns sections into headings, rows, totals and highlights", () => {
  const lines = flattenPnl({
    Rows: [
      { RowType: "Header", Cells: [{ Value: "" }, { Value: "Sep 26" }] },
      { RowType: "Section", Title: "Income", Rows: [
        { RowType: "Row", Cells: [{ Value: "Sales" }, { Value: "1000.50" }] },
        { RowType: "SummaryRow", Cells: [{ Value: "Total Income" }, { Value: "1000.50" }] },
      ] },
      { RowType: "Section", Title: "", Rows: [{ RowType: "Row", Cells: [{ Value: "Net Profit" }, { Value: "-20.00" }] }] },
    ],
  });
  assert.deepEqual(lines, [
    { kind: "heading", label: "Income", amount: null, amounts: [] },
    { kind: "row", label: "Sales", amount: 1000.5, amounts: [1000.5] },
    { kind: "total", label: "Total Income", amount: 1000.5, amounts: [1000.5] },
    { kind: "highlight", label: "Net Profit", amount: -20, amounts: [-20] },
  ]);
});

test("xeroDate handles ISO and /Date()/ formats", () => {
  assert.equal(xeroDate("2026-08-12T00:00:00"), "2026-08-12");
  assert.equal(xeroDate("/Date(1786492800000+0000)/"), "2026-08-12");
  assert.equal(xeroDate(undefined), "");
});

test("toDetail maps payments and credits", () => {
  const d = toDetail({
    InvoiceID: "i", Type: "ACCREC", Status: "PAID", Total: 165, AmountDue: 0, AmountPaid: 165,
    Payments: [{ PaymentID: "p", Date: "/Date(1786492800000+0000)/", Amount: 165 }],
    CreditNotes: [{ CreditNoteID: "c", CreditNoteNumber: "CN-1", AppliedAmount: 10 }],
  });
  assert.deepEqual(d.payments, [{ id: "p", date: "2026-08-12", amount: 165, reference: "" }]);
  assert.equal(d.credits[0].amount, 10);
});

test("monthCompare: Aug–Oct = one Xero call for October with 2 more periods", () => {
  assert.deepEqual(monthCompare("2026-08-01", "2026-10-31"), {
    fromDate: "2026-10-01", toDate: "2026-10-31", periods: 2, labels: ["Aug 2026", "Sep 2026", "Oct 2026"],
  });
  assert.deepEqual(monthCompare("2025-11-01", "2026-01-31")?.labels, ["Nov 2025", "Dec 2025", "Jan 2026"]);
  assert.equal(monthCompare("2026-10-01", "2026-10-31"), null); // one month
  assert.equal(monthCompare("2026-08-02", "2026-10-31"), null); // not the 1st
  assert.equal(monthCompare("2026-08-01", "2026-10-30"), null); // not month end
  assert.equal(monthCompare("2025-01-01", "2026-10-31"), null); // over 12 months
});

test("flattenPnl keeps every period column", () => {
  const lines = flattenPnl({ Rows: [{ RowType: "Section", Title: "Income", Rows: [
    { RowType: "Row", Cells: [{ Value: "Sales" }, { Value: "30" }, { Value: "20" }, { Value: "10" }] },
  ] }] });
  assert.deepEqual(lines[1].amounts, [30, 20, 10]);
  assert.equal(lines[1].amount, 30);
});
