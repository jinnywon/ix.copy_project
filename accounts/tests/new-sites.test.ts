import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSites, repeatingPayload, siteHeading, validateOptions } from "../lib/new-sites.ts";

const OWNER_TEXT = `*- APRIL GROUP (606/50 Holt St Surry Hills)
5 days a week
150/650

*- Kennedy Learmont (208/354 Eastern Valley Way)
Weekly - Friday
50.00/216.66
Sanitary bin x1 - 19.00

*- Hills Co (502/2 Hills St Surry Hills)
Fortnightly - W1
60.00/130.00

*- ACE Body Corporate (Suite 2, 442 Darling St Balmain)
Monthly 40.00

*- Oxford Agency (40 Flinders St Darlinghurst)
Wednesday, Friday
270.45/1,171.96
`;

test("parseSites: the owner's pasted format (28 Sep 2026)", () => {
  const s = parseSites(OWNER_TEXT);
  assert.equal(s.length, 5);
  assert.deepEqual(s.map((x) => x.problems), [[], [], [], [], []]);
  assert.equal(s[0].name, "*- APRIL GROUP (606/50 Holt St Surry Hills)");
  assert.deepEqual(s[0].lines, [{
    description: "APRIL GROUP\n606/50 Holt St Surry Hills\n5 days a week\n\n150/650",
    unitAmount: 650, itemCode: "Cleaning", accountCode: "200",
  }]);
  // "Weekly - Friday" is a note, "Sanitary bin x1 - 19.00" an extra Washroom line
  assert.equal(s[1].lines[0].description, "Kennedy Learmont\n208/354 Eastern Valley Way\nWeekly - Friday\n\n50.00/216.66");
  assert.equal(s[1].lines[0].unitAmount, 216.66);
  assert.deepEqual(s[1].lines[1], { description: "Sanitary bin x1", unitAmount: 19, itemCode: "Washroom", accountCode: "215" });
  assert.equal(s[2].lines.length, 1); // "Fortnightly - W1" is not an amount
  assert.equal(s[2].lines[0].unitAmount, 130);
  assert.equal(s[3].lines[0].unitAmount, 40);
  assert.equal(s[4].lines[0].unitAmount, 1171.96); // thousands separator
});

test("parseSites: problems are reported, not guessed", () => {
  const [noAmount, twoAmounts] = parseSites("*- X (1 A St)\nWeekly\n\n*- Y\n10/43\n20/86");
  assert.match(noAmount.problems[0], /No amount/);
  assert.match(twoAmounts.problems[0], /Two amounts/);
});

test("siteHeading splits name and address", () => {
  assert.deepEqual(siteHeading("*- IB Property (G/48 Chandos St St Leonards)"), ["IB Property", "G/48 Chandos St St Leonards"]);
  assert.deepEqual(siteHeading("*- Plain Name"), ["Plain Name"]);
});

test("repeatingPayload: monthly, due 15 days, 100% discount → Approve only, even if sending was asked", () => {
  const [site] = parseSites("*- A (1 B St)\nDaily\n10/43.33");
  const v = validateOptions({ email: "info@timelesscommercial.com.au", startDate: "2026-09-30", dueDays: 15, discountRate: 100, reference: "[Month Year]" });
  assert.ok("options" in v);
  const p = repeatingPayload("c-1", site, v.options);
  assert.deepEqual(p.Schedule, { Period: 1, Unit: "MONTHLY", DueDate: 15, DueDateType: "DAYSAFTERBILLDATE", StartDate: "2026-09-30" });
  assert.equal(p.Status, "AUTHORISED");
  assert.equal(p.ApprovedForSending, false); // $0 → Approve only
  assert.equal(p.MarkAsSent, false);
  assert.equal(p.Reference, "[Month Year]");
  assert.deepEqual(p.LineItems[0], { Description: "A\n1 B St\nDaily\n\n10/43.33", Quantity: 1, UnitAmount: 43.33, ItemCode: "Cleaning", AccountCode: "200", TaxType: "OUTPUT", LineAmount: 43.33, DiscountRate: 100 });
});

test("validateOptions rejects bad input", () => {
  assert.ok("error" in validateOptions({ email: "nope", startDate: "2026-09-30", dueDays: 15, discountRate: 100 }));
  assert.ok("error" in validateOptions({ email: "a@b.co", startDate: "30/09/2026", dueDays: 15, discountRate: 100 }));
  assert.ok("error" in validateOptions({ email: "a@b.co", startDate: "2026-09-30", dueDays: 15, discountRate: 120 }));
});

test("repeatingPayload: the three discount styles Xero is tried with", () => {
  const [site] = parseSites("*- A\n10/100");
  const v = validateOptions({ email: "a@b.co", startDate: "2026-09-30", dueDays: 15, discountRate: 100, reference: "" });
  assert.ok("options" in v);
  const line = (style: "gross" | "amount" | "plain") => {
    const { Description: _d, ...rest } = repeatingPayload("c", site, v.options, style).LineItems[0];
    return rest;
  };
  assert.deepEqual(line("gross"), { Quantity: 1, UnitAmount: 100, ItemCode: "Cleaning", AccountCode: "200", TaxType: "OUTPUT", LineAmount: 100, DiscountRate: 100 });
  assert.deepEqual(line("amount"), { Quantity: 1, UnitAmount: 100, ItemCode: "Cleaning", AccountCode: "200", TaxType: "OUTPUT", DiscountAmount: 100 });
  assert.deepEqual(line("plain"), { Quantity: 1, UnitAmount: 100, ItemCode: "Cleaning", DiscountRate: 100 });
});

test("repeatingPayload: approve for sending is kept when the invoice is not $0", () => {
  const [site] = parseSites("*- A\n10/100");
  const v = validateOptions({ email: "a@b.co", startDate: "2026-09-30", dueDays: 15, discountRate: 0, reference: "", approveForSending: true });
  assert.ok("options" in v);
  assert.equal(repeatingPayload("c", site, v.options).ApprovedForSending, true);
});

test("repeatingPayload: Save as draft", () => {
  const [site] = parseSites("*- A\n10/100");
  const v = validateOptions({ email: "a@b.co", startDate: "2026-09-30", dueDays: 15, discountRate: 100, reference: "", draft: true, approveForSending: true });
  assert.ok("options" in v);
  const p = repeatingPayload("c", site, v.options);
  assert.equal(p.Status, "DRAFT");
  assert.equal(p.ApprovedForSending, false);
});
