import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteOf, sameQuotes, type SQTemplate } from "../lib/same-quotes.ts";

const t = (id: string, lines: [string, number, string?][], tax = "Exclusive", status = "AUTHORISED"): SQTemplate => ({
  RepeatingInvoiceID: id, Type: "ACCREC", Status: status, Contact: { Name: id }, LineAmountTypes: tax,
  LineItems: lines.map(([d, a, item]) => ({ Description: d, LineAmount: a, ItemCode: item })),
});

test("same quotes: lines above the dashed line, extras out (owner, 1 Nov 2026)", () => {
  // SP 17971: 145.44 + 191.03 + 141.70, memo, dashed line, exCleaning 33.90
  const sp = t("SP 17971", [["Fortnightly Clean", 145.44, "Cleaning"], ["Weekly Bins", 191.03, "bm"], ["Lawn", 141.7, "Gardening"], ["Vacuum & mop", 0], ["------------------", 0, "."], ["*Extra visit", 33.9, "exCleaning"]]);
  assert.deepEqual(quoteOf(sp), { quote: 47817, extras: 3390 });
  // no dashed line: ex… items are the extras
  assert.deepEqual(quoteOf(t("x", [["Clean", 100, "Cleaning"], ["Extra", 20, "exGarden"]])), { quote: 10000, extras: 2000 });
});

test("same quotes: only amounts shared by 2+ live sales templates, same tax type", () => {
  const list = [
    t("SP 75573", [["Clean", 449.92]]), t("SP 78615", [["Clean", 409.02], ["Bins", 40.9], ["-----", 0], ["ex", 50, "exCleaning"]]),
    t("Other", [["Clean", 300]]), t("Incl", [["Clean", 449.92]], "Inclusive"), t("Draft", [["Clean", 300]], "Exclusive", "DRAFT"),
  ];
  const g = sameQuotes(list);
  assert.equal(g.length, 1);
  assert.equal(g[0].quote, 44992);
  assert.deepEqual(g[0].rows.map((r) => r.name), ["SP 75573", "SP 78615"]);
});
