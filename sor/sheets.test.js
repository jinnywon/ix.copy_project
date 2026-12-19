import assert from "node:assert/strict";
import test from "node:test";
import { availableYears, summarise, typeLabels, winRate } from "./metrics.js";
import { calculate, visitPrice } from "./pricing.js";

const quote = {
  team: "S2", manager: "Example", kind: "Regular", number: "A-101",
  received_date: "2025-12-31", sent_date: "2026-03-31", approved_date: "2026-04-01", approved: true
};
const data = {
  quotes: [quote, {...quote, manager: "", kind: "Reg One off", approved: false},
    {...quote, team: "S1", sent_date: "2026-06-30", kind: "Non-Reg One off"}],
  terminations: [{team: "S2", requested_date: "2026-06-30", ended_date: "2026-07-01"}],
  refunds: [{team: "S2", refund_date: "2026-10-01"}, {team: "S1", refund_date: ""}]
};

test("Use each event's own quarter, and require both approval and a date", () => {
  const report = summarise(data, ["S2"], 2026);
  assert.deepEqual(report.total, {received: 0, sent: 2, approved: 1, requested: 1, ended: 1, refunded: 1});
  assert.equal(report.previous.received, 2);
  assert.equal(report.quarters[0].sent, 2);
  assert.equal(report.quarters[1].approved, 1);
  assert.equal(report.quarters[1].requested, 1);
  assert.equal(report.quarters[2].ended, 1);
  assert.equal(report.quarters[3].refunded, 1);
  assert.equal(report.missing.refunded, 0);
  assert.equal(report.byManager.get("Unassigned").sent, 1);
  assert.equal(report.byType.get("Reg One off").sent, 1);
  assert.equal(winRate(report.quarters[1]), "—");
  assert.deepEqual(availableYears(data, 2028), [2028, 2027, 2026, 2025]);
});

test("Team Total uses each event date, even across years and with a quarter selected", () => {
  const rows = [
    quote,
    {...quote, kind: "Non-Reg One Off", sent_date: "2025-12-31", approved_date: "2026-01-01"},
    {...quote, kind: "Reg one off", sent_date: "2026-06-30", approved_date: "2026-07-01"},
    {...quote, kind: "REG ONE-OFF", sent_date: "2026-09-30", approved_date: "2026-10-01"},
    {...quote, kind: "Regular", sent_date: "2026-12-31", approved_date: "2027-01-01"},
    {...quote, approved: false}, {...quote, approved_date: ""},
    {...quote, team: "S1"},
  ];
  const report = summarise({...data, quotes: rows}, ["S2"], 2026, 2);
  const [q1, q2, q3, q4] = report.quarters;
  assert.deepEqual(report.quarters.map(q => q.quoteTotal), [3, 1, 1, 1]);
  assert.deepEqual(report.quarters.map(q => q.approved), [1, 1, 1, 1]);
  assert.equal(q1.byType.get("Non-Reg One off").approved, 1);
  assert.equal(q2.byType.get("Regular").approved, 1);
  assert.equal(winRate(q2.byType.get("Regular")), "—");
  assert.equal(q3.byType.get("Reg One off").approved, 1);
  assert.equal(q4.byType.get("Reg One off").approved, 1);
  assert.equal(report.annual.quoteTotal, 6);
  assert.equal(report.total.sent, 1);
  assert.deepEqual(report.byType, q2.byType);
  assert.equal(report.missing.approved, 1);
  assert.deepEqual(report.quarters.map(q => [q.requested, q.ended, q.refunded]),
    [[0,0,0], [1,0,0], [0,1,0], [0,0,1]]);
});

