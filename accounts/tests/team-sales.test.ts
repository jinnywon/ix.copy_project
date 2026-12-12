import { test } from "node:test";
import assert from "node:assert/strict";
import { oneOffPrice, refType, sorWorkTeam, tfWorkPerson, siteCodes, teamSales, typeKey, SOR_SALES, TF_SALES } from "../lib/team-sales.ts";
import type { SegDoc } from "../lib/segments.ts";

const doc = (contact: string, reference: string, lines: [string, number, string?][], over: Partial<SegDoc> = {}): SegDoc => {
  const ls = lines.map(([account, gross, description]) => ({ account, gross, net: gross / 1.1, description }));
  const gross = ls.reduce((s, l) => s + l.gross, 0);
  return { sign: 1, contact, reference, gross, net: gross / 1.1, lines: ls, ...over };
};
const gross = (r: ReturnType<typeof teamSales>) => Object.fromEntries(r.teams.filter((t) => t.gross).map((t) => [t.key, t.gross]));

test("refType: the part before the date, on templates and on the invoices they make", () => {
  assert.equal(refType("S2 [Month Year]"), "S2");
  assert.equal(refType("C2,S5 [Month Year]*"), "C2,S5");
  assert.equal(refType("S2 September 2026"), "S2");
  assert.equal(refType("S2 September 2026*"), "S2");
  assert.equal(refType('C2 September 2026"'), "C2");
  assert.equal(refType("S4d,H Sep 2026"), "S4d,H");
  assert.equal(refType("S1 (SF13) September 2026"), "S1 (SF13)");
  assert.equal(refType("C4 204 September 2026"), "C4 204");
  assert.equal(refType("S44, G24 01/09/2026"), "S44, G24");
  assert.equal(refType("[Month Year]"), "");
  assert.equal(refType("WWW Urgent Mould"), "WWW Urgent Mould");
  assert.equal(typeKey("S44, G24"), "s44,g24");
});

test("SOR: team per type; X,Y = X all but gardening, Y gardening; exceptions; unknown → Other", () => {
  const r = teamSales("SOR", [
    doc("SP 1", "S2 September 2026", [["200", 110]]),
    doc("SP 2", "C2,S5 September 2026", [["200", 220], ["212", 55]]),
    doc("*Office", "C2,S2 September 2026", [["200", 330, "Office cleaning"], ["200", 22, "Sanitary bins"]]),
    doc("SP 3", "S4d,H September 2026", [["200", 100], ["202", 50], ["2021", 10]]),
    doc("SP 4", "S35 September 2026", [["200", 44]]), // sales S5
    doc("SP 5", "G24 September 2026", [["2002", 66]]), // → S4
    doc("SP 6", "Pressure cleaning", [["200", 77]]),
    doc("SP 1", "S2 September 2026", [["200", 11]], { sign: -1 }), // credit note
  ]);
  assert.deepEqual(gross(r), { c2: 550, s2: 121, s4: 166, s5: 99, h: 60, other: 77 });
  assert.deepEqual(r.unknown.map((u) => u.type), ["Pressure cleaning"]);
});

test("TPM / TCCS: .. residential, .... home lines residential, typed gardening goes to the team", () => {
  const r = teamSales("TPM", [
    doc(".. Mrs Smith", "[Month Year]", [["200", 100], ["202", 50]]),
    doc(".... Unit 4", "", [["200", 100], ["202", 50]]),
    doc("Office Pty Ltd", "C6,S3 September 2026", [["200", 300], ["212", 40], ["202", 5]]),
    doc("Shop", "", [["202", 20]]), // home account without dots → commercial
  ]);
  assert.deepEqual(gross(r), { residential: 200, commercial: 425, s3: 40 });
  const t = teamSales("TCCS", [doc("Office", "C3,G24 September 2026", [["200", 100], ["2022", 30]])]);
  assert.deepEqual(gross(t), { commercial: 100, s4: 30 });
});

test("TF: per person; Adriano / Leo apart; mixed types split on gardening", () => {
  const r = teamSales("TF", [
    doc("SP 1", "S3,TF September 2026", [["200", 100], ["212", 30]]),
    doc("SP 2", "RA September 2026", [["200", 50]]),
    doc("SP 3", "RLs September 2026", [["200", 20]]),
    doc("SP 4", "S2,GP September 2026", [["200", 10], ["212", 5]]), // GP gardening → Jacob (owner, 1 Oct 2026)
    doc("SP 5", "ESMP September 2026", [["200", 7]]),
    doc("SP 6", "", [["200", 9]]),
    doc("SP 7", "S4j September 2026", [["200", 3]]), // old name of S1S
    doc("SP 8", "TL September 2026", [["200", 2]]), // old name of C
    doc("SP 9", "S2GP September 2026", [["200", 1]]), // = S2,GP
  ]);
  assert.deepEqual(gross(r), { amber: 100, jacob: 35, adriano: 50, leo: 20, minji: 11, jennie: 12, other: 9 });
});

test("every type on the owner's sheet has a team (no typos in the tables)", () => {
  for (const [k, split] of Object.entries(SOR_SALES)) for (const [b] of split) assert.match(b, /^(c2|c4|s[1-5]|h)$/, k);
  for (const [k, split] of Object.entries(TF_SALES)) for (const [b] of split) assert.match(b, /^(jacob|jennie|amber|minji|adriano|leo)$/, k);
});

