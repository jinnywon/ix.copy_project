import { test } from "node:test";
import assert from "node:assert/strict";
import { lastSlot, nextSlot, sydneyInstant } from "../lib/schedule.ts";

test("schedule: Mon–Fri slots in Sydney time", () => {
  const at = (y: number, m: number, d: number, h: number, mi = 0) => sydneyInstant(y, m, d, h) + mi * 60_000;
  // Wed 22 Oct 2026 (AEDT, UTC+11)
  assert.equal(new Date(sydneyInstant(2026, 10, 22, 12)).toISOString(), "2026-10-22T01:00:00.000Z");
  assert.equal(lastSlot([12], at(2026, 10, 22, 13)), at(2026, 10, 22, 12));
  assert.equal(lastSlot([12], at(2026, 10, 22, 11)), at(2026, 10, 21, 12)); // before noon: yesterday's
  assert.equal(lastSlot([12], at(2026, 10, 26, 9)), at(2026, 10, 23, 12)); // Monday morning: Friday's
  assert.equal(lastSlot([8, 14], at(2026, 10, 22, 10)), at(2026, 10, 22, 8));
  assert.equal(lastSlot([8, 14], at(2026, 10, 22, 15)), at(2026, 10, 22, 14));
  assert.equal(nextSlot([12], at(2026, 10, 23, 13)), at(2026, 10, 26, 12)); // Friday afternoon → Monday noon
  assert.equal(nextSlot([8, 14], at(2026, 10, 22, 9)), at(2026, 10, 22, 14));
});

test("every-day slots (Invoice Review, 17 Nov 2026)", () => {
  const at = (y: number, m: number, d: number, h: number) => sydneyInstant(y, m, d, h);
  assert.equal(lastSlot([12], at(2026, 11, 22, 13), true), at(2026, 11, 22, 12)); // Sunday after noon: today
  assert.equal(lastSlot([12], at(2026, 11, 23, 9), true), at(2026, 11, 22, 12)); // Monday morning: Sunday's
  assert.equal(nextSlot([12], at(2026, 11, 21, 13), true), at(2026, 11, 22, 12)); // Saturday afternoon → Sunday noon
});