test("Annual win rates use annual counts. Other types remain visible outside the three-type total", () => {
  const rows = [
    {...quote, kind: " regular ", approved_date: "2026-03-31"},
    ...Array.from({length: 3}, () => ({...quote, sent_date: "2026-04-01", approved: false})),
    {...quote, kind: "Update"}, {...quote, kind: ""},
    {...quote, kind: "Reg One off", sent_date: "", approved: false, received_date: "2026-09-01"},
  ];
  const report = summarise({...data, quotes: rows}, ["S2"], 2026);
  const [q1, q2, q3] = report.quarters;
  assert.equal(winRate(q1.byType.get("Regular")), "100.00%");
  assert.equal(winRate(q2.byType.get("Regular")), "0.00%");
  assert.equal(winRate(report.annual.byType.get("Regular")), "25.00%");
  assert.equal(report.annual.sent, 6);
  assert.equal(report.annual.quoteTotal, 4);
  assert.equal(q1.byType.get("Update").sent, 1);
  assert.equal(q1.byType.get("Unspecified").sent, 1);
  assert.equal(q3.received, 1);
  assert.equal(q3.quoteTotal, 0);
});

test("Prior-year quarters follow send, approval and termination dates across year boundaries", () => {
  const input = {
    quotes: [
      {...quote, sent_date: "2025-12-31", approved_date: "2026-01-01"},
      {...quote, kind: "Non-Reg One Off", sent_date: "2025-03-31", approved_date: "2025-04-01"},
      {...quote, kind: "REG ONE-OFF", sent_date: "2025-01-01", approved: false},
      {...quote, kind: "Update", sent_date: "2025-01-01", approved_date: "2025-03-31"},
      {...quote, team: "S1", sent_date: "2025-01-01"},
    ],
    terminations: [{team: "S2", requested_date: "2025-06-30", ended_date: "2026-02-01"}],
    refunds: [{team: "S2", refund_date: "2025-07-01"}],
  };
  const report = summarise(input, ["S2"], 2026, 1);
  const prior = report.previousYear;
  assert.deepEqual(prior.quarters.map(q => q.quoteTotal), [2, 0, 0, 1]);
  assert.deepEqual(prior.quarters.map(q => q.requested), [0, 1, 0, 0]);
  assert.equal(prior.quarters[2].refunded, 1);
  assert.equal(prior.quarters[1].byType.get("Non-Reg One off").approved, 1);
  assert.equal(winRate(prior.quarters[1].byType.get("Non-Reg One off")), "—");
  assert.equal(prior.quarters[0].byType.get("Reg One off").approved, 0);
  assert.deepEqual(report.previous, {received: 0, sent: 3, approved: 1, requested: 0, ended: 0, refunded: 0});
  assert.equal(report.quarters[0].byType.get("Regular").approved, 1);
  assert.equal(report.quarters[0].ended, 1);
  assert.equal(report.quarters[0].requested, 0);
  assert.equal(report.annual.quoteTotal, 0);
  assert.equal(report.managerReports.get("Example").annual.sent, 0);
});

test("Missing sent dates explain high approval rates without changing either year's totals", () => {
  const sent = {...quote, sent_date: "2025-12-01", approved_date: "2025-12-02"};
  const input = {...data, quotes: [
    sent, {...sent, sent_date: ""}, {...sent, sent_date: "2025-09-30"},
    {...sent, sent_date: "", approved: false}, {...sent, sent_date: "", approved_date: ""},
    {...sent, sent_date: "", approved_date: "2026-01-01", kind: "Reg One off"},
  ]};
  const report = summarise(input, ["S2"], 2026);
  const q4 = report.previousYear.quarters[3].byType.get("Regular");
  assert.equal(q4.sent, 1);
  assert.equal(q4.approved, 3);
  assert.equal(q4.approvedWithoutSentDate, 1);
  assert.equal(winRate(q4), "300.00%");
  assert.equal(report.previousYear.annual.quoteTotal, 2);
  assert.equal(report.annual.byType.get("Regular").approvedWithoutSentDate, 0);
  assert.equal(report.annual.byType.get("Reg One off").approvedWithoutSentDate, 1);
  assert.equal(report.annual.quoteTotal, 0);
});

