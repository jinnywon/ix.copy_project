import { test } from "node:test";
import assert from "node:assert/strict";
import { billingMonths, nearestYear, reviewIssue, servicePeriods, startEndDate, withYears } from "../lib/rep-check-review.ts";
import { monthlyPart, starFixes, starIssue } from "../lib/rep-check.ts";

// Repeating check → Review rules (owner, 25 Nov 2026), checked for a November 2026 invoice.
// [description, amount, ItemCode, expected: "F" flag / "N" no flag, group]
export const NOV = { y: 2026, m: 11 };
export const CASES: [string, number, string, "F" | "N", string][] = [
  // 2. single *
  ["*05/11", 50, "ex", "N", "*"], ["*28/10", 50, "ex", "F", "*"], ["*05/12", 50, "ex", "F", "*"],
  ["*28/10,05/11", 50, "ex", "F", "*"], ["*05/11,12/11,19/11", 50, "ex", "N", "*"],
  ["*01/11/2026–30/11/2026", 50, "ex", "N", "*"], ["*28/10/2026–05/11/2026", 50, "ex", "F", "*"],
  ["*xx/11", 50, "ex", "F", "*"], ["*00/11", 50, "ex", "F", "*"],
  ["*Extra cleaning service", 50, "ex", "F", "*"], ["*Additional cleaning | 11/2026", 50, "ex", "F", "*"],
  ["*Extra cleaning service | 05/11", 50, "", "N", "*"], ["*note 3 lights deliberately deactivated", 0, "", "N", "*"],
  // 3. billing (application) month
  ["*11/2026 Extra cleaning on 15/09", 50, "ex", "N", "billing"], ["*Extra cleaning on 15/09\n11/2026", 50, "ex", "N", "billing"],
  ["*Extra cleaning on 28/10 | 11/2026", 50, "ex", "N", "billing"], ["*Extra cleaning on 15/09 | 112026", 50, "ex", "N", "billing"],
  ["*Extra cleaning on 15/09", 50, "ex", "F", "billing"], ["*10/2026 Extra cleaning on 15/09", 50, "ex", "F", "billing"],
  ["*Extra cleaning on 15/09 | 11/2026 | 11/2026", 50, "ex", "F", "billing"], ["*Extra cleaning on 15/09 | 112026 | 10/2026", 50, "ex", "F", "billing"],
  ["*Extra cleaning on 05/12/2026 | 11/2026", 50, "ex", "F", "billing"], ["*Extra cleaning on 05/12 | 11/2026", 50, "ex", "F", "billing"],
  ["*Extra cleaning on 15/09 | 11/2026", 50, "ex", "N", "billing"],
  // 4. double **
  ["**28/10", 50, "ex", "N", "**"], ["**28/10,05/11", 50, "ex", "N", "**"], ["**15/09", 50, "ex", "F", "**"],
  ["**15/09,30/10", 50, "ex", "F", "**"], ["**05/11", 50, "ex", "F", "**"], ["**xx/11", 50, "ex", "F", "**"],
  ["**00/11", 50, "ex", "F", "**"], ["**Extra cleaning service", 50, "ex", "F", "**"], ["**28/10 | 11/2026", 50, "ex", "F", "**"],
  ["**Extra cleaning service | 11/2026", 50, "ex", "F", "**"],
  // 5. triple ***
  ["***28/10", 50, "ex", "F", "***"], ["***05/11", 50, "ex", "F", "***"], ["***Recently serviced 10/2026", 50, "ex", "F", "***"],
  ["***Extra done in April | 11/2026", 50, "ex", "F", "***"],
  // 6. date-only lines and notes (no Item)
  ["08,22/10", 0, "", "F", "dates"], ["01,08,15,22,29/10", 0, "", "F", "dates"], ["01/10/2026–31/10/2026", 0, "", "F", "dates"],
  ["08/10,02/11", 0, "", "F", "dates"], ["05/12", 0, "", "F", "dates"], ["02/11", 0, "", "N", "dates"], ["02/11,09/11", 0, "", "N", "dates"],
  ["1026", 0, "", "N", "dates"], ["2026", 0, "", "N", "dates"],
  ["Recently serviced 10/2026", 0, "", "N", "notes"], ["No re-visit for the missed bin collection as of 11/10/2024", 0, "", "N", "notes"],
  ["Next cleaning scheduled for 05/12/2026", 0, "", "N", "notes"], ["Due Apr 2027", 0, "", "N", "notes"], ["(02/05/08/11)", 0, "", "N", "notes"],
  ["Capital City as of 05/2024", 0, "", "N", "notes"], ["Hard rubbish removal 28/10", 0, "", "N", "notes"],
  // 1. Items: a missing star is never a flag; dated services on non-regular Items are checked
  ["Hard rubbish removal 28/10", 30, "Rubbish", "F", "items"], ["Hard rubbish removal 05/11", 30, "Rubbish", "N", "items"],
  ["Hard rubbish removal 15/09 | 11/2026", 30, "Rubbish", "N", "items"], ["Hard rubbish removal 15/09 | 10/2026", 30, "Rubbish", "F", "items"],
  ["Extra visit for missed bin collection 12/11", 33.9, "ex", "N", "items"], ["Extra visit 30/10", 33.9, "mb", "F", "items"],
  // incomplete service dates on billed Item lines without a star (not on notes, not on regular Cleaning / Gardening)
  ["Hard rubbish removal xx/11", 30, "Rubbish", "F", "items"], ["Weekly Bin Service | xx/11", 147.69, "bm", "F", "items"],
  ["Extra visit 00/11", 33.9, "exCleaning2", "F", "items"], ["Lights replaced xx/11/2026", 23, "m1", "F", "items"],
  ["Hard rubbish removal xx/11", 0, "Rubbish", "N", "items"], ["Hard rubbish removal xx/11", 0, "", "N", "items"],
  ["xx, xx/11", 0, "", "N", "items"], ["Cleaning Services | xx, xx/11 | 95.05/service", 205.95, "Cleaning", "N", "regular"],
  ["Toilet papers", 196, "Consumable", "N", "items"], ["Paper towels", 150, "Consumable", "N", "items"],
  ["Bins in Tuesday | 30.78/week | 133.38/month", 133.38, "BM", "N", "items"],
  ["Bin wash | Recently serviced 10/2026", 40, "m1", "N", "items"], ["Pest control | next service scheduled for 05/02/2027", 90, "ml", "N", "items"],
  ["Hard rubbish removal 28/10", 30, "Cleaning", "N", "regular"], ["Garden clean-up 28/10", 30, "Gardening", "N", "regular"],
  ["Cleaning Services | Fortnightly Tuesday w1 | 147.99/service | 320.65/month", 320.65, "Cleaning", "N", "regular"],
  ["Garden maintenance | inc level 2 balcony | 140.60/month", 140.6, "Gardening", "N", "regular"],
  // 7. Commenced / Terminated
  ["Commenced as of 02/10/2026", 0, "", "F", "commenced"], ["*Commenced as of 02/10/2026", 0, "", "F", "commenced"],
  ["**Commenced as of 02/10/2026", 0, "", "F", "commenced"], ["Commenced as of 05/11/2026", 0, "", "N", "commenced"],
  ["Commenced as of 02/12/2026", 0, "", "N", "commenced"], ["Commenced as of", 0, "", "F", "commenced"],
  ["Commenced as of xx/11/2026", 0, "", "F", "commenced"], ["Commenced as of 00/11", 0, "", "F", "commenced"],
  ["Commenced as of 02/10/2026 / Updated 05/11/2026", 0, "", "F", "commenced"], ["Commenced as of 05/11/2026 / Updated 02/10/2026", 0, "", "N", "commenced"],
  ["*Quarterly Gardening\nCommenced as of 03 Nov 2026", 0, "", "N", "commenced"], ["Weekly watering\nCommenced as of 28/09", 30.33, "Gardening", "F", "commenced"],
  ["Terminated as of 15/10/2026", 0, "", "F", "terminated"], ["Terminated as of 30/11/2026", 0, "", "N", "terminated"],
  ["Terminated on 05/01/2027", 0, "", "N", "terminated"], ["Terminated as of", 0, "", "F", "terminated"],
  ["Terminated 00/11/2026", 0, "", "F", "terminated"], ["*Terminated as of 02/10/2026 / Updated 05/11/2026", 0, "", "F", "terminated"],
  ["Bins service terminated as of xx/11/2026", 40, "BM", "F", "terminated"],
  // 8. Credit / Refund (negative Item lines)
  ["*Credit applied for 7 missed bin washing services (Aug-Oct 2026) / 112026", -112, "ex", "N", "credit"],
  ["*Credit applied for missed visits (02/10, 09/10) / 112026", -40, "ex", "N", "credit"],
  ["*Credit for missed visit 28/10 | 11/2026", -40, "ex", "N", "credit"],
  ["*Credit applied for missed service in September\n11/2026", -40, "ex", "N", "credit"],
  ["*Credit applied for missed service (Aug-Oct 2026) / 102026", -40, "ex", "F", "credit"],
  ["*Credit applied for missed service (Aug-Oct 2026) / 122026", -40, "ex", "F", "credit"],
  ["*Credit applied for missed service (Aug-Oct 2026)", -40, "ex", "F", "credit"],
  ["*Credit applied for missed service / 112026", -40, "ex", "F", "credit"],
  ["Credit applied for missed service (Aug-Oct 2026) / 112026", -40, "ex", "F", "credit"],
  ["**Credit applied for missed service (Aug-Oct 2026) / 112026", -40, "ex", "F", "credit"],
  ["**Refund 28/10 | 11/2026", -40, "ex", "F", "credit"],
  ["*Credit (Aug-Oct 2026) / 112026 / 112026", -40, "ex", "F", "credit"],
  ["*Credit (Aug-Oct 2026) / 112026 / 11/2026", -40, "ex", "F", "credit"],
  ["*Credit (Aug-Oct 2026) / 102026 / 112026", -40, "ex", "F", "credit"],
  // real SOR lines with their real Item codes (from the 30 Oct 2026 invoices; site names and addresses left out)
  ["*Basement broken glass cleaned\n18/10", 25, "exCleaning", "F", "real Item"], ["*Graffiti removed\nfire door\n12/11", 40, "exCleaning", "N", "real Item"],
  ["*Toilet seat replaced\nFemale toilet\n04/11", 150, "Maintenance", "N", "real Item"], ["*A light tube/globe replaced\n\n16/10", 23, "m1", "F", "real Item"],
  ["*Extra visit for missed bin collection by the council\n(Yellow bins)\n09/11", 33.9, "exCleaning2", "N", "real Item"],
  ["Monthly Polished Wood Cleaning\n\n105.31/service", 105.31, "Cleaning", "N", "real Item"],
  ["Weekly Bin Service\n\nBins - Thur/Fri\nNo bin wash\n\nUnits: 18", 147.69, "bm", "N", "real Item"],
  ["Rubbish removal &\nRecycling Bins\nDaily general bins\nOnce a week", 3198.29, "Bins", "N", "real Item"],
  ["Quarterly drain cleaning for awning and rooftop\n\n4 visits per annum", 98.53, "rxClean", "N", "real Item"],
  ["6 Monthly External Windows Cleaning\n(02, 08)\n\n92.50/service", 0, "rxClean", "N", "real Item"],
  ["Sanitary bins x 4, 16.83\nL1, L2, L4, L5", 67.32, "Washroom", "N", "real Item"], ["Hand soap\n11/month", 11, "Consumables", "N", "real Item"],
  ["Fortnightly Gardening W2\n\n70.00/service\n151.67/month", 151.67, "Gardening", "N", "real Item"],
  // real SOR November lines (anonymised: no site names or addresses)
  ["*Refund: Missed bin service \n17/11 bin in (half service refund)\n\n11/2026", -20.43, "ex", "N", "real"],
  ["*Extra initial extensive garden clean-up\n03/11", 135, "ex", "N", "real"],
  ["*Excessive green waste removal\n730L/bag X 3EA\n17/11", 136.5, "ex", "N", "real"],
  ["*3 x circular light tube/globe replaced\n\n16/11", 102, "ex", "N", "real"],
  ["*6 monthly pool deck mop cleaning \n09/10", 30, "ex", "F", "real"],
  ["**Pressure cleaning of pathways and the lower section of the fence\n30/10", 220, "ex", "N", "real"],
  ["**Placed hard rubbish out for the council collection\n28/10", 35, "ex", "N", "real"],
  ["*11/2026\n\nBiannual gardening service completed in May 2026 but not previously invoiced", 1551.95, "ex", "F", "real"],
  ["06, 20/11", 0, "", "N", "real"],
  ["6 Monthly windows clean\n\nDue Mar Sep\n\n153 per service\n\nRecent service on 10/09/2026", 0, "", "N", "real"],
  ["Quarterly Trimming\nof overhanging branches\n4 visits per annum\n\n(02/05/08/11)\n\n98.82/service\n32.94/month", 32.94, "Gardening", "N", "real"],
  ["Quarterly Gardening maintenance\n\n260.31/service\n86.76/month\n\n1126", 86.76, "Gardening", "N", "real"],
  ["Auto Sanitary bin x 2, 19.86\n- L1 x 2", 39.72, "Washroom", "N", "real"],
  ["Hand Soap 5L", 22, "Consumable", "N", "real"],
  ["-----------------------------------------", 0, ".", "N", "real"],
];

