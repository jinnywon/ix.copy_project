// SUV schedule → draft invoice lines (owner, 16 Nov 2026). Synthetic rows shaped like the SUV sheet (no customer file).
import { parseSuvRows, suvHeaderLine, suvReference, suvRequester } from "../shared/suvSchedule";

let passed = 0;
function ok(condition: boolean, message: string) {
  if (!condition) { console.error(`FAIL: ${message}`); process.exit(1); }
  passed++;
}

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);
const job = (b: Date | number | null, h: number | null, amt: number | null, e: string, room: number, due: unknown = null) =>
  [null, b, h, amt, e, room, null, "Quarterly", null, null, null, null, null, due, "notes"];
const rows: unknown[][] = [
  ["header note"],
  ["받은날", "청소완료", "Actual Hour", "$", "Xero", "Room Number"],
  job(d(2026, 9, 25), 2.5, 137.5, "3301/   2.5hr  /25-Sep", 3301),
  [null, null, 2.5, 137.5, "INV-181490"], // invoiced group
  job(d(2026, 10, 1), 1, 55, "7201/   1hr  /01-Oct", 7201),
  [null, null, 1, 55], // subtotal of an older group (not this invoice)
  job(d(2026, 10, 16), 4.5, 247.5, "3201/   4.5hr  /16-Oct", 3201),
  job(d(2026, 10, 14), 1.75, 96.25, "2811/   1.75hr  /14-Oct", 2811),
  job(d(2026, 10, 16), 2.5, 162.5, "1506/   2.5hr  /16-Oct", 1506), // $65 = urgent rate
  job(46315, 1.75, 96.25, "8210/   1.75hr  /20-Oct", 8210), // date as an Excel serial number
  job(d(2026, 10, 14), null, 0, "8207/   hr  /00-Jan", 8207), // no hours yet
  job(d(2026, 10, 15), 1, 65, "5303/   1hr  /15-Oct [Urgent]", 5303),
  [null, null, 11.5, 667.5, 734.25], // this group's total
];

const p = parseSuvRows(rows as any, 2026);
ok(p.lines.length === 5, `5 lines (got ${p.lines.length})`);
ok(p.firstRow === 7 && p.lastRow === 12, `rows 7–12 (got ${p.firstRow}–${p.lastRow})`);
ok(p.subtotal === 667.5 && p.checkTotal === 667.5 && p.checkRow === 13, "subtotal matches the sheet total row");
ok(p.hours === 11.5, "hours");
ok(p.skipped.length === 1 && p.skipped[0].row === 11, "the no-hours row is left out and listed");
ok(p.lines.map((l) => l.description.split("/")[0].replace(/.*\n/, "")).join(",") === "2811,3201,8210,5303,1506",
  `order by date, urgent last (got ${p.lines.map((l) => l.room).join(",")})`);
ok(p.lines[0].description === "2811/ 1.75hr /14-Oct", `description spacing (got ${JSON.stringify(p.lines[0].description)})`);
ok(p.lines[3].description === "[Urgent clean]\n5303/ 1hr /15-Oct" && p.lines[3].rate === 65, "[Urgent] tag → urgent line");
ok(p.lines[4].urgent && p.lines[4].rate === 65, "$65 per hour → urgent");
ok(p.lines[1].rate === 55 && p.lines[1].hours === 4.5, "rate = amount / hours");
ok(p.from === "14/10/2026" && p.to === "20/10/2026" && p.workMonth === "Oct 2026", `range ${p.from}~${p.to} ${p.workMonth}`);
ok(suvHeaderLine("William Thomas-Sam", p) === "Requested by William Thomas-Sam\n(14/10/2026~20/10/2026)", "header line");
ok(suvHeaderLine("", p) === "(14/10/2026~20/10/2026)", "header without a name");
ok(suvReference("www [Sep 2026]", "Oct 2026") === "www [Oct 2026]", "reference keeps the prefix");
ok(suvReference(undefined, "Oct 2026") === "www [Oct 2026]", "reference default");
ok(suvRequester("Requested by William Thomas-Sam\n(1/9/2026~5/9/2026)") === "William Thomas-Sam", "requester from last invoice");

// No closing total yet: everything after the last total / INV row.
const open = parseSuvRows(rows.slice(0, 12) as any, 2026);
ok(open.lines.length === 5 && open.checkTotal === null, "group without its total row yet");

console.log(`test_suv_schedule: ${passed} passed`);

// Groups (owner, 16 Nov 2026): one per subtotal row; this month's only; staff tick which go on the draft.
import { parseSuvGroups, suvGroupsInMonth, combineSuvGroups } from "../shared/suvSchedule";
const more = [
  ...rows,
  job(d(2026, 11, 6), 2, 110, "1418/   2hr  /06-Nov", 1418),
  job(d(2026, 11, 6), 3.25, 211.25, "2509/   3.25hr  /06-Nov", 2509),
  [null, null, 5.25, 321.25, 353.38],
  job(d(2026, 11, 13), 1, 55, "7105.2/   1hr  /13-Nov", 7105),
  job(d(2026, 11, 13), 0.75, 41.25, "9209.1/   0.75hr  /13-Nov", 9209),
  [null, null, 1.75, 96.25, 105.88],
];
const groups = parseSuvGroups(more as any, 2026);
ok(groups.length === 5, `5 groups (got ${groups.length})`);
ok(groups[0].invoiced === "INV-181490", "the INV row marks the first group as invoiced");
ok(groups[1].invoiced === null && groups[1].subtotal === 55, "old one-line group");
const nov = suvGroupsInMonth(groups, "2026-11");
ok(nov.length === 2 && nov[0].subtotal === 321.25 && nov[1].subtotal === 96.25, "November: two groups");
ok(nov.every((g) => g.checkTotal === g.subtotal), "each matches its subtotal row");
ok(suvGroupsInMonth(groups, "2026-10").length === 2, "October: the 01-Oct group and the 14–20 Oct group");
const both = combineSuvGroups(nov);
ok(both.lines.length === 4 && both.subtotal === 417.5 && both.checkTotal === 417.5, "both groups on one draft");
ok(both.from === "06/11/2026" && both.to === "13/11/2026" && both.workMonth === "Nov 2026", `range ${both.from}~${both.to}`);
const one = combineSuvGroups([nov[1]]);
ok(one.lines.length === 2 && one.from === "13/11/2026" && one.checkRow === nov[1].checkRow, "second group alone");
console.log(`test_suv_schedule (groups): ${passed} passed`);