test("Each team's comparison matches its own Team Total in both years for every period", () => {
  for (const [index, team] of ["S1", "S2", "S3", "S4", "S5"].entries()) {
    const quotes = [2025, 2026].flatMap(year => ["01", "04", "07", "10"].flatMap(month =>
      typeLabels.flatMap((kind, j) => Array.from({length: index + j + 2}, (_, i) => ({
        ...quote, team, kind, sent_date: year + "-" + month + "-01",
        approved_date: year + "-" + month + "-02", approved: i === 0 && year === 2025,
      })))));
    const input = {...data, quotes};
    const current = summarise(input, [team], 2026);
    for (const quarter of [0, 1, 2, 3, 4]) {
      const prior = summarise(input, [team], 2025, quarter);
      const report = summarise(input, [team], 2026, quarter);
      assert.deepEqual(report.previousYear.quarters, prior.quarters);
      assert.deepEqual(report.previousYear.annual, prior.annual);
      assert.deepEqual(report.previous, prior.total);
      assert.deepEqual(report.quarters, current.quarters);
      assert.equal(prior.previousYear.annual.quoteTotal, 0);
      assert.equal(winRate(prior.previousYear.quarters[0].byType.get("Regular")), "—");
    }
  }
});

test("All five teams keep independent type totals and show zeroes in an empty year", () => {
  const teams = ["S1", "S2", "S3", "S4", "S5"];
  const quotes = teams.flatMap((team, i) => typeLabels.flatMap((kind, j) =>
    Array.from({length: i + j + 1}, () => ({...quote, kind, team}))));
  for (const [i, team] of teams.entries()) {
    const report = summarise({...data, quotes}, [team], 2026);
    const expected = [i + 1, i + 2, i + 3];
    assert.deepEqual(typeLabels.map(k => report.quarters[0].byType.get(k).sent), expected);
    assert.deepEqual(typeLabels.map(k => report.quarters[1].byType.get(k).approved), expected);
    assert.equal(report.annual.quoteTotal, expected.reduce((a, b) => a + b));
    const empty = summarise({...data, quotes}, [team], 2024);
    for (const row of [empty.annual, ...empty.quarters]) {
      assert.equal(row.quoteTotal, 0);
      assert.deepEqual(typeLabels.map(k => winRate(row.byType.get(k))), ["—", "—", "—"]);
    }
  }
});

test("Manager tables keep historical and joint assignments once, including register-only activity", () => {
  const input = {
    quotes: [quote, {...quote, manager: "  exAMPLE ", approved: false},
      {...quote, manager: "A & B", kind: "Update"},
      {...quote, manager: "Former", kind: "Non-Reg One off", sent_date: "2025-12-31"},
      {...quote, manager: "TBD", approved_date: "2027-01-01"},
      {...quote, manager: "Example", team: "S5"}],
    terminations: [...data.terminations, {team: "S2", manager: "A  & B", requested_date: "2026-12-31"}],
    refunds: [{team: "S2", manager: "Refund only", refund_date: "2026-10-01"}]
  };
  const report = summarise(input, ["S2"], 2026, 2, ["EXAMPLE", "A & B", "Idle"]);
  const managers = report.managerReports;
  assert.deepEqual([...managers.keys()], ["EXAMPLE", "A & B", "Former", "Unassigned", "Refund only"]);
  assert.equal(managers.get("EXAMPLE").quarters[0].quoteTotal, 2);
  assert.equal(winRate(managers.get("EXAMPLE").annual.byType.get("Regular")), "50.00%");
  assert.equal(managers.get("A & B").annual.sent, 1);
  assert.equal(managers.get("A & B").annual.quoteTotal, 0);
  assert.equal(managers.get("A & B").quarters[3].requested, 1);
  assert.equal(managers.get("Refund only").quarters[3].refunded, 1);
  assert.equal(report.byManager.get("Unassigned").requested, 1);
  assert.equal(report.byManager.get("Former").byType.get("Non-Reg One off").approved, 1);
  assert.equal(winRate(report.byManager.get("Former")), "—");
  assert.equal(summarise(input, ["S2"], 2024).managerReports.size, 0);
  assert.equal(summarise(input, ["S2", "S5"], 2026).managerReports.size, 0);
});

