import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addedInto, analyzePay, monthIndex, payCsv, presetOK, refFilter, regularMonth, sites, teamsOf, terminatedSites, type OutRow,
} from "../lib/outstanding.ts";

const row = (contact: string, date: string, amount: number, over: Partial<OutRow> = {}): OutRow => ({
  ent: "SOR", contact, cid: "c-" + contact, em: "", inv: "INV-" + date, id: "", ref: "S3 " + date, amount, days: null, date, ...over,
});

test("sites: grouped by contact (leading = ignored), totals, overdue, oldest month", () => {
  const s = sites([
    row("SP 1 Coogee", "2026-08-30", 100, { days: 2 }),
    row("=SP 1 Coogee", "2026-09-30", 50),
    row("SP 2", "2026-09-30", 10),
  ]);
  const a = s.find((x) => x.site === "=SP 1 Coogee")!;
  assert.equal(a.count, 2);
  assert.equal(a.total, 150);
  assert.equal(a.overdue, 100);
  assert.equal(a.oldest, "Aug 2026");
  assert.equal(s.length, 2);
});

test("teamsOf: S blocks, c = Commercial, g only without s, ww ignored", () => {
  assert.deepEqual(teamsOf([{ ref: "S3 September 2026" }, { ref: "C2,S5 Sep" }, { ref: "wws1 WO" }]), ["S3", "S5", "Commercial"]);
  assert.deepEqual(teamsOf([{ ref: "G2 September 2026" }]), ["S2"]);
  assert.deepEqual(teamsOf([{ ref: "S2,G4 Sep" }]), ["S2"]);
  assert.deepEqual(teamsOf([], "Commercial"), ["Commercial"]);
  // latest month only: old "O1" codes do not make a C2 customer S1 (owner, 8 Oct 2026)
  assert.deepEqual(teamsOf([{ ref: "O1 January 2025", date: "2025-01-30" }, { ref: "C2 February 2025", date: "2025-02-27" }, { ref: "wws1 x", date: "2025-03-01" }]), ["Commercial"]);
});

test("Payment Review: skipped payment, 3+ months, 2+ months, recent", () => {
  const now = monthIndex("2026-10-01");
  const g = analyzePay([
    // hole in Aug → skipped
    row("Gap", "2026-07-30", 1), row("Gap", "2026-09-30", 1),
    // Aug, Sep, Oct in a row → 3 months
    row("Late", "2026-08-30", 1), row("Late", "2026-09-30", 1), row("Late", "2026-10-01", 1),
    // last unpaid Jul, nothing since → 2+ months (3 mo ago)
    row("Old", "2026-07-30", 1),
    // Sep only → recent
    row("Ok", "2026-09-30", 1, { days: 1 }),
  ], now);
  assert.deepEqual(g.gap.map((c) => c.contact), ["Gap"]);
  assert.deepEqual(g.late.map((c) => [c.contact, c.run]), [["Late", 3]]);
  assert.deepEqual(g.old.map((c) => [c.contact, c.ago]), [["Old", 3]]);
  assert.deepEqual(g.ok.map((c) => c.contact), ["Ok"]);
  const csv = payCsv(g);
  assert.ok(csv.startsWith("﻿Section,Customer"));
  assert.equal(csv.split("\r\n").length, 1 + 7);
});

test("filters: ref words and the per-company presets", () => {
  const rf = refFilter("ww1, ww2")!;
  assert.equal(rf("ww1 WO#12"), true);
  assert.equal(rf("www job"), false);
  assert.equal(refFilter("  "), null);
  assert.equal(presetOK("SOR", "S4", row("x", "2026-09-30", 1, { ref: "G4p September" })), true);
  assert.equal(presetOK("SOR", "S3", row("x", "2026-09-30", 1, { ref: "S35 September" })), false);
  assert.equal(presetOK("TPM", "Home", row(".. Mrs Smith", "2026-09-30", 1, { ent: "TPM" })), true);
  assert.equal(presetOK("TPM", "Home", row(".... Unit", "2026-09-30", 1, { ent: "TPM" })), false);
  assert.equal(presetOK("TF", "Retail", row("_IGA Milton", "2026-09-30", 1, { ent: "TF" })), true);
});