test("Review rules: every example (November 2026 invoice)", () => {
  for (const [d, amount, item, want] of CASES) {
    const r = reviewIssue({ Description: d, LineAmount: amount, ItemCode: item || undefined }, NOV);
    assert.equal(r ? "F" : "N", want, `${JSON.stringify(d)} (${item || "no Item"}, ${amount}) → ${r?.why ?? "no flag"}`);
  }
});

// A back charge for a service period written as a month-and-year range (owner, 9 Dec 2026) — December 2026 invoice.
const DEC = { y: 2026, m: 12 };
const BACK = "*Back charge for weekly car park cleaning services due to partial undercharging from October 2025 to September 2026.\n\n122026";
export const PERIOD_CASES: [string, number, string, "F" | "N"][] = [
  [BACK, 500, "exCleaning", "N"], [BACK, 500, "", "N"], [BACK, 500, "Cleaning", "N"],
  ["*Back charge for car park cleaning | Oct 2025 – Sep 2026 | 12/2026", 500, "exCleaning", "N"],
  ["*Back charge for bin washing Aug–Oct 2026 | 122026", 300, "bm", "N"],
  ["*Back charge for bin washing (Aug-Oct 2026)\n122026", 300, "bm", "N"],
  ["*Back charge Nov 2025 - Jan 2026 | 122026", 300, "bm", "N"],
  ["*Back charge Oct 2025 through Sep 2026 122026", 300, "bm", "N"],
  // still flagged: no service date or period, a period without a year, wrong / repeated / missing billing month
  ["*Back charge for weekly car park cleaning services due to partial undercharging.\n\n122026", 500, "exCleaning", "F"],
  ["*Additional cleaning | 12/2026", 500, "exCleaning", "F"],
  ["*Back charge from May to September | 122026", 500, "exCleaning", "F"],
  ["*Back charge from October 2025 | 122026", 500, "exCleaning", "F"],
  [BACK.replace("122026", "112026"), 500, "exCleaning", "F"],
  [BACK.replace("122026", "122026 | 12/2026"), 500, "exCleaning", "F"],
  [BACK.replace("122026", ""), 500, "exCleaning", "F"],
  ["*Back charge Oct 2026 – Feb 2027 | 122026", 500, "exCleaning", "F"], // the period ends after this invoice
  [BACK.replace("*", "**"), 500, "exCleaning", "F"], [BACK.replace("*", "***"), 500, "exCleaning", "F"],
  // Credits unchanged
  ["*Credit applied for missed service (Aug-Oct 2026) | 122026", -60, "bm", "N"],
  ["*Credit applied for missed service | 122026", -60, "bm", "F"],
];

