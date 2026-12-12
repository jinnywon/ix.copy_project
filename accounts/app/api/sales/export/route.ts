import { NextResponse, type NextRequest } from "next/server";
import { requireSales } from "@/lib/guard";
import ExcelJS from "exceljs";
import { errorResponse } from "@/lib/xero";
import { getSalesData, timelessCleanFor, type SalesData } from "@/lib/sales-data";
import { COUNT_GROUPS, FOC_LINE_METRIC, sumItems, type CountSource } from "@/lib/targets";
import { COUNT_CODES, TEAM_BUCKETS, TEAM_RULES_FROM } from "@/lib/team-sales";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MONEY = '#,##0.00;(#,##0.00);"-"';
const COUNT = '#,##0;(#,##0);"-"';
const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });

type Row = { label: string; values: (number | null)[]; kind?: "money" | "count"; bold?: boolean; memo?: boolean; formula?: (col: string) => string };

function rows(data: SalesData, months: string[], gst: boolean): { section: string; rows: Row[] }[] {
  const amt = (x?: { gross: number; net: number } | null) => (x ? (gst ? x.gross : x.net) : null);
  const cell = (org: string, m: string) => data.cells.find((c) => c.org === org && c.month === m);
  const seg = (org: string, key: string, m: string) => cell(org, m)?.segments.find((s) => s.key === key);
  const tc = (m: string, key: string) => timelessCleanFor(data, m)?.groups.find((g) => g.key === key);
  const home = (m: string) => {
    const all = amt(tc(m, "all"));
    return all === null ? null : all - (amt(tc(m, "invoices-only")) ?? 0);
  };
  const per = (f: (m: string) => number | null) => months.map(f);
  const team = (org: string, key: string, m: string) => cell(org, m)?.teams?.teams.find((t) => t.key === key) ?? null;
  // Team rows (owner's sheet, 1 Oct 2026): S1–S5 also take TPM / TCCS gardening on C6,S3 and C3,G24.
  const teamRow = (label: string, parts: [string, string][]): Row => ({
    label,
    values: per((m) => {
      if (m < TEAM_RULES_FROM) return null;
      const xs = parts.map(([o, k]) => amt(team(o, k, m))).filter((x): x is number => x !== null);
      return xs.length ? xs.reduce((a, x) => a + x, 0) : null;
    }),
  });
  const teamRows: Row[] = [
    ...TEAM_BUCKETS.SOR.map((b) =>
      teamRow(`SOR ${b.label}`, [["SOR", b.key], ...(/^s\d$/.test(b.key) ? ([["TPM", b.key], ["TCCS", b.key]] as [string, string][]) : [])]),
    ),
    teamRow("TPM Commercial (C6)", [["TPM", "commercial"]]),
    teamRow("TPM Residential (.. / ....)", [["TPM", "residential"]]),
    teamRow("TCCS Commercial (C3)", [["TCCS", "commercial"]]),
    teamRow("TCCS Residential (.. / ....)", [["TCCS", "residential"]]),
    ...TEAM_BUCKETS.TF.filter((b) => !["andy", "adriano", "leo", "other"].includes(b.key)).map((b) => teamRow(`TF ${b.label}`, [["TF", b.key]])),
    teamRow("TF Andy (Adriano + Leo + wwr)", [["TF", "adriano"], ["TF", "leo"], ["TF", "andy"]]),
    teamRow("   ↳ Adriano", [["TF", "adriano"]]),
    teamRow("   ↳ Leo", [["TF", "leo"]]),
    teamRow("   ↳ wwr", [["TF", "andy"]]),
    teamRow("TF Other (no person in the reference)", [["TF", "other"]]),
  ];
  const codeRows: Row[] = (["SOR", "TF"] as const).flatMap((o) =>
    COUNT_CODES[o].map((c) => ({
      label: `${o} ${c.label}`,
      kind: "count" as const,
      values: per((m) => data.templateCounts[m]?.codes?.[o]?.[c.key] ?? null),
    })),
  );

  const revenue: Row[] = [
    ...data.orgs.map((o) => ({ label: o, values: per((m) => amt(cell(o, m))) })),
    { label: "Home (Timeless Clean FOC + Timeless Clean only)", values: per(home) },
  ];
  const segRows = (org: string, keys: [string, string][]): Row[] =>
    keys.map(([key, label]) => ({ label: `${org} ${label}`, values: per((m) => amt(seg(org, key, m))) }));
  const countRows = (org: string, keys: [string, string][]): Row[] =>
    keys.map(([key, label]) => ({ label: `${org} ${label}`, kind: "count" as const, values: per((m) => seg(org, key, m)?.invoices ?? null) }));

  return [
    {
      section: `Revenue (AUD ${gst ? "incl." : "excl."} GST)`,
      rows: [
        ...revenue,
        { label: "Total", bold: true, values: per(() => null), formula: (c) => `SUM(${c}{first}:${c}{last})` },
        { label: "Annualized Total (×12)", bold: true, values: per(() => null), formula: (c) => `${c}{total}*12` },
        {
          label: "memo: Residential total (FOC + Timeless Clean only + TPM home + TCCS home) — not added to Total",
          memo: true,
          values: per((m) => {
            const parts = [home(m), amt(seg("TPM", "home", m)), amt(seg("TCCS", "home", m))];
            return parts.every((x) => x === null) ? null : parts.reduce<number>((a, x) => a + (x ?? 0), 0);
          }),
        },
      ],
    },
    {
      section: "Breakdown",
      rows: [
        ...segRows("SOR", [["commercial", "commercial"], ["strata", "strata"], ["work", "work"], ["gardening", "gardening (212+2002+2022, inside the others)"]]),
        ...segRows("TPM", [["home", "home (202+2021)"], ["commercial", "commercial"]]),
        ...segRows("TCCS", [["home", "home (202+2021)"], ["commercial", "commercial"]]),
        ...segRows("TF", [["retail", "retail (_)"], ["commercial", "commercial (*)"], ["strata", "strata"], ["gardening", "gardening (212+2002+2022, inside the others)"]]),
        { label: "Timeless Clean FOC", values: per((m) => amt(tc(m, "foc"))) },
        { label: "Timeless Clean only", values: per((m) => amt(tc(m, "cash"))) },
        { label: "Timeless Clean Invoices only (not counted)", memo: true, values: per((m) => amt(tc(m, "invoices-only"))) },
      ],
    },
    {
      section: "Sales by team (from Sep 2026; by the reference type — owner's Reference types sheet)",
      rows: teamRows,
    },
    {
      section: "Site counts (from repeating invoices, recorded monthly) — 2035 targets in the label",
      rows: [
        ...COUNT_GROUPS.flatMap((g) => {
          const countFrom = (src: CountSource, m: string): number | null => {
            if (src.kind === "segment") return seg(src.org, src.key, m)?.invoices ?? null;
            if (src.kind === "templates") return data.templateCounts[m]?.counts?.[src.org as "SOR"]?.[src.key] ?? null;
            if (src.kind === "foc") return tc(m, "foc")?.lines?.[FOC_LINE_METRIC] ?? null;
            return tc(m, "cash")?.count ?? null;
          };
          return [
            ...g.items.map((it) => ({ label: `   ${it.label}`, kind: "count" as const, values: per((m) => countFrom(it.source, m)) })),
            {
              label: `${g.label} total (target 2035: ${g.target2035.toLocaleString("en-AU")})`,
              kind: "count" as const,
              bold: true,
              values: per((m) => sumItems(g.items.map((it) => countFrom(it.source, m)))),
            },
          ];
        }),
        {
          label: "TF ww invoices — total amount (ref ww, not wwr)",
          bold: true,
          values: per((m) => amt(cell("TF", m)?.wwNoR ?? null)),
        },
        ...(["ww", "www"] as const).map((k) => ({
          label:
            k === "ww"
              ? "ww invoices — total amount (ref ww, not www; all companies)"
              : "www invoices — total amount (ref www, all companies + Timeless Clean one-off jobs)",
          bold: true,
          values: per((m) => {
            const cs = data.cells.filter((c) => c.month === m);
            const oneOff = k === "www" ? amt(data.oneOffs[m]) ?? 0 : 0;
            return cs.length ? cs.reduce((a, c) => a + (gst ? c[k].gross : c[k].net), 0) + oneOff : null;
          }),
        })),
        // owner, 6 Oct 2026: TL strata = SOR teams S1–S5 (incl. TPM / TCCS gardening on typed refs); TF strata = TF all − Andy
        {
          label: "TL STRATA (S1 + S2 + S3 + S4 + S5)",
          bold: true,
          values: teamRow("", ["s1", "s2", "s3", "s4", "s5"].flatMap((k) => [["SOR", k], ["TPM", k], ["TCCS", k]] as [string, string][])).values,
        },
        {
          label: "TF STRATA (TF all − Andy)",
          bold: true,
          values: per((m) => {
            const andy = teamRow("", [["TF", "adriano"], ["TF", "leo"], ["TF", "andy"]]).values[months.indexOf(m)];
            const all = amt(cell("TF", m));
            return andy === null || all === null ? null : all - andy;
          }),
        },
      ],
    },
    {
      section: "Sites by code (from Sep 2026; repeating invoices, recorded on the 1st of the next month)",
      rows: codeRows,
    },
  ];
}