test("terminated: owing money but no invoice in the regular month; one-off work only is not terminated", () => {
  const all = sites([
    row("Still here", "2026-09-30", 100),
    row("Gone", "2026-07-30", 200),
    row("Gone", "2026-08-30", 200),
    row("Work only", "2026-08-12", 50, { ref: "wws3 WO#1" }),
  ]);
  const t = terminatedSites(all, new Set(["c-Still here"]));
  assert.deepEqual(t.map((s) => [s.site, s.total, s.lastUnpaid]), [["Gone", 400, "Aug 2026"]]);
  assert.equal(regularMonth("2026-10-02"), "2026-09");
  assert.equal(regularMonth("2026-09-30"), "2026-09");
  assert.equal(regularMonth("2026-09-29"), "2026-08");
  assert.equal(regularMonth("2027-02-28"), "2027-02");
  assert.equal(regularMonth("2027-01-05"), "2026-12");
});

test("isOneOff: ww / www, or not a repeating reference (owner, 11 Oct 2026)", async () => {
  const { isOneOff } = await import("../lib/outstanding.ts");
  for (const r of ["C4 October 2026", "S1S3 49 2025", "H1 36 2026", "C October 2026", "RA October 2026", "7 2025", "S1 SEP*", "C3,G24 41", "C3S4September 2026"])
    assert.equal(isOneOff(r), false, r);
  for (const r of ["", "Pressure and water fed cleaning", "Unit 11, Carpet steam cleaning", "July additional works", "wws3 WO#1", "www Mould"])
    assert.equal(isOneOff(r), true, r);
});

test("isWork = ww / www", async () => {
  const { isWork } = await import("../lib/outstanding.ts");
  assert.equal(isWork("wws3 WO#1"), true);
  assert.equal(isWork("www Mould"), true);
  assert.equal(isWork("S3 September 2026"), false);
});

test("SOR filters: S1 (owner, 2 Oct 2026)", () => {
  assert.equal(presetOK("SOR", "S1", row("x", "2026-09-30", 1, { ref: "S1s September 2026" })), true);
  assert.equal(presetOK("SOR", "S1", row("x", "2026-09-30", 1, { ref: "S2 September 2026" })), false);
  assert.equal(presetOK("SOR", "TF", row("x", "2026-09-30", 1, { ref: "S2,TF September 2026" })), true); // no TF filter on SOR → all
  assert.deepEqual(teamsOf([{ ref: "S2,TF September 2026" }]), ["S2"]);
});

test("analyzePay: unpaid Aug, then a paid Sep invoice → Skipped payment (owner, 21 Oct 2026 — Gower St)", () => {
  const r = { ent: "SOR" as const, contact: "sp (18 Gower St Summer Hill)", cid: "g1", em: "", inv: "INV-178457", id: "i", ref: "S1S3 August 2026", amount: 938.63, days: 37, date: "2026-08-30" };
  const now = monthIndex("2026-10-21");
  assert.equal(analyzePay([r], now).old.length, 1); // without paid invoices: 2+ months
  const g = analyzePay([r], now, { "SOR|g1": "2026-09-30" });
  assert.equal(g.gap.length, 1);
  assert.equal(g.old.length, 0);
  assert.equal(analyzePay([r], now, { "SOR|g1": "2026-08-15" }).gap.length, 0); // paid earlier, not after
});

test("addedInto: '+0326' on a newer reference = the March 2026 invoice was added to it (owner, 1 Nov 2026)", () => {
  const r = (inv: string, date: string, ref: string, paid = false) => ({ inv, date, ref, paid });
  const sp65110 = [r("INV-164920", "2026-03-30", "S3 March 2026"), r("INV-184085", "2026-09-30", "S3 September 2026"), r("INV-187364", "2026-10-30", "S3 October 2026+0326")];
  assert.deepEqual(addedInto(sp65110).map((x) => [x.old.inv, x.into.inv]), [["INV-164920", "INV-187364"]]);
  // several months; a paid one can't be the old one; two open in the month → none (a person decides)
  const many = [r("A", "2026-03-30", "S3 March 2026"), r("B", "2026-04-30", "S3 April 2026"), r("C", "2026-10-30", "S3 October 2026 +0326+0426")];
  assert.deepEqual(addedInto(many).map((x) => x.old.inv), ["A", "B"]);
  assert.deepEqual(addedInto(many, (x) => !x.paid && x.inv !== "B").map((x) => x.old.inv), ["A"]);
  assert.deepEqual(addedInto([...sp65110, r("INV-164999", "2026-03-15", "ww March")]), []);
  assert.deepEqual(addedInto([r("X", "2026-10-30", "Unit 12+0326")]), []);
});
