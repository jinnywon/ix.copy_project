import { test } from "node:test";
import assert from "node:assert/strict";
import { byField, sortRows } from "../lib/sort.ts";

const rows = [
  { n: "INV-10", amt: 5, d: "2026-03-01" },
  { n: "INV-9", amt: 50, d: "" },
  { n: "inv-100", amt: -1, d: "2026-01-15" },
];

test("sortRows: natural text order, both directions", () => {
  assert.deepEqual(sortRows(rows, { key: "n", dir: "asc" }, byField).map((r) => r.n), ["INV-9", "INV-10", "inv-100"]);
  assert.deepEqual(sortRows(rows, { key: "n", dir: "desc" }, byField).map((r) => r.n), ["inv-100", "INV-10", "INV-9"]);
});

test("sortRows: numbers numerically; blanks last either way", () => {
  assert.deepEqual(sortRows(rows, { key: "amt", dir: "desc" }, byField).map((r) => r.amt), [50, 5, -1]);
  assert.deepEqual(sortRows(rows, { key: "d", dir: "asc" }, byField).map((r) => r.d), ["2026-01-15", "2026-03-01", ""]);
  assert.deepEqual(sortRows(rows, { key: "d", dir: "desc" }, byField).map((r) => r.d), ["2026-03-01", "2026-01-15", ""]);
});

test("sortRows: null sort keeps the original order and does not mutate", () => {
  assert.equal(sortRows(rows, null, byField), rows);
  sortRows(rows, { key: "amt", dir: "asc" }, byField);
  assert.equal(rows[0].n, "INV-10");
});
