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

test("numeric month schedules: Due list and Monthly report read them the same way (owner, 14 Dec 2026)", async () => {
  const { numericMonths, monthlyPart } = await import("../lib/rep-check.ts");
  const ok: [string, number[]][] = [
    ["03 06 09 12", [3, 6, 9, 12]], ["01 04 07 10", [1, 4, 7, 10]], ["02, 05, 08, 11", [2, 5, 8, 11]], ["03,06,09,12", [3, 6, 9, 12]],
    ["(06, 12)", [6, 12]], ["(02 05 08 11)", [2, 5, 8, 11]], ["(02/05/08/11)", [2, 5, 8, 11]], ["Due 3 6 9 12", [3, 6, 9, 12]], ["Due: 03 09", [3, 9]],
  ];
  for (const [t, m] of ok) assert.deepEqual(numericMonths(t)?.months, m, t);
  // not month schedules: service dates, prices, quantities, billing months, commencement codes, other numbers
  for (const t of ["06, 20/11", "02,05/10", "15/10/2026", "03/11", "(02/05)", "179.48 per service", "112026", "11/2026", "1126",
    "120/260", "2 x 3", "12 06", "03 06 13", "1 2", "01 01", "Garage x 9", "21 visits per annum", "05 10 15 20", "03 06 09 12 extra"])
    assert.equal(numericMonths(t), null, t);
  // month names still work; an explicit "Next due" still wins
  assert.deepEqual(dueInfo("Quarterly\nMar Jun Sep Dec")?.months, [3, 6, 9, 12]);
  assert.deepEqual(dueInfo("6 Monthly Carpark Hose Wash\n(01, 07)\n\n369.51/service\n\nNext due  Jan 2027")?.next, { y: 2027, m: 1 });
  // real lines (Item rxClean, and a note line with no Item)
  assert.deepEqual(dueInfo("Quarterly garage rooftop\n4 visits per annum\n03,06,09,12\n\n179.48 per service")?.months, [3, 6, 9, 12]);
  assert.deepEqual(dueInfo("6 Monthly Carpet Steam Cleaning of the common area\n\n237.12/service\n\n(06, 12)")?.months, [6, 12]);
  assert.equal(dueInfo("*Extra visit for missed bin collection by the council\n02,05/10"), null);

  const DEC = { y: 2026, m: 12 };
  const t = (id: string, desc: string, amt = 0, item?: string) => ({
    RepeatingInvoiceID: id, Status: "AUTHORISED", Reference: "S1 [Month Year]", Contact: { Name: id, ContactID: "c" + id },
    Schedule: { NextScheduledDateString: "2027-01-30" }, LineItems: [{ Description: desc, UnitAmount: amt, Quantity: 1, ItemCode: item }],
  });
  const list = [
    t("a", "Quarterly garage rooftop\n03 06 09 12\n179.48 per service", 0, "rxClean"), // Item, due Dec
    t("b", "Window cleaning\n01 04 07 10\n92.50/service"),                             // note line, due Jan
    t("c", "Quarterly drains\nMar Jun Sep Dec\n98.53/service", 0, "rxClean"),         // month names, due Dec
    t("d", "Quarterly gardening\n03,06,09,12\n140.42 per service", 46.8, "Gardening"), // billed monthly
  ];
  const rows = dueRows("SOR", list, DEC);
  assert.deepEqual(rows.map((r) => [r.id, r.due, r.state]), [
    ["a", "Mar Jun Sep Dec", "this"], ["b", "Jan Apr Jul Oct", "next"], ["c", "Mar Jun Sep Dec", "this"], ["d", "Mar Jun Sep Dec", "this"],
  ]);
  // Monthly report: same months; its extras-only and billed checks are unchanged
  const part = monthlyPart("SOR", list, [{ Contact: { ContactID: "cc" }, LineItems: [{ Description: "*Quarterly drains | 10/12", UnitAmount: 98.53, Quantity: 1 }] }], DEC);
  assert.deepEqual(part.notBilled.map((d) => d.id), ["a"]); // c billed, d has an amount (not an extra)
  assert.deepEqual(part.nextDue.map((d) => d.id), ["b"]);
});

