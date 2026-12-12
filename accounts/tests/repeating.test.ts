import { test } from "node:test";
import assert from "node:assert/strict";
import { isActive, runsPerMonth, scheduleLabel, summarise, type XeroRepeating } from "../lib/repeating.ts";

const r = (over: Partial<XeroRepeating>): XeroRepeating => ({
  RepeatingInvoiceID: Math.random().toString(),
  Type: "ACCREC",
  Status: "AUTHORISED",
  Total: 110,
  SubTotal: 100,
  Schedule: { Period: 1, Unit: "MONTHLY", NextScheduledDate: "2026-09-30T00:00:00" },
  ...over,
});

test("runsPerMonth converts schedules to a monthly rate", () => {
  assert.equal(runsPerMonth("MONTHLY", 1), 1);
  assert.equal(runsPerMonth("MONTHLY", 3), 1 / 3);
  assert.equal(runsPerMonth("WEEKLY", 1), 52 / 12);
  assert.equal(runsPerMonth("WEEKLY", 2), 26 / 12);
  assert.equal(runsPerMonth("MONTHLY", 0), 1); // bad period treated as 1
  assert.equal(runsPerMonth(undefined, 1), 0);
  assert.equal(scheduleLabel("MONTHLY", 1), "Every 1 Month");
  assert.equal(scheduleLabel("WEEKLY", 2), "Every 2 Weeks");
});

test("isActive drops deleted, bills and ended templates", () => {
  assert.equal(isActive(r({}), "2026-09-27"), true);
  assert.equal(isActive(r({ Status: "DELETED" }), "2026-09-27"), false);
  assert.equal(isActive(r({ Type: "ACCPAY" }), "2026-09-27"), false);
  assert.equal(isActive(r({ Schedule: { Unit: "MONTHLY", Period: 1, EndDate: "2026-08-31T00:00:00" } }), "2026-09-27"), false);
  // Xero's /Date(ms)/ form: 1790000000000 = 2026-09-21 (ended) · 1800000000000 = 2027-01-15 (still running)
  assert.equal(isActive(r({ Schedule: { Unit: "MONTHLY", Period: 1, EndDate: "/Date(1790000000000+0000)/" } }), "2026-09-27"), false);
  assert.equal(isActive(r({ Schedule: { Unit: "MONTHLY", Period: 1, EndDate: "/Date(1800000000000+0000)/" } }), "2026-09-27"), true);
});

test("summarise totals per run, monthly equivalent and 'invoice will be'", () => {
  const s = summarise(
    [
      r({ Total: 110, SubTotal: 100 }), // monthly, approved
      r({ Total: 55, SubTotal: 50, Status: "DRAFT" }),
      r({ Total: 12, SubTotal: 10, ApprovedForSending: true, Schedule: { Unit: "WEEKLY", Period: 1, NextScheduledDate: "2026-09-28T00:00:00" } }),
      r({ Total: 999, Status: "DELETED" }),
    ],
    "2026-09-27",
  );
  assert.equal(s.templates, 3);
  assert.equal(s.perRun, 177);
  assert.equal(s.perRunNet, 160);
  assert.equal(s.monthly, Math.round((110 + 55 + 12 * 52 / 12) * 100) / 100); // 217
  assert.equal(s.monthlyNet, Math.round((100 + 50 + 10 * 52 / 12) * 100) / 100);
  assert.deepEqual(s.willBe, { draft: 1, approved: 1, approvedAndSent: 1 });
  assert.deepEqual(s.frequencies[0], { label: "Every 1 Month", count: 2, perRun: 165 });
  assert.equal(s.nextRun, "2026-09-28");
});

