import { test } from "node:test";
import assert from "node:assert/strict";
import { addPayload, noticeOf, planNotices, removePayload, type XInvoice, type XLine, type XRepeating } from "../lib/invoice-notice-core.ts";

const N4 = { ItemCode: "/4", Description: "PRICE INCREASE NOTICE\n\nWe would like to inform you" };
const rep = (id: string, sending: boolean, lines: XLine[] = [N4, { Description: "Weekly", Quantity: 1, UnitAmount: 100 }]): XRepeating =>
  ({ RepeatingInvoiceID: id, Status: "AUTHORISED", ApprovedForSending: sending, LineItems: lines });
const inv = (id: string, repId: string, extra: Partial<XInvoice> = {}): XInvoice => ({
  InvoiceID: id, InvoiceNumber: "INV-" + id, Type: "ACCREC", Status: "AUTHORISED", RepeatingInvoiceID: repId, Contact: { Name: "SP " + id },
  LineItems: [{ LineItemID: "L1", Description: "Weekly", Quantity: 1, UnitAmount: 100, AccountCode: "200", TaxType: "OUTPUT" }], ...extra,
});

test("noticeOf: only a /4 /3 /43 PRICE INCREASE NOTICE line", () => {
  assert.deepEqual(noticeOf(rep("r", false)), { itemCode: "/4", description: N4.Description });
  assert.equal(noticeOf(rep("r", false, [{ ItemCode: "/5", Description: "PRICE INCREASE NOTICE" }])), null);
  assert.equal(noticeOf(rep("r", false, [{ Description: "Weekly" }])), null);
});

test("planNotices: Approve / Draft templates only; skips sent, paid and ones that already have a NOTICE", () => {
  const reps = [rep("a", false), rep("b", true), rep("c", false), rep("d", false), rep("e", false), rep("f", false, [{ Description: "Weekly" }])];
  const invs = [
    inv("1", "a"), inv("2", "b"), inv("3", "c", { SentToContact: true }), inv("4", "d", { AmountPaid: 10 }),
    inv("5", "e", { LineItems: [{ Description: "PRICE INCREASE NOTICE x" }] }), inv("6", "f"), inv("7", "zz"), inv("8", "a", { Status: "PAID" }),
  ];
  const rows = planNotices(reps, invs);
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [["1", "ok"], ["3", "sent"], ["4", "paid"], ["5", "already"]]);
});

test("addPayload puts the NOTICE first and keeps every line with its id; removePayload takes it off", () => {
  const i = inv("1", "a");
  const n = { itemCode: "/4", description: N4.Description };
  const p = addPayload(i, n);
  assert.equal(p.LineItems.length, 2);
  assert.deepEqual(p.LineItems[0], { ItemCode: "/4", Description: N4.Description });
  assert.equal(p.LineItems[1].LineItemID, "L1");
  assert.equal(p.LineItems[1].UnitAmount, 100);
  const after: XInvoice = { ...i, LineItems: [{ LineItemID: "N", ...N4 }, ...(i.LineItems ?? [])] };
  assert.deepEqual(removePayload(after, n)?.LineItems.map((l) => l.LineItemID), ["L1"]);
  assert.equal(removePayload(i, n), null);
});

test("templateOf: without RepeatingInvoiceID, by contact, then by reference", async () => {
  const { templateOf, refFor } = await import("../lib/invoice-notice-core.ts");
  assert.equal(refFor("S3 [Month Year]", "2026-11-30"), "S3 November 2026");
  const a: XRepeating = { RepeatingInvoiceID: "a", Contact: { ContactID: "c1" }, Reference: "S3 [Month Year]" };
  const b: XRepeating = { RepeatingInvoiceID: "b", Contact: { ContactID: "c1" }, Reference: "G2 [Month Year]" };
  const c: XRepeating = { RepeatingInvoiceID: "c", Contact: { ContactID: "c2" }, Reference: "S5 [Month Year]" };
  const i = (cid: string, ref: string): XInvoice => ({ InvoiceID: "x", Contact: { ContactID: cid }, Reference: ref });
  assert.equal(templateOf(i("c2", "anything"), [a, b, c], "2026-11-30")?.RepeatingInvoiceID, "c");
  assert.equal(templateOf(i("c1", "G2 November 2026"), [a, b, c], "2026-11-30")?.RepeatingInvoiceID, "b");
  assert.equal(templateOf(i("c1", "X November 2026"), [a, b, c], "2026-11-30"), undefined);
});