test("single scheduled month with a non-monthly frequency; month-count warning (owner, 14 Dec 2026)", async () => {
  const { frequencyOf, monthlyPart } = await import("../lib/rep-check.ts");
  const DEC = { y: 2026, m: 12 };
  const due = (desc: string, amt = 0, item?: string) =>
    dueRows("SOR", [{ RepeatingInvoiceID: "x", Status: "AUTHORISED", Contact: { Name: "" }, LineItems: [{ Description: desc, UnitAmount: amt, ItemCode: item }] }], DEC)[0];
  const w = (f: string, m: string) => `${f} pressure wash\nGarage x 9\n${m}\n189.50/service`;
  // [frequency, month line, Due shown, state, warning]
  const cases: [string, string, string, string, string | undefined][] = [
    ["Yearly", "12", "Dec", "this", undefined], ["Yearly", "Dec", "Dec", "this", undefined], ["Yearly", "December", "Dec", "this", undefined],
    ["Annual", "(12)", "Dec", "this", undefined], ["Yearly", "06", "Jun", "", undefined], ["Yearly", "Jun", "Jun", "", undefined],
    ["6 Monthly", "06 12", "Jun Dec", "this", undefined], ["6 Monthly", "Jun Dec", "Jun Dec", "this", undefined],
    ["Half yearly", "Jun Dec", "Jun Dec", "this", undefined], ["Bi-annual", "06, 12", "Jun Dec", "this", undefined],
    ["Quarterly", "03 06 09 12", "Mar Jun Sep Dec", "this", undefined], ["Quarterly", "Mar Jun Sep Dec", "Mar Jun Sep Dec", "this", undefined],
    ["3 Monthly", "03 06 09 12", "Mar Jun Sep Dec", "this", undefined], ["3 Monthly", "Mar Jun Sep Dec", "Mar Jun Sep Dec", "this", undefined],
    ["2 Monthly", "02 04 06 08 10 12", "Feb Apr Jun Aug Oct Dec", "this", undefined], ["2 Monthly", "Feb Apr Jun Aug Oct Dec", "Feb Apr Jun Aug Oct Dec", "this", undefined],
    // mismatches: the months are still used and still due, with a warning
    ["6 Monthly", "12", "Dec", "this", "6 Monthly: 1 month written (expected 2)"],
    ["6 Monthly", "Dec", "Dec", "this", "6 Monthly: 1 month written (expected 2)"],
    ["Quarterly", "06 12", "Jun Dec", "this", "Quarterly: 2 months written (expected 4)"],
    ["Quarterly", "Dec", "Dec", "this", "Quarterly: 1 month written (expected 4)"],
    ["2 Monthly", "Mar Jun Sep Dec", "Mar Jun Sep Dec", "this", "2 Monthly: 4 months written (expected 6)"],
    ["Quarterly", "Due Jun Dec", "Jun Dec", "this", "Quarterly: 2 months written (expected 4)"],
  ];
  for (const [f, m, shown, state, warn] of cases) {
    const r = due(w(f, m), 0, "rxClean");
    assert.deepEqual([r?.due, r?.state, r?.warn], [shown, state, warn], `${f} | ${m}`);
  }
  // a note line with no Item works the same
  assert.deepEqual([due("Yearly window clean\n12\n92.50/service")?.due, due("Yearly window clean\n12\n92.50/service")?.state], ["Dec", "this"]);
  // Monthly work is unchanged: not on the Due list, months or not
  for (const m of ["12", "Dec", ""]) assert.equal(due(w("Monthly", m)), undefined, `Monthly | ${m}`);
  // other numbers and words next to a frequency are not a month
  for (const x of ["9", "12 units", "x 12", "Level 12", "2 x 12", "Unit 12", "12.00", "1126", "13", "00", "1", "May be required", "Mayfair", "03/12", "12/2026", "122026"])
    assert.deepEqual([dueInfo(`Yearly pressure wash\n${x}\n189.50/service`)?.text, due(`Yearly pressure wash\n${x}\n189.50/service`)], ["Yearly", undefined], x);
  // a single month without a non-monthly frequency is not read
  assert.equal(due("Pressure wash\n12\n189.50/service"), undefined);
  assert.equal(dueInfo("Bin wash every 2 weeks\nDec")?.months.length, 0);
  // real line (SOR)
  assert.equal(due("Yearly scrub cleaning and chemical treatment for the Level 4 balcony floor \n\n515/service\n\nJun")?.due, "Jun");
  assert.deepEqual(frequencyOf("6 Monthly Carpark wash"), { word: "6 Monthly", count: 2 });
  assert.equal(frequencyOf("Monthly garden maintenance"), null);

  // Monthly report: same months and warning; extras-only and billed checks unchanged
  const t = (id: string, desc: string, amt = 0) => ({
    RepeatingInvoiceID: id, Status: "AUTHORISED", Reference: "S1 [Month Year]", Contact: { Name: id, ContactID: "c" + id },
    Schedule: { NextScheduledDateString: "2027-01-30" }, LineItems: [{ Description: desc, UnitAmount: amt, Quantity: 1 }],
  });
  const part = monthlyPart("SOR", [
    t("a", "Yearly pressure wash\n12\n189.50/service"), t("b", "Quarterly drains\n06 12\n98.53/service"),
    t("c", "Yearly window clean\nJan\n92.50/service"), t("d", "Yearly gutter clean\nDec\n300/service", 25),
  ], [], DEC);
  assert.deepEqual(part.notBilled.map((d) => [d.id, d.warn]), [["a", undefined], ["b", "Quarterly: 2 months written (expected 4)"]]);
  assert.deepEqual(part.nextDue.map((d) => d.id), ["c"]);
});