test("siteCodes: repeating invoices per count code; types without a code are not counted", () => {
  const t = (Reference: string, Status = "AUTHORISED") => ({ Type: "ACCREC", Status, Reference });
  const sor = siteCodes("SOR", [
    t("S2 [Month Year]"), t("S2,G2 [Month Year]"), t("S35 [Month Year]"), t("S44,G24 [Month Year]"),
    t("C4 [Month Year]"), t("S3P [Month Year]"), t("S4d [Month Year]"), t("G5p [Month Year]"), t("S2 [Month Year]", "DELETED"),
    t("S1G,G2 [Month Year]"),
  ]);
  assert.equal(sor.s2, 2);
  assert.equal(sor.g2, 3);
  assert.equal(sor.s1g, 1); // S1G on its own line (owner, 18 Oct 2026)
  assert.equal(sor.s3, 1); // S3P; S35 has its own line
  assert.equal(sor.s3x, 1); // S3D / S3P also on "S3*"
  assert.equal(sor.s35, 1);
  assert.equal(sor.s44, 1);
  assert.equal(sor.paul, 1);
  assert.equal(sor._all, 7); // S2,G2 and S44,G24 are one site each
  const tf = siteCodes("TF", [t("RA [Month Year]"), t("S3,TF [Month Year]"), t("C [Month Year]"), t("WMP [Month Year]")]);
  assert.deepEqual([tf.adriano, tf.s3, tf.ali, tf.s4], [1, 1, 1, 1]);
  assert.equal(tf._all, 3);
});

test("oneOffPrice: the price after the last '-'", () => {
  assert.equal(oneOffPrice("2/16 Warners Ave North Bondi - 430"), 430);
  assert.equal(oneOffPrice("1/144a Foveaux Street Surry Hills - 1,250.50"), 1250.5);
  assert.equal(oneOffPrice("16 Florence St Strathfield"), null);
});

test("TF ww work codes from Oct 2026 (owner, 1 Oct 2026)", () => {
  assert.equal(tfWorkPerson("wws3 WO590002"), "amber");
  assert.equal(tfWorkPerson("wws5"), "amber");
  assert.equal(tfWorkPerson("wwTF WO#900453"), "jacob");
  assert.equal(tfWorkPerson("wwj"), "jacob");
  assert.equal(tfWorkPerson("wws44 WO 1"), "jennie");
  assert.equal(tfWorkPerson("wws4"), "jennie");
  assert.equal(tfWorkPerson("wws1s"), "jennie");
  assert.equal(tfWorkPerson("wwS2 WO#117583"), "minji");
  assert.equal(tfWorkPerson("wwg2"), "minji");
  assert.equal(tfWorkPerson("wwr"), "andy");
  assert.equal(tfWorkPerson("wwJay"), null); // not a code
  assert.equal(tfWorkPerson("ww W/O 17700"), null);
  assert.equal(tfWorkPerson("www job"), null);
  const docs = [doc("_IGA", "wwr", [["200", 100]]), doc("SP 1", "wws3 WO1", [["200", 50]])];
  assert.deepEqual(gross(teamSales("TF", docs, "2026-09")), { other: 150 }); // September stays as it was
  assert.deepEqual(gross(teamSales("TF", docs, "2026-10")), { andy: 100, amber: 50 });
});

test("SOR: ww + team goes to that team; no team → www / ACC / Other; types typed without the comma", () => {
  assert.equal(sorWorkTeam("wws3 Pressure Cleaning"), "s3");
  assert.equal(sorWorkTeam("wwc4 - 39608"), "c4");
  assert.equal(sorWorkTeam("WWC2_31_2600085"), "c2");
  assert.equal(sorWorkTeam("WW2C_Unit clean"), "c2");
  assert.equal(sorWorkTeam("www Mould"), null);
  assert.equal(sorWorkTeam("ww1 Steam cleaning"), null);
  const r = teamSales("SOR", [
    doc("SP 1", "wws3 WO #1", [["200", 100]]),
    doc("SP 2", "S2G2 September 2026", [["200", 50]]),
    doc("SP 3", "www Mould", [["200", 30]]),
    doc("TeamForce", "ACC 36 2026", [["200", 9]]),
    doc("SP 4", "July additional works", [["200", 4]]),
  ], "2026-09");
  assert.deepEqual(gross(r), { s3: 100, s2: 50, www: 30, acc: 9, other: 4 });
  assert.equal(r.teams.length, 11);
});

test("siteCodes: one site per address; consumables left out; _all counts each site once", () => {
  const t = (Reference: string, Name: string) => ({ Type: "ACCREC", Status: "AUTHORISED", Reference, Contact: { Name } });
  const sor = siteCodes("SOR", [
    t("S2 [Month Year]", "SP 88921 (350 Bourke St Surry Hills) Acumen Strata"),
    t("S2 [Month Year]", "BMC DP 1235809 (Short Lane, 350 Bourke Street Surry Hills) Acumen Strata"),
    t("S2,G2 [Month Year]", "SP 1 (1 Moira Cres Coogee) Vital Strata"),
    t("S2 [Month Year]", "*292 King St Newtown c/- Fivex (Consumables)"),
  ]);
  assert.equal(sor.s2, 2);
  assert.equal(sor.g2, 1);
  assert.equal(sor._all, 2);
});
