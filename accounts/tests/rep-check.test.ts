import { test } from "node:test";
import assert from "node:assert/strict";
import { dueInfo, dueRows, lineDates, monthlyPart, perService, repeatingEditUrl, starFixes, starIssue } from "../lib/rep-check.ts";

const OCT = { y: 2026, m: 10 };

test("lineDates: service dates and billing months", () => {
  assert.deepEqual(lineDates("*A light replaced | 13/10", OCT), { service: [{ y: 2026, m: 10 }], billing: [] });
  assert.deepEqual(lineDates("** 14,28/09/2026 refund", OCT).service, [{ y: 2026, m: 9 }]);
  assert.deepEqual(lineDates("***extra done 04/2026 10/2026", OCT).billing, [{ y: 2026, m: 4 }, { y: 2026, m: 10 }]);
  assert.deepEqual(lineDates("*cleaning 15/12", OCT).service, [{ y: 2025, m: 12 }]); // a month after Oct = last year
});

test("one star: memo left alone; this month fine; last month / older flagged", () => {
  assert.equal(starIssue("*note 3 lights deliberately deactivated", 0, OCT), null);
  assert.equal(starIssue("*A light replaced\n13/10", 23, OCT), null);
  assert.match(starIssue("*A light replaced\n19/09", 23, OCT)!.why, /last month/);
  assert.match(starIssue("*Graffiti\n05/07", 50, OCT)!.why, /old extra/);
  assert.match(starIssue("*Glass panels wash clean", 120, OCT)!.why, /no date/);
  assert.equal(starIssue("*Commenced as of 12/2026 Quarterly", 0, OCT), null);
  assert.equal(starIssue("*Service to continue until 30/07/2029", 0, OCT), null);
});

test("two stars: last month kept; billing month this month kept; older or this month flagged", () => {
  assert.equal(starIssue("**A light replaced\n30/09", 23, OCT), null);
  assert.equal(starIssue("**Refund: 1 x September lawn service\n10/2026", -80, OCT), null);
  assert.match(starIssue("**Garage doors cleaning\n26/08", 61.95, OCT)!.why, /\*\*\* with billing month 10\/2026/);
  assert.match(starIssue("**Rubbish\n28/09, 05/10", 70, OCT)!.why, /should be \*/);
});

test("three stars: billing month this month = bill; earlier = delete; none = fix", () => {
  assert.equal(starIssue("***Extra done in April\n10/2026", 100, OCT), null);
  assert.match(starIssue("***Extra done in April\n09/2026", 100, OCT)!.why, /delete/);
  assert.match(starIssue("***Extra done in April", 100, OCT)!.why, /needs the billing month/);
});

test("starFixes: S1–S5 templates invoicing this month only", () => {
  const t = (ref: string, next: string, desc: string) => ({
    RepeatingInvoiceID: ref + next, Reference: ref, Status: "AUTHORISED", Contact: { Name: "SP 1" },
    Schedule: { NextScheduledDateString: next }, LineItems: [{ Description: desc, UnitAmount: 20, Quantity: 1 }],
  });
  const rows = starFixes("SOR", [
    t("S5 [Month Year]", "2026-10-30", "*Hard rubbish 19/09"),
    t("C2 [Month Year]", "2026-10-30", "*Hard rubbish 19/09"),    // not S1–S5
    t("S2 [Month Year]", "2026-12-30", "*Hard rubbish 19/09"),    // not invoicing this month
    t("S3 [Month Year]", "2026-10-30", "*Hard rubbish 03/10"),    // fine
  ], OCT);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ref, "S5 [Month Year]");
});