test("Due list: only lines with a scheduled month, never on HOLD (owner, 15 Dec 2026)", async () => {
  const { monthlyPart } = await import("../lib/rep-check.ts");
  const DEC = { y: 2026, m: 12 };
  const t = (id: string, desc: string, amt = 0) => ({
    RepeatingInvoiceID: id, Status: "AUTHORISED", Reference: "S1 [Month Year]", Contact: { Name: id, ContactID: "c" + id },
    Schedule: { NextScheduledDateString: "2027-01-30" }, LineItems: [{ Description: desc, UnitAmount: amt, Quantity: 1 }],
  });
  const list = [
    t("a", "2 monthly"),                                    // no month → out
    t("b", "2 monthly\nJan Mar May Jul Sep Nov"),          // in (next month)
    t("c", "Yearly\nDue Dec"),                              // in (this month)
    t("d", "Quarterly drains\n03 06 09 12\n99/service"),    // in (this month)
    t("e", "6 Monthly\nSCHEDULE ON HOLD"),                  // out
    t("f", "Yearly\nDue Dec\nON HOLD"),                    // out, months or not
    t("g", "Quarterly\n4 visits per annum\n163.20/service"), // no month → out
    t("h", "6 Monthly windows\nNext due Jan 2027"),         // in (next month)
    t("i", "Quarterly\nMar Jun Sep Dec\nhold until further notice"), // out
    t("j", "Yearly key holder check\nDec"),                  // "holder" is not HOLD → in
  ];
  assert.deepEqual(dueRows("SOR", list, DEC).map((r) => [r.id, r.state]), [["b", "next"], ["c", "this"], ["d", "this"], ["h", "next"], ["j", "this"]]);
  // the Monthly report uses the same lines; its billed check is unchanged
  const part = monthlyPart("SOR", list, [{ Contact: { ContactID: "cd" }, LineItems: [{ Description: "*Quarterly drains | 10/12", UnitAmount: 99, Quantity: 1 }] }], DEC);
  assert.deepEqual(part.notBilled.map((d) => d.id), ["c", "j"]); // d billed
  assert.deepEqual(part.nextDue.map((d) => d.id), ["b", "h"]);
});