test("All manager rows reconcile to each team by quarter, annual total and type", () => {
  const teams = ["S1", "S2", "S3", "S4", "S5"];
  const quotes = teams.flatMap((team, i) => typeLabels.flatMap((kind, j) =>
    Array.from({length: i + j + 1}, (_, k) => ({...quote, team, kind, manager: ["", "Alice", "Bob"][k % 3],
      approved: k % 2 === 0, sent_date: k % 3 ? "2026-06-30" : "2026-10-01"}))));
  for (const team of teams) {
    const report = summarise({...data, quotes}, [team], 2026, 3);
    for (const index of [0, 1, 2, 3, 4]) {
      const period = r => index === 4 ? r.annual : r.quarters[index];
      const rows = [...report.managerReports.values()].map(period);
      for (const key of ["received", "sent", "approved", "quoteTotal", "requested", "ended", "refunded"]) {
        assert.equal(rows.reduce((sum, r) => sum + r[key], 0), period(report)[key]);
      }
      for (const kind of typeLabels) {
        for (const key of ["sent", "approved"]) {
          assert.equal(rows.reduce((sum, r) => sum + r.byType.get(kind)[key], 0), period(report).byType.get(kind)[key]);
        }
      }
    }
  }
});

test("Dashboard uses underlying counts and quarter filters, without averaging team percentages", () => {
  const teams = ["S1", "S2", "S3", "S4", "S5"];
  const report = summarise(data, teams, 2026, 2);
  assert.equal(report.total.sent, 1);
  assert.equal(report.total.approved, 2);
  assert.equal(report.annual.sent, 3);
  assert.equal(report.teamRows.get("S3").received, 0);
  assert.equal(report.missing.refunded, 1);
  assert.equal(winRate(report.annual), "66.67%");
  assert.equal(winRate(report.total), "200.00%");
  assert.equal(report.repeated.length, 1);
  assert.equal(report.repeated[0].team, "S2");
});

test("Number warnings respect team boundaries and skip missing identifiers", () => {
  const quotes = ["", "TBD", "-", "n/a", "N/A", "tbd"].map(number => ({...quote, number}));
  quotes.push(quote, {...quote, team: "S1"});
  const summary = () => summarise({...data, quotes}, ["S1", "S2"], 2026);
  assert.equal(summary().repeated.length, 0);
  quotes.push({...quote, number: " a – 101 ", sent_date: "2024-01-01", approved: false});
  assert.equal(summary().repeated.length, 1);
  assert.equal(summary().total.sent, 8);
});

test("Helper uses cents, rounds GST once on the subtotal and keeps one-off wording", () => {
  const result = calculate([
    {service: "Example A", frequency: "Fortnightly", price: "125.50"},
    {service: "Example B", frequency: "Custom", price: "80.05", visits: "5"}
  ]);
  assert.equal(result.yearly, 366325);
  assert.equal(result.monthly, 30527);
  assert.equal(result.tax, 36633);
  assert.equal(result.inc, 402958);
  assert.match(result.text, /5 visits per year/);
  const single = calculate([{service: "", frequency: "One-off", price: "10"}]);
  assert.equal(single.inc, 1100);
  assert.doesNotMatch(single.text, /per annum/);
});

test("An incomplete service cannot produce copyable totals", () => {
  for (const price of ["", "-1", "0.001", "1e5", "1,25"]) assert.equal(visitPrice(price), null);
  assert.equal(visitPrice(".05"), 5);
  for (const visits of ["", 0, -1, 1.5, 1000]) {
    const result = calculate([{frequency: "Weekly", price: "50", service: ""},
      {frequency: "Custom", price: "1", service: "", visits}]);
    assert.equal(result.inc, undefined);
    assert.equal(result.text, undefined);
  }
});