test("dueInfo: month lists, next due, mm/yyyy; 'due to …' ignored", () => {
  assert.deepEqual(dueInfo("Quarterly bins wash\nDue Feb May Aug Nov\n120/service")?.months, [2, 5, 8, 11]);
  assert.deepEqual(dueInfo("Due: Mar, Jun, Sep, Dec")?.months, [3, 6, 9, 12]);
  assert.deepEqual(dueInfo("6 Monthly\nNext due Feb 2027")?.next, { y: 2027, m: 2 });
  assert.deepEqual(dueInfo("Annual\ndue: 03/2027")?.next, { y: 2027, m: 3 });
  assert.equal(dueInfo("Credit due to the missed council collection"), null);
  // month names alone on a line (no "Due") — owner, 5 Nov 2026; season ranges and month headers are not due lists
  assert.deepEqual(dueInfo("//Quarterly Gardening\n4 visits per annum\nFeb May Aug Nov\n\n290.00/service")?.months, [2, 5, 8, 11]);
  assert.equal(dueInfo("Lawn Maintenance |\n21 visits per annum\nMay to Aug – Monthly (4 visits)\nSep to Apr – Fortnightly"), null);
  assert.equal(dueInfo("November 2026\n\n02,16"), null);
  // not monthly, no month written → listed with no month (owner, 5 Nov 2026)
  assert.deepEqual(dueInfo("Quarterly Gardening\n4 visits per annum\n163.20/service"), { months: [], next: null, text: "Quarterly" });
  assert.equal(dueInfo("Window clean\n2 visits per annum")?.text, "2 visits per annum");
  assert.equal(dueInfo("Lawn Maintenance\n18 visits per annum\nApr to Sep – Monthly (6 visits)"), null);
  assert.equal(dueInfo("/Fortnightly Clean W1 Tues\n51.69/service"), null);
  assert.equal(perService("Quarterly\n463.31/service"), 463.31);
  assert.equal(perService("65 per service"), 65);
});

test("dueRows: due this month / next month / next-due passed", () => {
  const t = (desc: string) => ({ RepeatingInvoiceID: desc, Status: "AUTHORISED", Contact: { Name: "SP 1" }, Reference: "S1 [Month Year]", LineItems: [{ Description: desc, UnitAmount: 0 }] });
  const r = dueRows("SOR", [t("Quarterly\nDue Jan Apr Jul Oct"), t("Quarterly\nDue Feb May Aug Nov"), t("Yearly\nNext due Jun 2026"), t("Yearly\nNext due Mar 2027")], OCT);
  assert.deepEqual(r.map((x) => x.state), ["this", "next", "passed", ""]);
});

test("repeatingEditUrl switches organisation first", () => {
  assert.equal(repeatingEditUrl("!1jrRM", "abc"),
    "https://go.xero.com/organisationlogin/default.aspx?shortcode=!1jrRM&redirecturl=%2FRepeatTransactions%2FEdit.aspx%3FinvoiceID%3Dabc%26type%3DAR");
});

test("isBilled: an amount line with the per-service price or naming the work", async () => {
  const { isBilled } = await import("../lib/rep-check.ts");
  const due = { item: "Quarterly Balustrade glass & window squeeze cleaning", perService: 266.44 };
  assert.equal(isBilled(due, [{ Description: "Weekly Cleaning", UnitAmount: 500, Quantity: 1 }]), false);
  assert.equal(isBilled(due, [{ Description: "*Balustrade glass cleaning | 15/09", UnitAmount: 250, Quantity: 1 }]), true);
  assert.equal(isBilled(due, [{ Description: "*Extra", UnitAmount: 266.44, Quantity: 1 }]), true);
  assert.equal(isBilled(due, [{ Description: "Balustrade glass window", UnitAmount: 0, Quantity: 1 }]), false); // no amount
});