test("month-count warning: visits per annum, mixed frequencies, frequency vs visits conflict (owner, 15 Dec 2026)", async () => {
  const { monthlyPart } = await import("../lib/rep-check.ts");
  const DEC = { y: 2026, m: 12 };
  const MIX = "5 visits per annum\nApr to Sep – 3 Monthly\nOct to Mar – 2 Monthly\n(02, 04, 07, 10, 12)";
  // [description, Due shown, warning]
  const cases: [string, string, string | undefined][] = [
    [MIX, "Feb Apr Jul Oct Dec", undefined],                                                        // the owner's example
    ["Apr to Sep – 3 Monthly\nOct to Mar – 2 Monthly\n(02, 04, 07, 10, 12)", "Feb Apr Jul Oct Dec", undefined], // mixed, no count
    [MIX.replace("5 visits", "4 visits"), "Feb Apr Jul Oct Dec", "4 visits per annum: 5 months written (expected 4)"],
    ["Quarterly\n4 visits per annum\n03 06 09 12", "Mar Jun Sep Dec", undefined],
    ["Quarterly\n4 visits per annum\n06 12", "Jun Dec", "4 visits per annum: 2 months written (expected 4)"],
    ["6 Monthly windows\n2 visits per annum\nJun Dec", "Jun Dec", undefined],
    ["2 visits per annum\nJun Dec", "Jun Dec", undefined],
    // a single frequency that disagrees with the visit count is flagged separately
    ["Quarterly\n6 visits per annum\n02 04 06 08 10 12", "Feb Apr Jun Aug Oct Dec", "Quarterly but 6 visits per annum — check the frequency (Quarterly = 4 a year)"],
    ["Yearly\n2 visits per annum\nJun Dec", "Jun Dec", "Yearly but 2 visits per annum — check the frequency (Yearly = 1 a year)"],
    ["Quarterly\n6 visits per annum\n03 06 09 12", "Mar Jun Sep Dec",
      "6 visits per annum: 4 months written (expected 6); Quarterly but 6 visits per annum — check the frequency (Quarterly = 4 a year)"],
    // single frequency, no visit count: as before
    ["Quarterly\n06 12", "Jun Dec", "Quarterly: 2 months written (expected 4)"],
    ["Quarterly\n03 06 09 12", "Mar Jun Sep Dec", undefined],
    ["6 Monthly\nDec", "Dec", "6 Monthly: 1 month written (expected 2)"],
    ["2 Monthly\nMar Jun Sep Dec", "Mar Jun Sep Dec", "2 Monthly: 4 months written (expected 6)"],
    ["Yearly\n12", "Dec", undefined],
    ["Quarterly gardening and 6 monthly windows\n03 06 09 12", "Mar Jun Sep Dec", undefined],   // mixed, no count
  ];
  for (const [desc, shown, warn] of cases) {
    const r = dueRows("SOR", [{ RepeatingInvoiceID: "x", Status: "AUTHORISED", Contact: { Name: "" }, LineItems: [{ Description: desc, UnitAmount: 0 }] }], DEC)[0];
    assert.deepEqual([r?.due, r?.state, r?.warn], [shown, "this", warn], desc);
  }
  // the Due list / HOLD rules are unchanged
  for (const desc of ["2 monthly", "Yearly\nDue Dec\nON HOLD", MIX + "\nON HOLD"])
    assert.equal(dueRows("SOR", [{ RepeatingInvoiceID: "x", Status: "AUTHORISED", Contact: { Name: "" }, LineItems: [{ Description: desc, UnitAmount: 0 }] }], DEC).length, 0, desc);
  // the Monthly report shows the same warning; its billed check is unchanged
  const tpl = (id: string, desc: string) => ({ RepeatingInvoiceID: id, Status: "AUTHORISED", Reference: "S1 [Month Year]", Contact: { Name: id, ContactID: "c" + id },
    Schedule: { NextScheduledDateString: "2027-01-30" }, LineItems: [{ Description: desc, UnitAmount: 0, Quantity: 1 }] });
  const part = monthlyPart("SOR", [tpl("a", "Garden pruning\n" + MIX + "\n120/service"), tpl("b", "Quarterly windows\n6 visits per annum\n02 04 06 08 10 12\n90/service")],
    [{ Contact: { ContactID: "ca" }, LineItems: [{ Description: "*Garden pruning | 09/12", UnitAmount: 120, Quantity: 1 }] }], DEC);
  assert.deepEqual(part.notBilled.map((d) => [d.id, d.warn]), [["b", "Quarterly but 6 visits per annum — check the frequency (Quarterly = 4 a year)"]]);
});