test("missingNotices: unsent, no NOTICE, from SP 11297 on, no-increase sites out, code by rule", async () => {
  const { missingNotices } = await import("../lib/invoice-notice-core.ts");
  const mk = (n: string, name: string, extra: Partial<XInvoice> = {}): XInvoice => ({ InvoiceID: n, InvoiceNumber: n, Type: "ACCREC", Status: "AUTHORISED", Contact: { Name: name }, SubTotal: 500, LineItems: [{ Description: "Weekly" }], ...extra });
  const rows = missingNotices([
    mk("1", "*Fracks Developments"), mk("2", "SP 100100 (x)"), mk("3", "SP 11297 (5 Holdsworth)"), mk("4", "SP 99334 (y)", { SentToContact: true }),
    mk("5", "SP 12345 (z)", { LineItems: [{ Description: "PRICE INCREASE NOTICE" }] }), mk("6", "SP 6376 (14-16 Onslow)"), mk("7", "SP 50845 (361 Sussex)"),
    mk("8", "Strata Edge (x)", { SubTotal: 2500 }), mk("9", "SP 70000 (w)", { LineItems: [{ Description: "Weekly ||" }] }), mk("10", "sp (1 Loftus)"),
  ]);
  assert.deepEqual(rows.map((r) => [r.number, r.code]), [["3", "/4"], ["7", "/43"], ["9", "/3"], ["8", "/3"]]);
});

test("missingNotices: RQ / LR / month code lines are passed", async () => {
  const { missingNotices } = await import("../lib/invoice-notice-core.ts");
  const mk = (n: string, d: string): XInvoice => ({ InvoiceID: n, InvoiceNumber: n, Type: "ACCREC", Status: "AUTHORISED", Contact: { Name: "SP 2" + n + " (x)" }, SubTotal: 100, LineItems: [{ Description: "Weekly" }, { Description: d }] });
  const rows = missingNotices([mk("1", "RQ 5%"), mk("2", "LR"), mk("3", "1126"), mk("4", "R0726"), mk("5", "Bins Mon"), mk("6", "Cleaning 0826"), mk("7", "0526"), mk("8", "330.00 per month\n\n0626")]);
  assert.deepEqual(rows.map((r) => r.number), ["5", "6", "7", "8"]);
});

test("noticeConflicts: NOTICE together with RQ / LR / month code, invoices (unsent) and repeating", async () => {
  const { noticeConflicts } = await import("../lib/invoice-notice-core.ts");
  const N: XLine = { ItemCode: "/4", Description: "PRICE INCREASE NOTICE x" };
  const inv = (n: string, lines: XLine[], extra: Partial<XInvoice> = {}): XInvoice => ({ InvoiceID: n, InvoiceNumber: n, Type: "ACCREC", Status: "AUTHORISED", Contact: { Name: "C" + n }, LineItems: lines, ...extra });
  const rows = noticeConflicts(
    [inv("1", [N, { Description: "RQ 5%" }]), inv("2", [N, { Description: "Weekly" }]), inv("3", [{ Description: "1126" }]), inv("4", [N, { Description: "R0626" }], { SentToContact: true })],
    [{ RepeatingInvoiceID: "r", Contact: { Name: "R1" }, Reference: "S3", LineItems: [N, { Description: "LR" }] }],
  );
  assert.deepEqual(rows.map((r) => [r.where, r.number, r.pass]), [["invoice", "1", "RQ"], ["repeating", "S3", "LR"]]);
});

test("month code counts only on a line of its own with no item and no amount", async () => {
  const { missingNotices } = await import("../lib/invoice-notice-core.ts");
  const mk = (n: string, l: XLine): XInvoice => ({ InvoiceID: n, InvoiceNumber: n, Type: "ACCREC", Status: "AUTHORISED", Contact: { Name: "SP 3" + n + " (x)" }, SubTotal: 100, LineItems: [{ Description: "Weekly", UnitAmount: 100 }, l] });
  const rows = missingNotices([mk("1", { Description: "0626" }), mk("2", { Description: "0626", ItemCode: "Maintenance", UnitAmount: 330 }), mk("3", { Description: "R1126" })]);
  assert.deepEqual(rows.map((r) => r.number), ["2"]);
});