test("Timeless Clean groups: the old bundles are left out (owner, 1 Oct 2026)", async () => {
  const { timelessCleanGroups } = await import("../lib/repeating.ts");
  const g = timelessCleanGroups(
    [
      r({ Contact: { Name: "- FOC (Residential)" }, Total: 10372.96, SubTotal: 10372.96 }),
      r({ Contact: { Name: "- Invoices only" }, Total: 26153.65, SubTotal: 23776.05 }),
      r({ Contact: { Name: "1/1 Frances St Randwick" }, Total: 195, SubTotal: 195 }),
      r({ Contact: { Name: "1/10 Punch St Mosman" }, Total: 216.67, SubTotal: 216.67 }),
      r({ Contact: { Name: "Old place" }, Total: 999, Status: "DELETED" }), // not counted
      r({ Contact: { Name: "Focus Street" }, Total: 100, SubTotal: 100 }), // "Focus" is not FOC → cash
    ],
    "2026-09-27",
  );
  const by = Object.fromEntries(g.map((x) => [x.key, [x.gross, x.count]]));
  assert.deepEqual(by, {
    all: [511.67, 3], // "- FOC (Residential)" and "- Invoices only" are not counted
    foc: [0, 0],
    "invoices-only": [0, 0],
    cash: [511.67, 3], // "Focus Street" is not FOC → only
  });
});

test("lineCounts: all lines, described (no separators), priced", async () => {
  const { lineCounts } = await import("../lib/repeating.ts");
  const c = lineCounts([
    r({
      LineItems: [
        { Description: "1/1 Frances St Randwick", LineAmount: 0 },
        { Description: "2 Smith St", LineAmount: 50 },
        { Description: ".", ItemCode: "." },
        { Description: "" },
      ],
    }),
  ]);
  assert.deepEqual(c, { all: 4, described: 2, priced: 1 });
});

test("templateRows: active sales templates with schedule, next run and monthly amount", async () => {
  const { templateRows } = await import("../lib/repeating.ts");
  const rows = templateRows([
    { RepeatingInvoiceID: "a", Type: "ACCREC", Status: "AUTHORISED", ApprovedForSending: true, Contact: { Name: "X" }, Reference: "S3 [Month Year]",
      Total: 110, SubTotal: 100, Schedule: { Period: 1, Unit: "WEEKLY", NextScheduledDate: "/Date(1790726400000+0000)/" } },
    { RepeatingInvoiceID: "b", Type: "ACCREC", Status: "DELETED", Total: 5, SubTotal: 5, Schedule: { Period: 1, Unit: "MONTHLY" } },
    { RepeatingInvoiceID: "c", Type: "ACCREC", Status: "DRAFT", Contact: { Name: "Y" }, Total: 22, SubTotal: 20, Schedule: { Period: 1, Unit: "MONTHLY" } },
  ], "2026-09-29");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { id: "a", contact: "X", reference: "S3 [Month Year]", schedule: "Every 1 Week", nextRun: "2026-09-30",
    willBe: "Approved for sending", total: 110, net: 100, monthly: 476.67, monthlyNet: 433.33 });
  assert.equal(rows[1].willBe, "Draft");
});

test("Timeless Clean groups (owner's sheet, 1 Oct 2026): '- ..' Invoices only, '-' FOC, the rest only", async () => {
  const { timelessCleanGroups } = await import("../lib/repeating.ts");
  const g = timelessCleanGroups(
    [
      r({ Contact: { Name: "- .. 12 Smith St Coogee" }, Total: 300, SubTotal: 300 }),
      r({ Contact: { Name: "-..Unit 3 Bondi" }, Total: 200, SubTotal: 200 }),
      r({ Contact: { Name: "- 5 Ocean Ave Bondi" }, Total: 150, SubTotal: 150 }),
      r({ Contact: { Name: "1/1 Frances St Randwick" }, Total: 195, SubTotal: 195 }),
    ],
    "2026-10-01",
  );
  const by = Object.fromEntries(g.map((x) => [x.key, [x.gross, x.count]]));
  assert.deepEqual(by, { all: [845, 4], foc: [150, 1], "invoices-only": [500, 2], cash: [195, 1] });
});