test("schedules are read whatever the line break: \\n, \\r\\n, \\r, \\u2028, \\u2029 (owner, 15 Dec 2026)", async () => {
  const { monthlyPart, oneBreak } = await import("../lib/rep-check.ts");
  const DEC = { y: 2026, m: 12 };
  const BREAKS = ["\n", "\r\n", "\r", "\u2028", "\u2029"];
  const tpl = (desc: string, item?: string, amt = 0) => [{ RepeatingInvoiceID: "x", Status: "AUTHORISED", Reference: "S44 [Month Year]",
    Contact: { Name: "SP 61404", ContactID: "c" }, Schedule: { NextScheduledDateString: "2027-01-30" },
    LineItems: [{ Description: desc, UnitAmount: amt, Quantity: 1, ItemCode: item }] }];
  // [description, Item, amount, Due shown, state, warning] — written with \n, tested with every break
  const cases: [string, string | undefined, number, string | null, string, string | undefined][] = [
    ["Quarterly High-pressure Cleaning of all Bins\n4 visits per annum\n03 06 09 12\n200/service", "rxClean", 200, "Mar Jun Sep Dec", "this", undefined], // SP 61404
    ["Quarterly Commercial Glass Cleaning (Internal & External)\n4 visits per annum\n03 06 09 12\n270/service", "rxClean", 270, "Mar Jun Sep Dec", "this", undefined],
    ["Quarterly window clean\n4 visits per annum\n03 06 09 12\n90/service", undefined, 0, "Mar Jun Sep Dec", "this", undefined], // note line
    ["Yearly carpet steam clean\n12\n300/service", undefined, 0, "Dec", "this", undefined],
    ["Quarterly drains\nMar Jun Sep Dec\n98/service", "rxClean", 0, "Mar Jun Sep Dec", "this", undefined],
    ["5 visits per annum\nApr to Sep – 3 Monthly\nOct to Mar – 2 Monthly\n(02, 04, 07, 10, 12)", undefined, 0, "Feb Apr Jul Oct Dec", "this", undefined],
    ["6 Monthly wash\nDec", undefined, 0, "Dec", "this", "6 Monthly: 1 month written (expected 2)"],
    ["Quarterly\n03 06 09 12\nON HOLD", undefined, 0, null, "", undefined],   // HOLD: not listed
    ["2 monthly\n90/service", undefined, 0, null, "", undefined],              // no month: not listed
  ];
  for (const br of BREAKS) {
    for (const [desc, item, amt, shown, state, warn] of cases) {
      const r = dueRows("SOR", tpl(desc.replace(/\n/g, br), item, amt), DEC)[0];
      const label = `${JSON.stringify(br)} ${desc.split("\n")[0]}`;
      if (shown === null) assert.equal(r, undefined, label);
      else assert.deepEqual([r?.due, r?.state, r?.warn, r?.item], [shown, state, warn, desc.split("\n")[0]], label);
    }
    // Monthly report: the same lines; billing check unchanged
    const part = monthlyPart("SOR", tpl("Quarterly window clean\n4 visits per annum\n03 06 09 12\n90/service".replace(/\n/g, br)), [], DEC);
    assert.equal(part.notBilled.length, 1, JSON.stringify(br));
    const billed = monthlyPart("SOR", tpl("Quarterly window clean\n4 visits per annum\n03 06 09 12\n90/service".replace(/\n/g, br)),
      [{ Contact: { ContactID: "c" }, LineItems: [{ Description: "*Quarterly window clean | 10/12", UnitAmount: 90, Quantity: 1 }] }], DEC);
    assert.equal(billed.notBilled.length, 0, JSON.stringify(br));
  }
  assert.equal(oneBreak("a\r\nb\rc\u2028d\u2029e\nf"), "a\nb\nc\nd\ne\nf");
});