function sheet(wb: ExcelJS.Workbook, data: SalesData, gst: boolean) {
  const months = [...data.months].reverse(); // oldest → newest, left to right
  const ws = wb.addWorksheet(gst ? "Incl GST" : "Excl GST", { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }] });
  const font = { name: "Arial", size: 10 };
  ws.getCell("A1").value = `Timeless Group — monthly sales (${gst ? "incl." : "excl."} GST)`;
  ws.getCell("A1").font = { name: "Arial", size: 14, bold: true };
  ws.getCell("A2").value =
    `From Xero via the Accounts app, ${data.today}. Rule: sales invoices (awaiting payment, paid; voided left out) − credit notes − overpayments, ` +
    `by invoice date 1st to last day of each month. Home = Timeless Clean repeating (FOC + Timeless Clean only) as recorded for each month.`;
  ws.getCell("A2").font = { ...font, italic: true, color: { argb: "FF7F7F7F" } };

  const header = ws.getRow(4);
  header.getCell(1).value = "Line";
  months.forEach((m, i) => (header.getCell(i + 2).value = monthLabel(m) + (m === data.thisMonth ? " (so far)" : "")));
  header.eachCell((c) => {
    c.font = { ...font, bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
    c.alignment = { horizontal: "right" };
  });
  header.getCell(1).alignment = { horizontal: "left" };

  let r = 5;
  for (const block of rows(data, data.months.slice().reverse(), gst)) {
    const title = ws.getRow(r);
    title.getCell(1).value = block.section;
    for (let c = 1; c <= months.length + 1; c++) {
      title.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDDEBF7" } };
      title.getCell(c).font = { ...font, bold: true };
    }
    r++;
    const first = r;
    let totalRow = 0;
    for (const row of block.rows) {
      const xr = ws.getRow(r);
      xr.getCell(1).value = row.label;
      xr.getCell(1).font = row.memo ? { ...font, italic: true, color: { argb: "FF7F7F7F" } } : { ...font, bold: !!row.bold };
      months.forEach((_, i) => {
        const c = xr.getCell(i + 2);
        const col = c.address.replace(/\d+/g, "");
        if (row.formula) {
          if (row.label === "Total") totalRow = r;
          const f = row.formula(col).replace("{first}", String(first)).replace("{last}", String(first + data.orgs.length)).replace("{total}", String(totalRow));
          c.value = { formula: f };
        } else if (row.values[i] !== null) {
          c.value = Math.round(row.values[i]! * 100) / 100;
        }
        c.numFmt = row.kind === "count" ? COUNT : MONEY;
        c.font = row.memo ? { ...font, italic: true, color: { argb: "FF7F7F7F" } } : { ...font, bold: !!row.bold };
      });
      r++;
    }
    r++;
  }
  ws.getColumn(1).width = 62;
  for (let c = 2; c <= months.length + 1; c++) ws.getColumn(c).width = 15;
}

// GET /api/sales/export?months=6[&current=1] — the Monthly sales tab as an Excel file (incl. and excl. GST sheets).
export async function GET(request: NextRequest) {
  const auth = await requireSales();
  if ("response" in auth) return auth.response;
  const n = Number(request.nextUrl.searchParams.get("months") ?? "6");
  const count = [1, 3, 6, 12].includes(n) ? n : 6;
  const current = request.nextUrl.searchParams.get("current") === "1";
  try {
    const data = await getSalesData(count, current);
    const wb = new ExcelJS.Workbook();
    wb.creator = "Timeless Accounts";
    wb.calcProperties.fullCalcOnLoad = true; // Excel computes the Total / Annualized formulas on open
    sheet(wb, data, true);
    sheet(wb, data, false);
    const buf = await wb.xlsx.writeBuffer();
    const name = `Timeless monthly sales ${data.months[data.months.length - 1]} to ${data.months[0]}.xlsx`;
    return new NextResponse(buf as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
