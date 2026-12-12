import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addressesFromLines, clientRows, doubts, firstNameOf, frequencyOf, isCommercialName, matchContacts, parseGoogleCsv, scopeOf, sortNames,
} from "../lib/client-list.ts";

const L = (Description: string, ItemCode = "Cleaning", UnitAmount = 100, AccountCode = "200") => ({ Description, ItemCode, UnitAmount, Quantity: 1, AccountCode });

test("frequency: the owner's short forms", () => {
  assert.equal(frequencyOf("Daily Clean"), "Daily Mon-Fri");
  assert.equal(frequencyOf("3 days a week (Mon, Wed, Fri)"), "3 days a week (Mon, Wed, Fri)");
  assert.equal(frequencyOf("Twice a Week (Tue & Fri)"), "2 days a week (Tue, Fri)");
  assert.equal(frequencyOf("Weekly Fri"), "Weekly (Fri)");
  assert.equal(frequencyOf("Weekly weekend"), "Weekly weekend");
  assert.equal(frequencyOf("Fortnightly W1 Fri"), "Fortnightly (Fri)");
  assert.equal(frequencyOf("3 Weekly Sat"), "Every 3 weeks (Sat)");
  assert.equal(frequencyOf("Monthly"), "Monthly");
  assert.equal(frequencyOf("5 days a week"), "Daily Mon-Fri");
  assert.equal(frequencyOf("Once a Week - Monday Morning"), "Weekly (Mon)");
});

test("scope: days on the next lines; washroom only; extras ignored", () => {
  assert.equal(scopeOf([L("Cleaning Services\nL1 & 2/235 Commonwealth St\nSurry hills\n3 days a week\nTue Thu Fri/weekend\n348.30/1509.30")]), "3 days a week (Tue, Thu, Fri/Weekend)");
  assert.equal(scopeOf([L("Cleaning Services\n515/50 Holt St Surry Hills\nMon & Thu\n92.35/400.13")]), "2 days a week (Mon, Thu)");
  assert.equal(scopeOf([L("Auto Sanitary Bins x 2", "Washroom", 19.64, "215")]), "Washroom service only");
  assert.equal(scopeOf([L("*Wall Mould Removal | 21/09", "exCleaning", 22.5, "2001")]), "");
});

test("addresses: from the lines, suburb joined, d) dropped, extras skipped, no duplicates", () => {
  assert.deepEqual(addressesFromLines([
    L("Cleaning Services\nL7 & L8/241 Commonwealth St\nSurry Hills\nDaily Clean"),
    L("d)3/2 Young St Vaucluse\nCleaning services - 115 per service", "rCleaning", 115, "202"),
    L("*Blinds cleaning\n3/2 Young St Vaucluse", "rxCleaning", 100, ""),
    L("Cleaning Services\nL1 10-14 Waterloo St Surry Hills\nDaily Clean - L1 Office"),
  ]), ["L7 & L8/241 Commonwealth St Surry Hills", "3/2 Young St Vaucluse", "L1 10-14 Waterloo St Surry Hills"]);
});

test("SOR / TF: commercial = '*' names, not strata", () => {
  assert.equal(isCommercialName("*Bledisloe Property Trust c/-TGC (360 Kent St)"), true);
  assert.equal(isCommercialName("*SP 21292 (East Lynne) Strata Partners"), false);
  assert.equal(isCommercialName("SP 1 (1 A St) Strata"), false);
  const rows = clientRows("SOR", [
    { Contact: { Name: "*Zed Co", ContactID: "z" }, LineItems: [L("Cleaning Services\n1 Zed St Sydney\nWeekly Mon")] },
    { Contact: { Name: "*Zed Co", ContactID: "z" }, LineItems: [L("Cleaning Services\n2 Zed St Sydney\nWeekly Mon")] },
    { Contact: { Name: "SP 9 (9 A St) Strata" }, LineItems: [] },
    { Contact: { Name: "*Alpha" }, LineItems: [], Status: "DELETED" },
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.addresses.join("; ")]), [["*Zed Co", "1 Zed St Sydney; 2 Zed St Sydney"]]);
});

test("sort: '....' names first, then A–Z", () => {
  assert.deepEqual(["Beta", "....Updoc", "alpha", "....LegalVision"].sort(sortNames), ["....LegalVision", "....Updoc", "alpha", "Beta"]);
});

test("Google CSV: first email; first name from the label or first.last@; none for inboxes or single words", () => {
  const csv = "First Name,Last Name,Organization Name,E-mail 1 - Label,E-mail 1 - Value\n" +
    "The Known Agency,,407/19a Boundary St Darlinghurst,Nina Khan (Office Manager),nina@theknownagency.com ::: other@x.com\n" +
    "\"1Cover, Pty Ltd\",,L1/332 Kent St Sydney,* Work,natalie.ball@insurancegeeks.net\n";
  const c = parseGoogleCsv(csv);
  assert.deepEqual(c.map((x) => [x.name, x.email]), [["The Known Agency", "nina@theknownagency.com"], ["1Cover, Pty Ltd", "natalie.ball@insurancegeeks.net"]]);
  assert.equal(firstNameOf("Nina Khan (Office Manager)", "nina@theknownagency.com"), "Nina");
  assert.equal(firstNameOf("Work", "natalie.ball@insurancegeeks.net"), "Natalie");
  assert.equal(firstNameOf("", "accounts@abc.com"), "");
  assert.equal(firstNameOf("", "joss@studiojos.com.au"), "");
});

test("matching by normalised name; doubts list a foreign domain", () => {
  const rows = clientRows("TCCS", [
    { Contact: { Name: "....The Known Agency" }, LineItems: [L("Cleaning Services\n407/19a Boundary St Darlinghurst\nWeekly Weekend")] },
    { Contact: { Name: "1Cover Pty Ltd" }, LineItems: [L("Cleaning Services\nL1/332 Kent St Sydney\nDaily")] },
    { Contact: { Name: "Nobody Here" }, LineItems: [L("Cleaning Services\n9 X St Sydney\nWeekly")] },
  ]);
  matchContacts(rows, [
    { name: "The Known Agency", org: "407/19a Boundary St Darlinghurst", email: "nina@theknownagency.com", label: "Nina Khan" },
    { name: "1Cover", org: "", email: "natalie.ball@insurancegeeks.net", label: "" },
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(by["....The Known Agency"].first, "Nina");
  assert.equal(by["1Cover Pty Ltd"].email, "natalie.ball@insurancegeeks.net");
  assert.equal(by["Nobody Here"].matched, false);
  assert.match(doubts(by["1Cover Pty Ltd"]).join(" "), /insurancegeeks/);
  assert.equal(doubts(by["....The Known Agency"]).length, 0);
});

test("no contact needed: washroom only, or less often than weekly (every part)", async () => {
  const { needsContact, isInfrequent } = await import("../lib/client-list.ts");
  assert.equal(needsContact({ scope: "Washroom service only" }), false);
  for (const s of ["Fortnightly", "Fortnightly (Wed)", "Every 3 weeks (Sat)", "Monthly", "Quarterly", "6 monthly", "Yearly", "8 visits a year", "Fortnightly; Monthly"]) {
    assert.equal(isInfrequent(s), true, s);
    assert.equal(needsContact({ scope: s }), false, s);
  }
  for (const s of ["Weekly (Fri)", "Daily Mon-Fri", "2 days a week (Tue, Fri)", "Daily Mon-Fri; Monthly", ""]) assert.equal(needsContact({ scope: s }), true, s);
});