test("Review: a back charge with a month-and-year service period and this month's billing month (December 2026)", () => {
  for (const [d, amount, item, want] of PERIOD_CASES) {
    const r = reviewIssue({ Description: d, LineAmount: amount, ItemCode: item || undefined }, DEC);
    assert.equal(r ? "F" : "N", want, `${JSON.stringify(d)} (${item || "no Item"}, ${amount}) → ${r?.why ?? "no flag"}`);
  }
  assert.deepEqual(servicePeriods("Aug–Oct 2026; Nov 2025 - Jan 2026; October 2025 to September 2026"), [
    { from: { y: 2026, m: 8 }, to: { y: 2026, m: 10 } },
    { from: { y: 2025, m: 11 }, to: { y: 2026, m: 1 } },
    { from: { y: 2025, m: 10 }, to: { y: 2026, m: 9 } },
  ]);
  // the Monthly report keeps its original rules (unchanged: it still asks for a date on this line)
  assert.equal(starIssue(BACK, 500, DEC)?.why, "* extra with an amount but no date");
});

// A negative line whose dates are all in the invoice month needs no separate billing month (owner, 9 Dec 2026).
const BOND = "*Site key bond fee\n1 x Main entrance\n1 x Bin room & fire stairkey\n2 x Carpark remote\n";
export const CREDIT_MONTH_CASES: [string, number, string, "F" | "N"][] = [
  [BOND + "03/12", -420, "Maintenance", "N"],
  [BOND + "03/12, 10/12", -420, "Maintenance", "N"],
  ["*Refund: missed bin service 17/12", -30, "bm", "N"],
  ["*Credit applied for missed visit 08/12", -60, "Cleaning", "N"],
  [BOND + "03/12\n122026", -420, "Maintenance", "N"],
  // an earlier (or later) date or a period still needs this month's billing month
  [BOND + "03/11", -420, "Maintenance", "F"],
  [BOND + "05/01", -420, "Maintenance", "F"],
  ["*Credit applied for missed visits (02/10, 09/10)", -60, "bm", "F"],
  ["*Credit applied for missed visits 25/11, 03/12", -60, "bm", "F"],
  ["*Credit applied for missed service (Aug-Oct 2026) 03/12", -60, "bm", "F"],
  ["*Credit for missed service Nov 2026 | 03/12", -60, "bm", "F"],
  ["*Credit applied for missed service (11/2026) 03/12", -60, "bm", "F"],
  // the other Credit rules are unchanged
  [BOND.replace("*", "**") + "03/12", -420, "Maintenance", "F"],
  [BOND.replace("*", "") + "03/12", -420, "Maintenance", "F"],
  [BOND + "03/12\n112026", -420, "Maintenance", "F"],
  [BOND + "03/12\n122026\n12/2026", -420, "Maintenance", "F"],
  [BOND, -420, "Maintenance", "F"],
  ["*Credit applied for 7 missed bin washing services (Aug-Oct 2026) / 122026", -60, "bm", "N"],
  ["*Credit applied for missed service / 122026", -60, "bm", "F"],
];