test("monthlyPart: not-billed due extras this month, next month's extras, fixes for next month", async () => {
  const { monthlyPart } = await import("../lib/rep-check.ts");
  const t = (id: string, desc: string, amt = 0, next = "2026-11-30") => ({
    RepeatingInvoiceID: id, Status: "AUTHORISED", Reference: "S5 [Month Year]", Contact: { Name: id, ContactID: "c" + id },
    Schedule: { NextScheduledDateString: next }, LineItems: [{ Description: desc, UnitAmount: amt, Quantity: 1 }],
  });
  const part = monthlyPart("SOR", [
    t("a", "Quarterly bins wash\nDue Jan Apr Jul Oct\n120/service"),           // due Oct, billed below
    t("b", "Quarterly pruning\nDue Jan Apr Jul Oct\n99.11/service"),           // due Oct, not billed
    t("c", "6 monthly windows\nDue May Nov\n180/service"),                     // due Nov
    t("d", "Quarterly gardening\nDue Jan Apr Jul Oct\n103.08/service", 34.36),  // billed monthly → not an extra
    t("e", "*Hard rubbish | 19/10", 50),                                        // Oct extra still on the Nov invoice
    t("f", "Commenced as of 12/2026\nDue Mar Jun Sep Dec Oct\n65 per service"), // not started
  ], [{ Contact: { ContactID: "ca" }, LineItems: [{ Description: "*Quarterly bins wash | 12/10", UnitAmount: 120, Quantity: 1 }] }], { y: 2026, m: 10 });
  assert.deepEqual(part.notBilled.map((d) => d.id), ["b"]);
  assert.deepEqual(part.nextDue.map((d) => d.id), ["c"]);
  assert.deepEqual(part.fixes.map((f) => f.id), ["e"]);
});

test("Invoice Review warm window: Mon–Fri 08:00–14:59 Sydney (owner, 19 Oct 2026)", async () => {
  const { inRepeatingWarmWindow } = await import("../lib/rep-check.ts");
  const at = (iso: string) => inRepeatingWarmWindow(new Date(iso));
  assert.equal(at("2026-10-19T21:00:00Z"), true); // Tue 20 Oct 08:00 AEDT
  assert.equal(at("2026-10-20T03:59:00Z"), true); // Tue 14:59
  assert.equal(at("2026-10-20T04:00:00Z"), false); // Tue 15:00
  assert.equal(at("2026-10-19T20:59:00Z"), false); // Tue 07:59
  assert.equal(at("2026-10-23T23:00:00Z"), false); // Sat 24 Oct 10:00
});

test("team filter: codes starting with the team, S4 also G24 / G4P (owner, 15 Oct 2026)", async () => {
  const { refInTeam, refCodes } = await import("../lib/rep-check.ts");
  assert.deepEqual(refCodes("S44,G24 [Month Year]"), ["S44", "G24"]);
  assert.equal(refInTeam("S4", "G24 [Month Year]"), true);
  assert.equal(refInTeam("S4", "G4p [Month Year]"), true);
  assert.equal(refInTeam("S4", "S4d [Month Year]"), true);
  assert.equal(refInTeam("S3", "S35 [Month Year]"), false); // S35 is S5's (owner, 18 Oct 2026)
  assert.equal(refInTeam("S5", "S35 [Month Year]"), true);
  assert.equal(refInTeam("S3", "S3P [Month Year]"), true);
  assert.equal(refInTeam("S3", "S3d [Month Year]"), true);
  assert.equal(refInTeam("S2", "G24 [Month Year]"), false);
  assert.equal(refInTeam("S4", "C2S4T [Month Year]"), false);
});

test("taxNotExclusive: live repeating invoices not set to Tax Exclusive (owner, 15 Oct 2026)", async () => {
  const { taxNotExclusive } = await import("../lib/rep-check.ts");
  const t = (id: string, LineAmountTypes: string, Status = "AUTHORISED") => ({ RepeatingInvoiceID: id, Type: "ACCREC", Status, LineAmountTypes, Contact: { Name: id } });
  const rows = taxNotExclusive("SOR", [t("a", "Exclusive"), t("b", "Inclusive"), t("c", "NoTax"), t("d", "Inclusive", "DELETED")]);
  assert.deepEqual(rows.map((r) => [r.id, r.amounts]), [["b", "Tax Inclusive"], ["c", "No Tax"]]);
});

