import { test } from "node:test";
import assert from "node:assert/strict";
import { oneOffInvoice, parseJobDate, parseOneOff } from "../lib/one-off.ts";

const TODAY = "2026-09-29";

test("parseOneOff: the owner's line (29 Sep 2026)", () => {
  const [job] = parseOneOff("9월 21일\t월요일\tIB 소개\t2/16 Warners Ave North Bondi\t$430.00\t캐시", TODAY);
  assert.deepEqual(job.problems, []);
  assert.equal(job.date, "2026-09-21");
  assert.equal(job.source, "IB");
  assert.equal(job.address, "2/16 Warners Ave North Bondi");
  assert.equal(job.amount, 430);
  assert.equal(job.payment, "캐시");
  assert.equal(job.description, "2/16 Warners Ave North Bondi"); // who referred it is not in the invoice (19 Oct 2026)
});

test("parseOneOff: price and details on the lines below the job (owner, 19 Oct 2026)", () => {
  const text =
    '10월 2일\t금요일\t"홈청소 지원\nJenny"\t806/30 Barr St Camperdown\n' +
    "250\n" +
    "Dean, mode management\n" +
    "end of lease cleaning\n" +
    "9월 26일\t토요일\tFrancesca 소개\t4/134-138 Redfern St Redfern\t$570.00\t캐시\n";
  const jobs = parseOneOff(text, "2026-10-19");
  assert.equal(jobs.length, 2);
  assert.deepEqual(jobs.map((j) => j.problems), [[], []]);
  assert.equal(jobs[0].date, "2026-10-02");
  assert.equal(jobs[0].address, "806/30 Barr St Camperdown");
  assert.equal(jobs[0].amount, 250);
  assert.equal(jobs[0].description, "806/30 Barr St Camperdown\nDean, mode management\nend of lease cleaning");
  assert.equal(oneOffInvoice("c", jobs[0], "foc").Reference, "806/30 Barr St Camperdown - 250");
  assert.equal(jobs[1].amount, 570);
  assert.equal(jobs[1].description, "4/134-138 Redfern St Redfern");
  // a price line under a row that already has one wins
  assert.equal(parseOneOff("9월 21일\t1 A St\t$180.00\n$250", "2026-10-19")[0].amount, 250);
});

test("parseOneOff: several lines, thousands, no source, spaces instead of tabs", () => {
  const jobs = parseOneOff(
    "9월 22일\t화요일\tIB 소개\t1 A St Bondi\t$1,250.50\t카드\n\n21/09\t\t3 C Rd Coogee\t$99\n9월 23일  수요일  5 D Ave Manly  $120.00  캐시",
    TODAY,
  );
  assert.equal(jobs.length, 3);
  assert.deepEqual(jobs.map((j) => j.problems), [[], [], []]);
  assert.equal(jobs[0].amount, 1250.5);
  assert.equal(jobs[1].description, "3 C Rd Coogee"); // no source line
  assert.equal(jobs[1].date, "2026-09-21");
  assert.equal(jobs[2].address, "5 D Ave Manly");
});

test("parseOneOff: problems are reported", () => {
  const [noDate, noAmount, future] = parseOneOff("월요일\t1 A St\t$10\n9월 21일\t1 A St\n12월 1일\t1 A St\t$10", TODAY);
  assert.match(noDate.problems[0], /No date/);
  assert.match(noAmount.problems.join(), /No amount/);
  assert.match(future.problems.join(), /future/);
});

test("parseJobDate", () => {
  assert.equal(parseJobDate("9월 21일", TODAY), "2026-09-21");
  assert.equal(parseJobDate("21/09/2026", TODAY), "2026-09-21");
  assert.equal(parseJobDate("2026-09-21", TODAY), "2026-09-21");
  assert.equal(parseJobDate("2월 30일", TODAY), null);
});

test("oneOffInvoice regular (- One off jobs): same as FOC — approved, 100% disc, due +7, reference 'address - price'", () => {
  const [job] = parseOneOff("9월 21일\t월요일\tIB 소개\t2/16 Warners Ave North Bondi\t$430.00\t캐시", TODAY);
  assert.deepEqual(oneOffInvoice("c-1", job, "regular"), {
    Type: "ACCREC",
    Contact: { ContactID: "c-1" },
    Date: "2026-09-21",
    DueDate: "2026-09-28",
    LineAmountTypes: "Exclusive",
    Status: "AUTHORISED",
    Reference: "2/16 Warners Ave North Bondi - 430",
    LineItems: [{ Description: "2/16 Warners Ave North Bondi", Quantity: 1, UnitAmount: 430, ItemCode: "Cleaning", AccountCode: "200", TaxType: "OUTPUT", DiscountRate: 100 }],
  });
});

test("parseOneOff: three jobs pasted from Excel, one with a line break inside a quoted cell (owner, 29 Sep 2026)", () => {
  const text =
    "9월 26일\t토요일\tFrancesca 소개\t4/134-138 Redfern St Redfern\t$570.00\t캐시\n" +
    "9월 27일\t일요일\tBruce 소개\t104/279 Avoca St Randwick\t$385.00\t캐시\n" +
    '9월 22일\t화요일\t"홈청소 지원\nJenny"\t16 Florence St Strathfield\t$270.00\t인보이스\n';
  const jobs = parseOneOff(text, TODAY);
  assert.equal(jobs.length, 3);
  assert.deepEqual(jobs.map((j) => j.problems), [[], [], []]);
  assert.deepEqual(jobs.map((j) => [j.date, j.amount]), [["2026-09-26", 570], ["2026-09-27", 385], ["2026-09-22", 270]]);
  assert.equal(jobs[0].description, "4/134-138 Redfern St Redfern");
  assert.equal(jobs[2].description, "16 Florence St Strathfield");
  assert.equal(jobs[2].source, "홈청소 지원\nJenny"); // preview only
  assert.equal(jobs[2].payment, "인보이스");
  assert.equal(jobs[2].line, 3);
  assert.equal(oneOffInvoice("c", jobs[2], "foc").Reference, "16 Florence St Strathfield - 270");
});

test("parseOneOff: extra cells after the payment are ignored (INV-13030/13031, 29 Sep 2026)", () => {
  const jobs = parseOneOff(
    "9월 26일\t토요일\tFrancesca 소개\t4/134-138 Redfern St Redfern\t$570.00\t캐시\t\t$57.00\t스팀 포함\n" +
    "9월 27일\t일요일\tBruce 소개\t104/279 Avoca St Randwick\t$385.00\t캐시\t\t$38.50\t무빙 아웃",
    TODAY,
  );
  assert.deepEqual(jobs.map((j) => [j.amount, j.address, j.description]), [
    [570, "4/134-138 Redfern St Redfern", "4/134-138 Redfern St Redfern"],
    [385, "104/279 Avoca St Randwick", "104/279 Avoca St Randwick"],
  ]);
  assert.equal(oneOffInvoice("c", jobs[1], "foc").Reference, "104/279 Avoca St Randwick - 385");
});

test("oneOffInvoice FOC (- One off jobs (FOC)): approved, 100% discount, reference 'address - price'", () => {
  const [job] = parseOneOff("9월 22일\t화요일\tIB 소개\t1 A St Bondi\t$1,250.50\t캐시", TODAY);
  const inv = oneOffInvoice("c", job, "foc");
  assert.equal(inv.Status, "AUTHORISED");
  assert.equal(inv.Reference, "1 A St Bondi - 1250.50");
  assert.equal(inv.LineItems[0].DiscountRate, 100);
  assert.equal(inv.LineItems[0].UnitAmount, 1250.5);
});