test("Review: a Credit/Refund dated only in the invoice month needs no billing month (December 2026)", () => {
  for (const [d, amount, item, want] of CREDIT_MONTH_CASES) {
    const r = reviewIssue({ Description: d, LineAmount: amount, ItemCode: item }, DEC);
    assert.equal(r ? "F" : "N", want, `${JSON.stringify(d)} (${item}, ${amount}) → ${r?.why ?? "no flag"}`);
  }
  // the Monthly report keeps its original rules
  assert.equal(starIssue(BOND + "03/12", -420, DEC), null);
});

test("Review: one warning per line, with every reason in it", () => {
  const r = reviewIssue({ Description: "***Commenced as of 02/10/2026", LineAmount: 0 }, NOV)!;
  assert.match(r.why, /\*\*\* is not an approved format/);
  assert.match(r.why, /commenced Oct 2026/);
  assert.equal(reviewIssue({ Description: "**xx/11", LineAmount: 50 }, NOV)!.why, "service date not confirmed (xx/11)");
});

test("Review helpers: billing months vs affected periods; Commenced / Terminated dates", () => {
  // a date without a year takes the year closest to the invoice month (Review only)
  assert.equal(nearestYear(12, NOV), 2026);                 // 05/12 on a November invoice = Dec 2026 (next month)
  assert.equal(nearestYear(9, NOV), 2026);
  assert.equal(nearestYear(12, { y: 2027, m: 1 }), 2026);   // 28/12 on a January invoice = last December
  assert.equal(nearestYear(1, { y: 2026, m: 12 }), 2027);   // 05/01 on a December invoice = next January
  assert.equal(nearestYear(5, NOV), 2026);                  // 6 months either way: the past
  assert.equal(withYears("08,22/10 | 05/12 | 15/10/2026 | 11/2026 | 380.25/16", NOV), "08,22/10/2026 | 05/12/2026 | 15/10/2026 | 11/2026 | 380.25/16");
  assert.match(reviewIssue({ Description: "05/12", LineAmount: 0 }, NOV)!.why, /Dec 2026 \(later than this invoice\)/);
  assert.match(reviewIssue({ Description: "*05/12", LineAmount: 50 }, NOV)!.why, /Dec 2026 — later than this invoice/);
  assert.match(reviewIssue({ Description: "*Extra cleaning on 05/12 | 11/2026", LineAmount: 50 }, NOV)!.why, /Dec 2026 — later than this invoice/);
  const JAN = { y: 2027, m: 1 };
  assert.match(reviewIssue({ Description: "*28/12", LineAmount: 50 }, JAN)!.why, /last month \(Dec 2026\)/);
  assert.equal(reviewIssue({ Description: "**28/12", LineAmount: 50 }, JAN), null);
  assert.equal(reviewIssue({ Description: "28/12, 05/01", LineAmount: 0 }, JAN)!.why.includes("Dec 2026"), true);
  assert.deepEqual(billingMonths("*Credit (Aug-Oct 2026) / 112026").months, [{ y: 2026, m: 11 }]);
  assert.deepEqual(billingMonths("*Credit (10/2026) | 11/2026").months, [{ y: 2026, m: 11 }]); // in brackets = the period
  assert.deepEqual(billingMonths("*Extra 15/10/2026 | 11/2026").months, [{ y: 2026, m: 11 }]);
  assert.deepEqual(billingMonths("Monthly cleaning 1126 | 2026").months, []);
  assert.equal(startEndDate("Commenced as of 02/10/2026 / Updated 05/11/2026", NOV)!.at!.m, 10);
  assert.equal(startEndDate("commencing Dec 2026", NOV)!.state, "incomplete");
  assert.equal(startEndDate("Terminated as of", NOV)!.state, "missing");
});