test("commenced notes: flagged once the month has passed (owner, 22 Oct 2026)", async () => {
  const { starIssue, commencedMonth } = await import("../lib/rep-check.ts");
  const oct = { y: 2026, m: 10 };
  assert.match(starIssue("*commenced as of 10/09/2026\ntest", 0, oct)!.why, /commenced Sep 2026/);
  assert.equal(starIssue("*Commenced as of Oct 2026", 0, oct), null); // this month: left alone
  assert.equal(starIssue("*Commenced as of 12/2026 | Quarterly window cleaning", 65, oct), null); // later
  assert.match(starIssue("Commenced as of 28/09 | Weekly watering", 30.33, oct)!.why, /Sep 2026/); // no star, no year
  assert.equal(starIssue("*4 Monthly Garden Maintenance commencing Dec 2026", 0, oct), null);
  assert.equal(commencedMonth("costs reviewed six months after the commencement date", oct), null);
  assert.deepEqual(commencedMonth("*Commenced on 12/10/2026", oct), { y: 2026, m: 10 });
});

test("Review takes TeamForce repeating invoices without an S code (owner, 23 Oct 2026)", async () => {
  const { starFixes } = await import("../lib/rep-check.ts");
  const t = { RepeatingInvoiceID: "r1", Type: "ACCREC", Status: "AUTHORISED", Reference: "TF [Month Year]", Contact: { Name: "SP 8079" },
    Schedule: { NextScheduledDateString: "2026-10-30" }, LineItems: [{ Description: "*Weed treatment spyaed\n\n29/09", UnitAmount: 50, Quantity: 1 }] };
  assert.equal(starFixes("TF", [t], { y: 2026, m: 10 }).length, 1);
  assert.equal(starFixes("SOR", [t], { y: 2026, m: 10 }).length, 0);
});

test("Review, no star: only date-only lines are checked; notes with words are not (owner, 24 Nov 2026)", () => {
  const NOV = { y: 2026, m: 11 };
  const R = { plainDates: true };
  const flag = (d: string, amt = 0) => starIssue(d, amt, NOV, R);
  // date-only lines: any date outside the invoice month
  assert.match(flag("08,22/10")!.why, /Oct 2026 \(last month\)/);
  assert.match(flag("01,08,15,22,29/10")!.why, /Oct 2026/);
  assert.match(flag("01/10/2026 - 31/10/2026")!.why, /Oct 2026/);
  assert.match(flag("08/10, 02/11")!.why, /Oct 2026/);
  assert.match(flag("02/10/2026")!.why, /Oct 2026/);
  assert.match(flag("15/09/2026")!.why, /Sep 2026 \(an earlier month\)/);
  assert.match(flag("10/2026")!.why, /Oct 2026/);
  assert.match(flag("05/12")!.why, /Dec 2025/);                       // no year: a later month is last year (lineDates)
  assert.match(flag("05/12/2026")!.why, /Dec 2026 \(later than this invoice\)/);
  assert.match(flag("06(Mon), 20/10")!.why, /Oct 2026/);              // Xero Reset's day notes
  assert.equal(flag("02/11"), null);
  assert.equal(flag("02/11, 09/11"), null);
  assert.equal(flag("06, 20/11"), null);
  assert.equal(flag("01/11/2026 - 30/11/2026"), null);
  assert.equal(flag("1026"), null);
  assert.equal(flag("2026"), null);
  assert.equal(flag("24/7"), null);
  // notes with words: not flagged for their dates (owner's examples + real lines)
  for (const note of [
    "Recently serviced 10/2026", "Recently serviced 08/2026", "No re-visit for the missed bin collection as of 11/10/2024",
    "Missed bin not do not charge as of 02/10/2026", "Reduced scope due to ongoing construction work as of 11/2025",
    "Capital City as of 05/2024", "Next cleaning scheduled for 05/12/2026", "(02/05/08/11)", "Due Apr 2027",
    "6 Monthly windows clean\n\nDue Jun Dec\n\nRecent serviced on 10/06/2026", "Hard rubbish removal 28/10",
    "Window clean 15/09/2026", "Rubbish 15/10 - 14/11/2026", "24/7 access to the bin room", "Extra 1/2 day pressure wash",
  ]) assert.equal(flag(note), null, note);
  assert.equal(flag("Quarterly Trimming\nof overhanging branches\n4 visits per annum\n\n(02/05/08/11)\n\n98.82/service\n32.94/month", 32.94), null);
  assert.equal(flag("Cleaning Services | Fortnightly Tuesday w1 | 147.99/service | 320.65/month", 320.65), null);
  // Brian's commenced rule still applies to lines without a star (one warning)
  assert.match(flag("Commenced as of 28/09 | Weekly watering", 30.33)!.why, /^commenced Sep 2026/);
  assert.equal(flag("Commenced as of 05/11/2026"), null);
});

