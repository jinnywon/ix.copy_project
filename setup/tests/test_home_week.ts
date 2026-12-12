// Home week photo → weekly Excel rules (owner, 18 Nov 2026). Synthetic customers, no real file.
import { buildHomeWeek, homeFileName, invoiceNumberOf, mergeCustomers, pickCustomer, suburbOf, sundayOf, weekCodeOf, type HomeCustomer, type HomeEntry } from "../shared/homeWeek";
import { homeWorkbook } from "../server/home";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";

let passed = 0;
function ok(condition: boolean, message: string) {
  if (!condition) { console.error(`FAIL: ${message}`); process.exit(1); }
  passed++;
}

ok(sundayOf("2026-11-09") === "2026-11-15" && sundayOf("2026-11-13") === "2026-11-15" && sundayOf("2026-11-15") === "2026-11-15", "Mon–Sun week ends on Sunday");
ok(weekCodeOf("2026-11-15") === "W2" && weekCodeOf("2026-11-08") === "W1" && weekCodeOf("2026-11-22") === "W1", "15/11/2026 is W2, weeks alternate");
ok(invoiceNumberOf("2026-11-15") === 414 && invoiceNumberOf("2026-11-22") === 415 && invoiceNumberOf("2026-11-08") === 413, "one invoice number per week");
ok(homeFileName({ sunday: "2026-11-15", number: 414, weekCode: "W2" }) === "15112026 Invoice 414 (W2).xlsm", "file name");
ok(suburbOf("26/1-3 Boundary Rd Carlingford") === "carlingford" && suburbOf("2/52 Honiton Ave Carlingford ($100 Cash Paid)") === "carlingford", "suburb");

const cs: HomeCustomer[] = [
  { name: "Mark", address: "1 Test Ln Lane Cove North", week: "W2", price: 150, rate: 0.2, last: "15112026" },
  { name: "Brigitte", address: "26/1-3 Boundary Rd Carlingford", week: "W1", price: 130, rate: 0.2, last: "15112026" },
  { name: "Tiffany", address: "2/52 Honiton Ave Carlingford", week: "W1", price: 165, rate: 0.2, last: "08112026" },
  { name: "Tania", address: "1 Rushall St Pymble", week: "W", price: 220, rate: 0.2, last: "15112026" },
  { name: "Fran", address: "14 Denison Rd Lewisham", week: "W2", price: 140, rate: 0.2, last: "15112026" },
];
ok(pickCustomer({ customer: 4, customer_name: "Tania — 1 Rushall St Pymble" }, cs)?.name === "Tania", "a wrong list number loses to the name/address");
ok(pickCustomer({ customer: 1, customer_name: "Brigitte — 26/1-3 Boundary Rd Carlingford" }, cs)?.name === "Brigitte", "number and name agree");
ok(pickCustomer({ customer: null, customer_name: "" }, cs) === null, "no customer");

const e = (o: Partial<HomeEntry>): HomeEntry => ({
  date: "2026-11-09", written_name: "", customer: null, matched_by: "name", cash: null, invoice: null, extra: null,
  extra_invoice: false, no_commission: false, commission_percent: null, note: "", ...o,
});
const w = buildHomeWeek([
  e({ written_name: "마크", customer: 0, cash: 150, note: "Acc" }),
  e({ written_name: "타냐", customer: 3, cash: 150, invoice: 70 }),
  e({ date: "2026-11-13", written_name: "칼링포드", customer: 1, matched_by: "suburb", cash: 130 }),
  e({ date: "2026-11-13", written_name: "프란", customer: 4, invoice: 140, extra: 10, extra_invoice: true }),
  e({ date: "2026-11-13", written_name: "헌터스", cash: 40, no_commission: true }),
], cs, 350);
ok(w.sunday === "2026-11-15" && w.weekCode === "W2" && w.number === 414, "week from the dates");
ok(w.days.length === 2 && w.days[0].rows.length === 2 && w.days[1].rows.length === 3, "rows per day");
const tania = w.days[0].rows[1];
ok(tania.price === 220 && tania.invoice === 70, "cash + invoice = price, invoice part kept");
ok(w.extras.length === 1 && w.extras[0].price === 10 && w.extras[0].invoice === 10 && w.extras[0].name === "Fran", "extra row");
ok(w.days[1].rows[0].check.includes("Tiffany"), "a suburb match lists the other customer there");
ok(w.days[1].rows[2].check === "customer not found" && w.days[1].rows[2].rate === 0, "unknown line kept with its check, no commission");
ok(w.cash === 470 && w.invoice === 220, `totals cash ${w.cash} invoice ${w.invoice}`);
ok(w.commission === 130, `commission ${w.commission}`); // (150+220+130+140+10) × 0.2
ok(w.warnings.length === 2, "two lines to check");