test("Monthly report keeps the original star rules (Review rules not used)", () => {
  // lines whose result differs between Review and the original rules
  assert.equal(starIssue("**Extra cleaning service | 11/2026", 50, NOV), null);
  assert.equal(starIssue("***Extra done in April\n11/2026", 100, NOV), null);
  assert.equal(starIssue("Commenced as of", 0, NOV), null);
  assert.match(starIssue("*05/12", 50, NOV)!.why, /Dec 2025/); // original year rule kept for the Monthly report
  assert.equal(starIssue("Hard rubbish removal xx/11", 30, NOV), null);
  const t = (id: string, desc: string, amount: number, item?: string) => ({
    RepeatingInvoiceID: id, Reference: "S2 [Month Year]", Status: "AUTHORISED", Contact: { Name: "SP " + id },
    Schedule: { NextScheduledDateString: "2026-11-30" }, LineItems: [{ Description: desc, LineAmount: amount, ItemCode: item }],
  });
  const list = [t("a", "**Extra cleaning service | 11/2026", 50, "ex"), t("b", "***Extra done in April\n11/2026", 100, "ex"),
    t("c", "Hard rubbish removal 28/10", 30, "Rubbish"), t("d", "08,22/10", 0)];
  assert.equal(starFixes("SOR", list, NOV).length, 0);
  assert.equal(monthlyPart("SOR", list, [], { y: 2026, m: 10 }).fixes.length, 0);
  const { reviewIssue: check } = { reviewIssue };
  assert.deepEqual(starFixes("SOR", list, NOV, { check }).map((r) => r.id), ["a", "b", "c", "d"]);
  // filters unchanged: not S1–S5 / not invoicing this month
  const other = [{ ...t("e", "***x", 1, "ex"), Reference: "C2 [Month Year]" }, { ...t("f", "***x", 1, "ex"), Schedule: { NextScheduledDateString: "2026-12-30" } }];
  assert.equal(starFixes("SOR", other, NOV, { check }).length, 0);
});
