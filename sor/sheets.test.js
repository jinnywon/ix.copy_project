import assert from "node:assert/strict";
import test from "node:test";
import { availableYears, summarise, winRate } from "./metrics.js";
import { calculate, visitPrice } from "./pricing.js";

const quote = {
  team: "S2", manager: "Example", kind: "Regular", number: "A-101",
  received_date: "2025-12-31", sent_date: "2026-03-31", approved_date: "2026-04-01", approved: true
};
const data = {
  quotes: [quote, {...quote, manager: "", kind: "Reg One off", approved: false},
    {...quote, team: "S1", sent_date: "2026-06-30", kind: "Non-Reg One off"}],
  terminations: [{team: "S2", requested_date: "2026-06-30", ended_date: "2026-07-01"}],
  refunds: [{team: "S2", refund_date: "2026-10-01"}, {team: "S1", refund_date: ""}]
};

test("Use each event's own quarter, and require both approval and a date", () => {
  const report = summarise(data, ["S2"], 2026);
  assert.deepEqual(report.total, {received: 0, sent: 2, approved: 1, requested: 1, ended: 1, refunded: 1});
  assert.equal(report.previous.received, 2);
  assert.equal(report.quarters[0].sent, 2);
  assert.equal(report.quarters[1].approved, 1);
  assert.equal(report.quarters[1].requested, 1);
  assert.equal(report.quarters[2].ended, 1);
  assert.equal(report.quarters[3].refunded, 1);
  assert.equal(report.missing.refunded, 0);
  assert.equal(report.byManager.get("Unassigned").sent, 1);
  assert.equal(report.byType.get("Reg One off").sent, 1);
  assert.equal(winRate(report.quarters[1]), "—");
  assert.deepEqual(availableYears(data, 2028), [2028, 2027, 2026, 2025]);
});

test("Dashboard uses underlying counts and quarter filters, without averaging team percentages", () => {
  const teams = ["S1", "S2", "S3", "S4", "S5"];
  const report = summarise(data, teams, 2026, 2);
  assert.equal(report.total.sent, 1);
  assert.equal(report.total.approved, 2);
  assert.equal(report.annual.sent, 3);
  assert.equal(report.teamRows.get("S3").received, 0);
  assert.equal(report.missing.refunded, 1);
  assert.equal(winRate(report.annual), "66.67%");
  assert.equal(winRate(report.total), "200.00%");
  assert.equal(report.repeated.length, 1);
  assert.equal(report.repeated[0].team, "S2");
});

test("Number warnings respect team boundaries and skip missing identifiers", () => {
  const quotes = ["", "TBD", "-", "n/a", "N/A", "tbd"].map(number => ({...quote, number}));
  quotes.push(quote, {...quote, team: "S1"});
  const summary = () => summarise({...data, quotes}, ["S1", "S2"], 2026);
  assert.equal(summary().repeated.length, 0);
  quotes.push({...quote, number: " a – 101 ", sent_date: "2024-01-01", approved: false});
  assert.equal(summary().repeated.length, 1);
  assert.equal(summary().total.sent, 8);
});

test("Helper uses cents, rounds GST once on the subtotal and keeps one-off wording", () => {
  const result = calculate([
    {service: "Example A", frequency: "Fortnightly", price: "125.50"},
    {service: "Example B", frequency: "Custom", price: "80.05", visits: "5"}
  ]);
  assert.equal(result.yearly, 366325);
  assert.equal(result.monthly, 30527);
  assert.equal(result.tax, 36633);
  assert.equal(result.inc, 402958);
  assert.match(result.text, /5 visits per year/);
  const single = calculate([{service: "", frequency: "One-off", price: "10"}]);
  assert.equal(single.inc, 1100);
  assert.doesNotMatch(single.text, /per annum/);
});

test("An incomplete service cannot produce copyable totals", () => {
  for (const price of ["", "-1", "0.001", "1e5", "1,25"]) assert.equal(visitPrice(price), null);
  assert.equal(visitPrice(".05"), 5);
  for (const visits of ["", 0, -1, 1.5, 1000]) {
    const result = calculate([{frequency: "Weekly", price: "50", service: ""},
      {frequency: "Custom", price: "1", service: "", visits}]);
    assert.equal(result.inc, undefined);
    assert.equal(result.text, undefined);
  }
});
