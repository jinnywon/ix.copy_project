import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanLine, invNums, linesFor, mergeLines } from "../lib/bank-lines-core.ts";

test("cleanLine: full CommBiz text → invoice / SP numbers (owner, 27 Oct 2026)", () => {
  const l = cleanLine({ d: "2026-10-26", a: 63515, text: "Fast Transfer From MARK SMITHERS INV-30473 |  N302661441401" })!;
  assert.deepEqual([l.inv, l.sp], [["30473"], []]);
  assert.deepEqual(cleanLine({ d: "2026-10-26", a: 92089, text: "DEPOSIT C.F. Strata Mana SP6908 000396" })!.sp, ["6908"]);
  assert.equal(cleanLine({ d: "26/10/2026", a: 1, text: "x" }), null);
  assert.equal(cleanLine({ d: "2026-10-26", a: 0, text: "x" }), null);
});

test("toCents: cents as sent, dollars when there is a decimal point", async () => {
  const { toCents } = await import("../lib/bank-lines-core.ts");
  assert.deepEqual([toCents(19066), toCents(190.66), toCents("$1,114.66"), toCents("19066"), toCents("abc")], [19066, 19066, 111466, 19066, 0]);
  assert.equal(cleanLine({ d: "2026-10-27", a: "190.66", text: "VERTICE TECHNOLOGY PTY LTD /URI/INV-183965" })!.a, 19066);
  assert.deepEqual(cleanLine({ d: "2026-10-27", a: 19066, text: "VERTICE TECHNOLOGY PTY LTD Your Ref: 26AR920416HF2E5W /ROC/APQ8BFAGMXBI///URI/INV-183965" })!.inv, ["183965"]);
});

test("mergeLines: no duplicates, last 10 days only", () => {
  const a = cleanLine({ d: "2026-10-26", a: 63515, text: "MARK SMITHERS INV-30473" })!;
  const old = cleanLine({ d: "2026-10-10", a: 100, text: "old" })!;
  const r1 = mergeLines([old], [a, a], "2026-10-27");
  assert.equal(r1.added, 1);
  assert.deepEqual(r1.lines.map((l) => l.d), ["2026-10-26"]);
  assert.equal(mergeLines(r1.lines, [a], "2026-10-27").added, 0);
});

test("linesFor: same amount within 3 days", () => {
  const ls = [
    cleanLine({ d: "2026-10-26", a: 63515, text: "MARK SMITHERS INV-30473" })!,
    cleanLine({ d: "2026-10-20", a: 63515, text: "too early" })!,
    cleanLine({ d: "2026-10-26", a: 63516, text: "other amount" })!,
  ];
  assert.deepEqual(linesFor(ls, { d: "2026-10-27", a: 63515 }).map((l) => l.text), ["MARK SMITHERS INV-30473"]);
});

test("two copies of one transaction (CommBiz screen + Grok) count once (owner, 28 Oct 2026)", () => {
  const c = (d: string, a: number, text: string) => cleanLine({ d, a, text })!;
  const ls = [
    c("2026-10-27", 19066, "VERTICE TECHNOLOGY PTY LTD | Your Ref: 26AR920416HF2E5W"),
    c("2026-10-27", 19066, "VERTICE TECHNOLOGY PTY LTD Your Ref: 26AR920416HF2E5W /ROC/APQ8BFAGMXBI///URI/INV-183965"),
    c("2026-10-27", 3048015, "Ritchies Stores RITCHIES STORES"),
    c("2026-10-27", 3048015, "DEPOSIT Ritchies Stores RITCHIES STORES"),
    c("2026-10-26", 15491, "Direct Credit 506885 C.F. Strata Mana | SP1137 000119"),
    c("2026-10-26", 15491, "Direct Credit 506885 C.F. Strata Mana SP2222 000120"), // another plan, same amount: two
  ];
  const v = linesFor(ls, { d: "2026-10-27", a: 19066 });
  assert.equal(v.length, 1);
  assert.deepEqual(v[0].inv, ["183965"]);
  assert.equal(linesFor(ls, { d: "2026-10-27", a: 3048015 }).length, 1);
  assert.equal(linesFor(ls, { d: "2026-10-26", a: 15491 }).length, 2);
  assert.equal(mergeLines([], ls, "2026-10-28").lines.length, 4);
});

test("invNums: a bare invoice number in the bank text, not plan / account / Direct Credit numbers (owner, 2 Nov 2026)", () => {
  assert.deepEqual(invNums("Fast Transfer From MARY LAMBERT Invoice 185128"), ["185128"]);
  assert.deepEqual(invNums("TPM Fast Transfer From MATTHEW KENNEDY 33370"), ["33370"]);
  assert.deepEqual(invNums("Fast Transfer From STRATA PLAN 11958 Cleaning 187168"), ["187168"]);
  assert.deepEqual(invNums("Direct Credit 301500 Oryal Pty Limite 184214"), ["184214"]);
  assert.deepEqual(invNums("DEPOSIT QSUPER 125662 PC161026-143089069"), []);
  assert.deepEqual(invNums("DEPOSIT C.F. Strata Mana SP6908 000396"), []);
  assert.deepEqual(invNums("Fast Transfer From MARK SMITHERS INV-30473 33370"), ["30473"]);
  assert.deepEqual(linesFor([{ d: "2026-11-01", a: 16375, text: "Fast Transfer From MARY LAMBERT Invoice 185128", inv: [], sp: [] }], { d: "2026-10-31", a: 16375 })[0].inv, ["185128"]);
});