const merged = mergeCustomers(cs, [{ name: "Brigitte", address: "26/1-3 Boundary Rd, Carlingford", week: "W2", price: 135, rate: 0.2, last: "22112026" }]);
ok(merged.length === cs.length && merged.find((c) => c.name === "Brigitte")!.price === 135, "same address: the newer file wins");

const odd = buildHomeWeek([e({ written_name: "타냐", customer: 4, customer_name: "Fran — 14 Denison Rd Lewisham", cash: 150, invoice: 70 })], cs, null);
ok(odd.days[0].rows[0].check === "usual price $140" && odd.warnings.length === 1, "a price far from the usual one is flagged");
ok(w.extras[0].excelNote === "엑스트라 $10" && w.days[0].rows[0].excelNote === "", "비고 keeps only CHECK notes and the extra");
ok(homeFileName(w).endsWith(".xlsm"), "the file is .xlsm (macro)");

// the cells of the made .xlsm, read back with openpyxl (exceljs cannot open the 새형식 file)
function cells(buf: Buffer): Record<string, any> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "homet-"));
  const f = path.join(dir, "w.xlsm");
  fs.writeFileSync(f, buf);
  const py = `import json,sys,openpyxl
wb=openpyxl.load_workbook(sys.argv[1],keep_vba=True); ws=wb.worksheets[0]
d={c.coordinate:c.value for r in ws.iter_rows() for c in r if c.value is not None}
d={k:(str(v) if not isinstance(v,(int,float)) else v) for k,v in d.items()}
d["_sheets"]=wb.sheetnames; d["_tables"]={n:ws.tables[n].ref for n in ws.tables}; d["_vba"]=wb.vba_archive is not None
sys.stdout.buffer.write(json.dumps(d,ensure_ascii=False).encode())`;
  const r = spawnSync("python", ["-c", py, f]);
  fs.rmSync(dir, { recursive: true, force: true });
  if (r.status !== 0) throw new Error(String(r.stderr));
  return JSON.parse(r.stdout.toString("utf8"));
}

(async () => {
  // the Python step (openpyxl) fills the owner's 새형식 template
  const c = cells(await homeWorkbook(w));
  ok(c._sheets.join() === "Week 2,formula" && c._vba === true, "Week sheet + guide sheet, macro kept");
  ok(c.A3 === "=$A$1-6" && c.C1.includes("Invoice 0414"), "Monday = Sunday − 6, title");
  ok(c.G4 === "=F4-H4" && c.H4 === 70, "Cash = price − invoice");
  ok(c.C5 === "Brigitte" && c.C7 === "헌터스", "rows in order");
  ok(c.A8 === "Extra & One-off" && c.C9 === "Fran" && c._tables.Extra === "A9:J9" && c._tables.OfficeStrata === "A11:J11", "Extra / OfficeStrata tables moved with the rows");
  ok(c.D13 === "홈청소 캐쉬" && c.F13 === "=SUM(G3:G7)+SUM(Extra[Cash])", `summary moved with the rows (${c.F13})`);
  ok(c.D22 === "(−) 선지급금" && c.F22 === 350, "advance");
  ok(String(c.J7).includes("CHECK:") && !String(c.J7).includes("노커미션"), "check note in 비고");
  console.log(`test_home_week: ${passed} passed`);
})().catch((err) => { console.error(err); process.exit(1); });
