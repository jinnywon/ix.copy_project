import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { createWorkbook } from "./excel.js";

const start = "2026-12-01", end = "2026-12-10";
const source = {
  quotes: [start,end,"2026-11-30",start].map((received_date,i) => ({
    received_date, team: i === 3 ? "S1" : "S2", id: i, number: "Q"+i, site: "=1+2"
  })),
  terminations: [{team:"S2",quote_id:2,requested_date:start,ended_date:"2027-01-02"},
    {team:"S2",requested_date:""}, {team:"S1",requested_date:end}],
  refunds: [{team:"S2",refund_date:end,amount_cents:12345},{team:"S2",refund_date:"2026-12-11"}]
};
test("Excel round trip: team, inclusive event dates and linked quote", async () => {
  const book = createWorkbook(ExcelJS, source, "S2", start, end);
  const copy = new ExcelJS.Workbook();
  await copy.xlsx.load(await book.xlsx.writeBuffer());
  assert.deepEqual(copy.worksheets.map(s=>s.name), ["Quote","Termination","Refund"]);
  assert.deepEqual(copy.worksheets.map(s=>s.rowCount-3), [2,1,1]);
  assert.equal(copy.worksheets[0].getCell("B4").value, "=1+2");
  assert.equal(copy.worksheets[0].getCell("M4").value.toISOString().slice(0,10),start);
  assert.equal(copy.worksheets[1].getCell("C4").value,"Q2");
  assert.equal(copy.worksheets[2].getCell("D4").value,123.45);
});
test("ALL, empty sheets, one-sided and reversed dates", () => {
  const counts = (team,from="",to="") => createWorkbook(ExcelJS,source,team,from,to).worksheets.map(s=>s.rowCount-3);
  assert.deepEqual(counts("ALL"),[4,3,2]);
  assert.deepEqual(counts("S2",end),[1,0,2]);
  assert.deepEqual(counts("S2","",start),[2,1,0]);
  assert.deepEqual(counts("S5"),[0,0,0]);
  assert.throws(()=>counts("S2",end,start),RangeError);
});