test("Due list / Monthly report show the schedule as written in Xero; recognition unchanged (owner, 15 Dec 2026)", async () => {
  const { monthlyPart } = await import("../lib/rep-check.ts");
  const DEC = { y: 2026, m: 12 };
  const tpl = (id: string, desc: string, amt = 0) => ({ RepeatingInvoiceID: id, Status: "AUTHORISED", Reference: "S44 [Month Year]",
    Contact: { Name: id, ContactID: "c" + id }, Schedule: { NextScheduledDateString: "2027-01-30" },
    LineItems: [{ Description: desc, UnitAmount: amt, Quantity: 1 }] });
  // [description, shown (dueText), due (months read, unchanged), state]
  const cases: [string, string, string, string][] = [
    ["Quarterly High-pressure\nCleaning of all Bins\n4 visits per annum\n03 06 09 12\n200/service", "03 06 09 12", "Mar Jun Sep Dec", "this"], // SP 61404
    ["Quarterly\n03,06,09,12", "03,06,09,12", "Mar Jun Sep Dec", "this"],
    ["Quarterly\n02, 05, 08, 11", "02, 05, 08, 11", "Feb May Aug Nov", ""],
    ["Quarterly\nMar Jun Sep Dec", "Mar Jun Sep Dec", "Mar Jun Sep Dec", "this"],
    ["Quarterly\nJan/Apr/Jul/Oct", "Jan/Apr/Jul/Oct", "Jan Apr Jul Oct", "next"],
    ["Yearly\nDue Dec", "Due Dec", "Dec", "this"],
    ["Quarterly bins wash\nDue Jan, Jul\n120/service", "Due Jan, Jul", "Jan Jul", "next"],
    ["Quarterly\n(02/05/08/11)", "(02/05/08/11)", "Feb May Aug Nov", ""],
    ["6 Monthly\n(06, 12)", "(06, 12)", "Jun Dec", "this"],
    ["Yearly\n12", "12", "Dec", "this"],
    ["Yearly\nDecember", "December", "Dec", "this"],
    ["Annual\nNext Due : 02/2027", "Next Due : 02/2027", "Next due Feb 2027", ""],
    ["6 Monthly\nNext due  Jan 2027", "Next due  Jan 2027", "Next due Jan 2027", "next"],   // spaces kept
    ["Quarterly\nDue 3 6 9 12", "Due 3 6 9 12", "Mar Jun Sep Dec", "this"],
  ];
  for (const [desc, shown, due, state] of cases) {
    const r = dueRows("SOR", [tpl("x", desc)], DEC)[0];
    assert.deepEqual([r?.dueText, r?.due, r?.state], [shown, due, state], desc);
  }
  // a match over two lines is shown on one line (the "Due Dec" + "Marble…" reading itself is unchanged — separate issue)
  const two = dueRows("SOR", [tpl("x", "Yearly\nDue Dec\nMarble floor polish")], DEC)[0];
  assert.deepEqual([two.dueText, two.due], ["Due Dec Marble", "Mar Dec"]);
  // HOLD, no month and the warnings are unchanged
  assert.equal(dueRows("SOR", [tpl("x", "Quarterly\n03 06 09 12\nON HOLD"), tpl("y", "2 monthly")], DEC).length, 0);
  assert.equal(dueRows("SOR", [tpl("x", "Quarterly\n06 12")], DEC)[0].warn, "Quarterly: 2 months written (expected 4)");
  // the Monthly report carries the same text; its billed check is unchanged
  const part = monthlyPart("SOR", [tpl("a", "Quarterly drains\n03 06 09 12\n98/service"), tpl("b", "Quarterly windows\nDue Jan, Jul\n90/service")],
    [{ Contact: { ContactID: "ca" }, LineItems: [{ Description: "*Quarterly drains | 10/12", UnitAmount: 98, Quantity: 1 }] }], DEC);
  assert.deepEqual(part.notBilled.map((d) => d.id), []);
  assert.deepEqual(part.nextDue.map((d) => [d.id, d.dueText, d.due]), [["b", "Due Jan, Jul", "Jan Jul"]]);
  const unbilled = monthlyPart("SOR", [tpl("a", "Quarterly drains\n03 06 09 12\n98/service")], [], DEC);
  assert.deepEqual(unbilled.notBilled.map((d) => [d.id, d.dueText, d.due]), [["a", "03 06 09 12", "Mar Jun Sep Dec"]]);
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
