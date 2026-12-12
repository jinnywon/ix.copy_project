import { test } from "node:test";
import assert from "node:assert/strict";
import { countSites, isConsumables, mergeRanges, siteKey } from "../lib/site-key.ts";

test("siteKey: number + street + short type + suburb; descriptions, units and SP numbers dropped", () => {
  assert.equal(siteKey("SP 2168 (41 Moira Cres Coogee) Vital Strata"), "41 moira cres coogee");
  assert.equal(siteKey("SP 1 (41 Moira Crescent, Coogee) Other Strata"), "41 moira cres coogee");
  assert.equal(siteKey("SP 94541 (Building C, 193 Lakemba St Lakemba) Premium Strata"), "193 lakemba st lakemba");
  assert.equal(siteKey("*Thinkmill (Level 10/191 Clarence St Sydney)"), "191 clarence st sydney");
  assert.equal(siteKey("Unit 6, 146 Boundary Street Paddington c/- Unit 6 Resident"), "146 boundary st paddington");
  assert.equal(siteKey("*Kapau Holdings P/L - 73-75 Liverpool St Sydney"), "73-75 liverpool st sydney");
  assert.equal(siteKey("SP 75754 (58 Cowan Rd St. Ives) c/- Lamb & Walters"), "58 cowan rd st ives");
  assert.equal(siteKey("SP 83820 (Baie-48 Yeo St Neutral Bay) GK Strata"), "48 yeo st neutral bay");
});

test("siteKey: no address → the name in brackets or before c/-", () => {
  assert.equal(siteKey("(Eastern Suburbs Memorial Park) c/- Celeste Group"), "eastern suburbs memorial park");
  assert.equal(siteKey("_IGA Panania c/- BENZAT HOLDINGS PTY LTD"), "iga panania");
});

test("manual sites: Burwood Grand (+ Masonic Temple) and Schofields One", () => {
  for (const n of ["SP 100766 (Building B, Burwood Grand) Strata Plus", "Anson City Developments 2 Pty Ltd - Masonic Temple"])
    assert.equal(siteKey(n), "burwood grand");
  for (const n of ["SP 101161 (3 Josue Cres Schofields) Pillar", "SP 105449 (3A & 3B Schofields Farm Rd Schofields) Pillar",
    "DP 1258608 (3 Josue Schofields) Pillar", "Schofields One Pty Ltd ATF Schofields One Unit Trust"])
    assert.equal(siteKey(n), "schofields one");
});

test("ranges: same-side numbers inside join the range; other side or outside stay apart", () => {
  const m = mergeRanges(["188-194 haldon st lakemba", "190 haldon st lakemba", "191 haldon st lakemba", "242 haldon st lakemba"]);
  assert.equal(m.get("190 haldon st lakemba"), "188-194 haldon st lakemba");
  assert.equal(m.get("191 haldon st lakemba"), "191 haldon st lakemba");
  assert.equal(m.get("242 haldon st lakemba"), "242 haldon st lakemba");
});

test("countSites: consumables are ignored", () => {
  assert.equal(isConsumables("(Woronora Memorial Park - Consumables) c/- X"), true);
  assert.equal(countSites([
    "SP 1 (188-194 Haldon St Lakemba) A", "SP 2 (190 Haldon St Lakemba) A", "BMC (188-194 Haldon Street Lakemba) B",
    "*292 King St Newtown c/- Fivex (Consumables)",
  ]), 1);
});