test("Monthly report path: no date check on lines without a star (Brian's original rules)", () => {
  const NOV = { y: 2026, m: 11 };
  assert.equal(starIssue("08,22/10", 0, NOV), null);
  assert.equal(starIssue("Recently serviced 10/2026", 0, NOV), null);
  assert.match(starIssue("Commenced as of 28/09 | Weekly watering", 30.33, NOV)!.why, /commenced Sep 2026/);
  const t = (id: string, desc: string) => ({
    RepeatingInvoiceID: id, Reference: "S2 [Month Year]", Status: "AUTHORISED", Contact: { Name: "SP " + id },
    Schedule: { NextScheduledDateString: "2026-11-30" }, LineItems: [{ Description: desc, UnitAmount: 0 }],
  });
  const list = [t("a", "08,22/10"), t("b", "Recently serviced 10/2026")];
  assert.equal(starFixes("SOR", list, NOV).length, 0);                                   // Monthly report: off
  assert.deepEqual(starFixes("SOR", list, NOV, { plainDates: true }).map((r) => r.id), ["a"]); // Review: date-only line only
  assert.equal(monthlyPart("SOR", list, [], { y: 2026, m: 10 }).fixes.length, 0);        // report for Oct = Nov invoices
});

test("star rules unchanged next to the Review date-only check", () => {
  const NOV = { y: 2026, m: 11 };
  for (const opts of [{}, { plainDates: true }]) {
    assert.match(starIssue("*Hard rubbish 28/10", 50, NOV, opts)!.why, /dated last month \(Oct 2026\) → should be \*\* to bill now/);
    assert.equal(starIssue("**Hard rubbish 28/10", 50, NOV, opts), null);
    assert.match(starIssue("*Graffiti 02/10/2026", 50, NOV, opts)!.why, /should be \*\*/);
    assert.equal(starIssue("*Graffiti 10/11/2026", 50, NOV, opts), null);
    assert.match(starIssue("*24/7 access", 50, NOV, opts)!.why, /old extra/);
    assert.match(starIssue("*28/10", 50, NOV, opts)!.why, /should be \*\*/);
    assert.equal(starIssue("**Extra cleaning service | 11/2026", 50, NOV, opts), null);
  }
  const rows = starFixes("SOR", [{
    RepeatingInvoiceID: "a", Reference: "S2 [Month Year]", Status: "AUTHORISED", Contact: { Name: "SP 2" },
    Schedule: { NextScheduledDateString: "2026-11-30" },
    LineItems: [{ Description: "28/10", UnitAmount: 0 }, { Description: "**Lights 28/10", UnitAmount: 30 }],
  }, {
    RepeatingInvoiceID: "b", Reference: "C2 [Month Year]", Status: "AUTHORISED", Contact: { Name: "SP 3" },
    Schedule: { NextScheduledDateString: "2026-11-30" }, LineItems: [{ Description: "28/10", UnitAmount: 0 }],
  }], NOV, { plainDates: true });
  assert.equal(rows.length, 1); // C2 is not S1–S5: filter unchanged
  assert.equal(rows[0].issues.length, 1);
  assert.equal(rows[0].issues[0].stars, 0);
});
