import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { errorResponse } from "@/lib/xero";
import { ORG_CODES, orgCredentials } from "@/lib/orgs";
import { sydneyToday } from "@/lib/invoices";
import { repeatingForReview } from "@/lib/repeating-raw";
import { getOutstanding } from "@/lib/outstanding-data";
import { sameQuotes, type SQGroup } from "@/lib/same-quotes";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/client-list/same-quotes — "Accounts repeating Clients (same quotes)" (owner, 1 Nov 2026): every organisation's
// repeating invoices whose regular amount (lines above the dashed line, extras left out — lib/same-quotes.ts) equals
// another client's → Excel, one sheet per organisation. Read only, from Invoice Review's saved copy of the repeating
// invoices (no extra Xero read when it is fresh). X-Report header: { "<org>": [groups, clients] }.

const SHADE: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEF3FA" } };

const editUrl = (sc: string, id: string) =>
  `https://go.xero.com/OrganisationLogin/?shortCode=${encodeURIComponent(sc)}&redirecturl=${encodeURIComponent(encodeURIComponent(`/RepeatTransactions/Edit.aspx?invoiceID=${id}`))}`;

function sheet(wb: ExcelJS.Workbook, org: string, groups: SQGroup[], sc: string) {
  const ws = wb.addWorksheet(org);
  ws.columns = [
    { header: "Quote (above the dashed line)", width: 16 }, { header: "Same", width: 7 }, { header: "Client", width: 62 },
    { header: "Reference", width: 22 }, { header: "Extras (below the line)", width: 14 }, { header: "Amounts are", width: 12 },
    { header: "Next invoice", width: 13 }, { header: "Xero", width: 10 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  groups.forEach((g, gi) => {
    for (const r of g.rows) {
      const row = ws.addRow([g.quote / 100, g.rows.length, r.name, r.ref, r.extras ? r.extras / 100 : null, r.tax, r.next,
        sc ? { text: "Open", hyperlink: editUrl(sc, r.id) } : ""]);
      row.getCell(1).numFmt = row.getCell(5).numFmt = "#,##0.00";
      if (gi % 2) row.eachCell({ includeEmpty: true }, (c) => { c.fill = SHADE; });
    }
  });
  if (!groups.length) ws.addRow(["No two clients on the same amount"]);
  ws.autoFilter = { from: "A1", to: "H1" };
}

export async function GET() {
  try {
    const orgs = ORG_CODES.filter((o) => orgCredentials(o));
    const [lists, out] = await Promise.all([
      Promise.all(orgs.map((o) => repeatingForReview(o))),
      getOutstanding().catch(() => null),
    ]);
    const wb = new ExcelJS.Workbook();
    const report: Record<string, [number, number]> = {};
    orgs.forEach((org, i) => {
      const groups = sameQuotes(lists[i].list);
      report[org] = [groups.length, groups.reduce((t, g) => t + g.rows.length, 0)];
      sheet(wb, org, groups, (out?.shortCodes as Record<string, string> | undefined)?.[org] ?? "");
    });
    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="Same_Quotes_${sydneyToday()}.xlsx"`,
        "X-Report": encodeURIComponent(JSON.stringify(report)),
      },
    });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
