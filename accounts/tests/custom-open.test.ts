import { test } from "node:test";
import assert from "node:assert/strict";
import { matchLines, normName, parseBarOrg, spNumber, streetKey, type OpenTarget } from "../lib/custom-open.ts";

const t = (id: string, name: string): OpenTarget => ({ id, name });

const SAMPLE: OpenTarget[] = [
  t("a", "SP 7055 (15 Holborn Ave Dee Why)"),
  t("b", "SP 22545 (18 Moore Rd Freshwater)"),
  t("c", "SP 7230 (23 Stuart St Collaroy)"),
  t("d", "SP 20 (249 Barrenjoey Rd Newport)"),
  t("e", "SP 2429 (63 Foamcrest Newport)"),
  t("f", "sp (1/8-10 Parraween St Cremorne)"),
  t("g", "SP 986 (12 Lauderdale Ave Fairlight)"),
  t("h", "SP 3769 (20 Lismore Ave Dee Why)"),
  t("i", "SP 12518 (66 Whistler St Manly)"),
  t("j", "SP 59087 (77 Dee Why Pde Dee Why)"),
  t("k", "SP 161 (9 Lovett St Manly Vale)"),
  t("m", "SP 926 (45 Palomar Pde Freshwater)"),
  t("n", "SP 20 (1 Other St Manly)"),
];

const PASTE = [
  "SP 7055 (15 Holborn Ave Dee Why)",
  "SP 22545 (18 Moore Rd Freshwater)",
  "SP 7230 (23 Stuart St Collaroy)",
  "SP 20 (249 Barrenjoey Rd Newport)",
  "SP 2429 (63 Foamcrest Newport)",
  "sp (1/8-10 Parraween St Cremorne)",
  "SP 986 (12 Lauderdale Ave Fairlight)",
  "SP 3769 (20 Lismore Ave Dee Why)",
  "SP 20 (249 Barrenjoey Rd Newport)",
  "SP 2429 (63 Foamcrest Newport)",
  "SP 12518 (66 Whistler St Manly)",
  "SP 59087 (77 Dee Why Pde Dee Why)",
  "SP 161 (9 Lovett St Manly Vale)",
  "SP 7230 (23 Stuart St Collaroy)",
  "SP 926 (45 Palomar Pde Freshwater)",
];

test("norm, SP number and street ignore case, spaces and Ave/Avenue", () => {
  assert.equal(normName("  SP   7055  "), "sp 7055");
  assert.equal(spNumber("SP 007055 (15 Holborn Ave)"), "7055");
  assert.equal(spNumber("sp (1/8-10 Parraween St Cremorne)"), null);
  assert.equal(streetKey("SP 7055 (15 Holborn Ave Dee Why)"), "15 holborn avenue");
  assert.equal(streetKey("SP 7055 (15 Holborn Avenue Dee Why)"), "15 holborn avenue");
  assert.equal(streetKey("sp (1/8-10 Parraween St Cremorne)"), "1/8-10 parraween street");
  assert.equal(streetKey("SP 59087 (77 Dee Why Pde Dee Why)"), "77 dee why parade");
});

test("the sample paste matches one repeating invoice each, duplicates once", () => {
  const r = matchLines(PASTE, SAMPLE);
  assert.equal(r.tooMany, false);
  assert.equal(r.skippedDuplicates, 3);
  assert.equal(r.results.length, 12);
  assert.ok(r.results.every((x) => x.status === "matched" && x.targets.length === 1));
  assert.deepEqual(r.results.map((x) => x.targets[0].id), ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "m"]);
});

test("case and extra whitespace still match the exact contact name", () => {
  const r = matchLines(["  sp   7055   (15 Holborn Ave Dee Why)  "], SAMPLE);
  assert.equal(r.results[0].status, "matched");
  assert.equal(r.results[0].targets[0].id, "a");
});

test("Ave versus Avenue falls back to SP number plus street", () => {
  const r = matchLines(["SP 7055 (15 Holborn Avenue Dee Why)"], SAMPLE);
  assert.equal(r.results[0].status, "matched");
  assert.equal(r.results[0].targets[0].id, "a");
});

test("the same SP number with a different street stays on the right invoice", () => {
  const r = matchLines(["sp 20 (249 barrenjoey road newport)"], SAMPLE);
  assert.equal(r.results[0].status, "matched");
  assert.equal(r.results[0].targets[0].id, "d");
});

test("two repeating invoices for one name are ambiguous, and a miss is not found", () => {
  const both = [...SAMPLE, t("a2", "SP 7055 (15 Holborn Ave Dee Why)")];
  const r = matchLines(["SP 7055 (15 Holborn Ave Dee Why)", "SP 99999 (1 Nowhere St Bondi)", ""], both);
  assert.equal(r.results.length, 2);
  assert.equal(r.results[0].status, "ambiguous");
  assert.deepEqual(r.results[0].targets.map((x) => x.id).sort(), ["a", "a2"]);
  assert.equal(r.results[1].status, "notfound");
  assert.deepEqual(r.results[1].targets, []);
});

test("SP number alone is ambiguous when two contacts share it", () => {
  const r = matchLines(["SP 20"], SAMPLE);
  assert.equal(r.results[0].status, "ambiguous");
  assert.equal(r.results[0].targets.length, 2);
});

test("more than 200 unique lines is refused", () => {
  const lines = Array.from({ length: 201 }, (_, i) => `SP ${i} (1 Test St)`);
  const r = matchLines(lines, SAMPLE);
  assert.equal(r.tooMany, true);
  assert.equal(r.results.length, 0);
});

test("parseBarOrg reads a code, the Xero menu name, or a shortcode", () => {
  assert.equal(parseBarOrg("SOR"), "SOR");
  assert.equal(parseBarOrg("tccs"), "TCCS");
  assert.equal(parseBarOrg("TC"), "TC");
  assert.equal(parseBarOrg("SOR Services Pty Ltd"), "SOR");
  assert.equal(parseBarOrg("TeamForce Sydney Pty Ltd"), "TF");
  assert.equal(parseBarOrg("TeamForce"), "TF");
  assert.equal(parseBarOrg("Timeless Property Maintenance"), "TPM");
  assert.equal(parseBarOrg("Timeless Commercial Clean Sydney Pty Ltd"), "TCCS");
  assert.equal(parseBarOrg("Timeless Clean"), "TC");
  assert.equal(parseBarOrg("!1jrRM"), "SOR");
  assert.equal(parseBarOrg("!N62d4"), "TF");
  assert.equal(parseBarOrg(""), null);
  assert.equal(parseBarOrg("no such company"), null);
});
