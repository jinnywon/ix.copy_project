import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSegments, lineAmounts, type SegDoc } from "../lib/segments.ts";

const doc = (contact: string, gross: number, over: Partial<SegDoc> = {}): SegDoc => ({
  sign: 1, contact, reference: "", gross, net: gross / 1.1, lines: [], ...over,
});
const line = (account: string, gross: number) => ({ account, gross, net: gross / 1.1 });
const by = (segs: { key: string; gross: number; count: number }[]) => Object.fromEntries(segs.map((s) => [s.key, [s.gross, s.count]]));

test("SOR: commercial (*), work (ref www), strata = the rest, gardening = account 212 lines", () => {
  const segs = computeSegments("SOR", [
    doc("*60 Elizabeth St", 1000),
    doc("SP 123 Strata", 500, { lines: [line("200", 300), line("212", 200)] }),
    doc("SP 456", 300, { reference: "WWW Urgent Mould" }), // case-insensitive
    doc("SP 789", 100, { reference: "wws5 WO#1" }), // "wws" is not "www" → strata
    doc("*Commercial www job", 50, { reference: "www fix" }), // both: counted in commercial AND work, never strata
    doc("SP 123 Strata", 110, { sign: -1, lines: [line("212", 110)] }), // credit note
  ]);
  assert.deepEqual(by(segs), {
    commercial: [1050, 2],
    strata: [490, 3], // 500 + 100 − 110
    work: [350, 2],
    gardening: [90, 2], // 200 − 110
  });
});

test("TPM/TCCS: home = account 202 lines, commercial = everything else", () => {
  for (const org of ["TPM", "TCCS"]) {
    const segs = computeSegments(org, [
      doc("Mrs Smith", 220, { lines: [line("202", 220)] }), // all home
      doc("Office Pty Ltd", 550, { lines: [line("200", 550)] }),
      doc("Mixed", 330, { lines: [line("202", 110), line("200", 220)] }),
      doc("Overpayment", 50, { sign: -1 }), // no lines → commercial
    ]);
    assert.deepEqual(by(segs), { home: [330, 2], commercial: [720, 3] }, org);
  }
});

test("TF: retail (_), commercial (*), strata = the rest, gardening = 212", () => {
  const segs = computeSegments("TF", [
    doc("_IGA Stockton", 660),
    doc("*Biomedica", 165),
    doc("SP 88517 c/- Get Strata", 660, { lines: [line("212", 60), line("200", 600)] }),
    doc("  _Leading space", 10),
  ]);
  assert.deepEqual(by(segs), { retail: [670, 2], commercial: [165, 1], strata: [660, 1], gardening: [60, 1] });
});

test("unknown org has no breakdown", () => {
  assert.deepEqual(computeSegments("Timeless Clean", [doc("x", 1)]), []);
});

test("lineAmounts handles exclusive and inclusive documents", () => {
  assert.deepEqual(lineAmounts(100, 10, "Exclusive"), { gross: 110, net: 100 });
  assert.deepEqual(lineAmounts(110, 10, "Inclusive"), { gross: 110, net: 100 });
  assert.deepEqual(lineAmounts(100, 0, "NoTax"), { gross: 100, net: 100 });
});

test("SOR: to Jun 2026 C1–C5 + ww; Jul 2026 * + ww; from Aug 2026 * + www", () => {
  const docs = [
    doc("*Office", 100, { reference: "C2 June 2026" }),
    doc("SP 1", 200, { reference: "S3 June 2026" }),
    doc("SP 2", 300, { reference: "wws5 WO#1" }),
    doc("SP 3", 50, { reference: "www urgent" }),
  ];
  assert.deepEqual(by(computeSegments("SOR", docs, "2026-06")), {
    commercial: [100, 1], strata: [200, 1], work: [350, 2], gardening: [0, 0],
  });
  // Jul 2026: "*" commercial, work still "ww"
  assert.deepEqual(by(computeSegments("SOR", docs, "2026-07")), {
    commercial: [100, 1], strata: [200, 1], work: [350, 2], gardening: [0, 0],
  });
  // from Aug 2026: "*" and "www"
  assert.deepEqual(by(computeSegments("SOR", docs, "2026-08")), {
    commercial: [100, 1], strata: [500, 2], work: [50, 1], gardening: [0, 0],
  });
});

test("invoice counts skip credit notes and voided invoices; ww and www totals are separate", async () => {
  const { wwTotal } = await import("../lib/segments.ts");
  const docs = [
    doc("*A", 100, { invoice: true }),
    doc("*B", 50, { invoice: false }), // voided
    doc("*A", 20, { sign: -1 }), // credit note
    doc("SP 1", 300, { invoice: true, reference: "wws5 WO#1" }),
    doc("SP 2", 70, { invoice: true, reference: "www urgent" }),
  ];
  const segs = computeSegments("SOR", docs, "2026-08");
  assert.equal(segs.find((x) => x.key === "commercial")!.invoices, 1);
  assert.equal(segs.find((x) => x.key === "commercial")!.count, 3);
  assert.deepEqual(wwTotal(docs, "ww"), { gross: 300, net: 272.73, invoices: 1 });
  assert.deepEqual(wwTotal(docs, "www").gross, 70);
});

test("2035 targets: needed growth per year and group sums", async () => {
  const { neededGrowthPerYear, sumItems, COUNT_GROUPS } = await import("../lib/targets.ts");
  assert.deepEqual(COUNT_GROUPS.map((g) => [g.key, g.target2035]), [["strata", 10000], ["commercial", 4000], ["residential", 1000]]);
  const g = neededGrowthPerYear(3928, 10000, "2026-08")!;
  assert.ok(g > 0.10 && g < 0.11, String(g)); // ~10.5% a year over ~9.4 years
  assert.equal(neededGrowthPerYear(0, 10, "2026-08"), null);
  assert.equal(sumItems([null, null]), null);
  assert.equal(sumItems([2, null, 3]), 5);
});

test("owner's review 28 Sep 2026: gardening = 212+2002+2022, home = 202+2021", () => {
  const sor = computeSegments("SOR", [doc("SP 1", 600, { lines: [line("212", 100), line("2002", 200), line("2022", 50), line("200", 250)] })], "2026-08");
  assert.equal(sor.find((s) => s.key === "gardening")!.gross, 350);
  const tf = computeSegments("TF", [doc("SP 2", 300, { lines: [line("2002", 100), line("200", 200)] })], "2026-08");
  assert.equal(tf.find((s) => s.key === "gardening")!.gross, 100);
  const tpm = computeSegments("TPM", [doc("Mrs Smith", 330, { lines: [line("202", 110), line("2021", 110), line("200", 110)] })]);
  assert.equal(tpm.find((s) => s.key === "home")!.gross, 220);
  assert.equal(tpm.find((s) => s.key === "commercial")!.gross, 110);
});

test("wwTotal wwNoR: ww without the 'wwr' references (TF, owner 6 Oct 2026)", async () => {
  const { wwTotal } = await import("../lib/segments.ts");
  const d = (reference: string, gross: number) => ({ sign: 1 as const, invoice: true, contact: "x", reference, gross, net: gross, lines: [] });
  const docs = [d("wwr", 100), d("wwS2 WO#1", 50), d("ww W/O 17700", 20), d("www Mould", 7), d("S2 September 2026", 3)];
  assert.equal(wwTotal(docs, "ww").gross, 170);
  assert.equal(wwTotal(docs, "wwNoR").gross, 70);
  assert.equal(wwTotal(docs, "www").gross, 7);
});
