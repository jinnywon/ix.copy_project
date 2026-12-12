import { test } from "node:test";
import assert from "node:assert/strict";
import { monthRange, recentMonths } from "../lib/months.ts";

test("monthRange covers the 1st to the real last day", () => {
  assert.equal(monthRange("2026-08").lastDay, 31);
  assert.equal(monthRange("2026-09").lastDay, 30);
  assert.equal(monthRange("2026-02").lastDay, 28);
  assert.equal(monthRange("2028-02").lastDay, 29); // leap year
  assert.equal(monthRange("2100-02").lastDay, 28); // century, not leap
  assert.deepEqual(monthRange("2026-12"), { y: 2026, m: 12, lastDay: 31 });
});

test("recentMonths: completed months ending last month, optionally this month first", () => {
  assert.deepEqual(recentMonths("2026-09-27", 1), ["2026-08"]);
  assert.deepEqual(recentMonths("2026-09-27", 3), ["2026-08", "2026-07", "2026-06"]);
  assert.deepEqual(recentMonths("2026-09-27", 2, true), ["2026-09", "2026-08", "2026-07"]);
  assert.deepEqual(recentMonths("2027-01-05", 2), ["2026-12", "2026-11"]); // year boundary
  assert.deepEqual(recentMonths("2027-02-01", 13).at(-1), "2026-01");
});

test("monthsBetween and previousMonth", async () => {
  const { monthsBetween, previousMonth } = await import("../lib/months.ts");
  assert.deepEqual(monthsBetween("2026-09", "2026-12"), ["2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.deepEqual(monthsBetween("2026-11", "2027-02"), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(monthsBetween("2026-10", "2026-09"), []);
  assert.equal(previousMonth("2026-10"), "2026-09");
  assert.equal(previousMonth("2027-01"), "2026-12");
});

test("record day: the 1st of the next month, from 07:00 Sydney (owner, 1 Oct 2026)", async () => {
  const { recordDate, repeatingRunDate, latestRecordableMonth, daysBetween } = await import("../lib/months.ts");
  assert.equal(recordDate("2026-09"), "2026-10-01");
  assert.equal(recordDate("2026-12"), "2027-01-01");
  assert.equal(repeatingRunDate("2026-09"), "2026-09-30");
  assert.equal(repeatingRunDate("2027-02"), "2027-02-28");
  assert.equal(repeatingRunDate("2028-02"), "2028-02-29");
  assert.equal(latestRecordableMonth("2026-09-30", 12), "2026-08");
  assert.equal(latestRecordableMonth("2026-10-01", 6), "2026-08");
  assert.equal(latestRecordableMonth("2026-10-01", 7), "2026-09");
  assert.equal(latestRecordableMonth("2026-10-02", 0), "2026-09");
  assert.equal(latestRecordableMonth("2026-10-31", 23), "2026-09");
  assert.equal(latestRecordableMonth("2026-11-01", 8), "2026-10");
  assert.equal(latestRecordableMonth("2027-01-01", 9), "2026-12");
  assert.equal(latestRecordableMonth("2027-01-01", 3), "2026-11");
  assert.equal(daysBetween("2026-10-01", "2026-10-04"), 3);
});
