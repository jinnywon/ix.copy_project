import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { errorResponse, xeroGet } from "@/lib/xero";
import { orgCredentials, type OrgCode } from "@/lib/orgs";
import { sydneyToday } from "@/lib/invoices";
import { contactsFor, googleStatus } from "@/lib/google-contacts";
import { clientRows, doubts, isInfrequent, matchContacts, needsContact, normName, parseGoogleCsv, type CLRow, type CLTemplate } from "@/lib/client-list";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// POST /api/client-list — "Extract repeating" (owner, 14 Oct 2026): the Commercial Client List Excel of one company.
// Form fields: org (TCCS / TPM / SOR / TF), google (the Google Contacts label exported as CSV, optional),
// previous (last list .xlsx, optional — its Contact / Name are kept for clients the CSV does not match).
// Read only: Xero repeating invoices + contacts. Nothing is changed in Xero, Google or any mailbox.

const ORGS = ["TCCS", "TPM", "SOR", "TF"] as const;
const YELLOW: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };

interface XeroContact { ContactID: string; Addresses?: { AddressType?: string; AddressLine1?: string; AddressLine2?: string; City?: string }[] }

/** Contact address for clients whose lines name none (street address first, else postal). */
async function contactAddresses(org: OrgCode, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 40) {
    const d = await xeroGet<{ Contacts?: XeroContact[] }>(org, "/Contacts", { IDs: ids.slice(i, i + 40).join(",") });
    for (const c of d.Contacts ?? []) {
      const a = [...(c.Addresses ?? [])].sort((x, y) => (x.AddressType === "STREET" ? -1 : 0) - (y.AddressType === "STREET" ? -1 : 0))
        .find((x) => x.AddressLine1 || x.City);
      if (a) out.set(c.ContactID, [a.AddressLine1, a.AddressLine2, a.City].filter(Boolean).join(" ").replace(/\s+/g, " ").trim());
    }
  }
  return out;
}

/** Contact (E) / Name (F) by client name from a previous list. */
async function previousList(buf: ArrayBuffer): Promise<Map<string, { email: string; first: string }>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet("Xmas Schedule") ?? wb.worksheets[0];
  const out = new Map<string, { email: string; first: string }>();
  ws?.eachRow((row, n) => {
    if (n === 1) return;
    const name = String(row.getCell(1).text ?? "").trim();
    const email = String(row.getCell(5).text ?? "").trim();
    if (name && email) out.set(normName(name), { email, first: String(row.getCell(6).text ?? "").trim() });
  });
  return out;
}

/** Sheet 2 "Schedule Email" — the email text sent to the clients, as in Brian's file (owner, 15 Oct 2026). */
function scheduleEmail(wb: ExcelJS.Workbook, y: number) {
  const ws = wb.addWorksheet("Schedule Email");
  ws.getColumn(1).width = 194;
  const bold = (b: string, rest = ""): ExcelJS.CellValue => ({ richText: [{ text: b, font: { bold: true } }, ...(rest ? [{ text: rest }] : [])] });
  const lines: [number, ExcelJS.CellValue, number?][] = [
    [1, "Good afternoon,"],
    [3, "The Timeless Team sincerely appreciates your continued support throughout the year."],
    [5, "As the Christmas and New Year holiday period approaches, we would like to confirm your cleaning arrangements."],
    [7, "Could you please provide the following details?"],
    [9, bold("Office Closure:", " YES / NO (If NO, cleaning will continue as usual)"), 1],
    [11, bold(`Last Cleaning Date in ${y}:`), 1],
    [13, bold(`First Cleaning Date in ${y + 1}:`), 1],
    [15, bold("Additional Cleaning Requests During Closure:", " (e.g. carpet steam cleaning, window/glass cleaning, machine floor scrubbing, etc.)"), 1],
    [17, bold("Please note:", " If your office will be closed for approximately two weeks and reopens on a Monday, we recommend considering a freshen-up clean over the weekend before reopening, as dust may accumulate during the closure.")],
    [19, "Thank you, and we look forward to hearing from you."],
    [21, "Kind regards,"],
    [22, "Timeless Team"],
  ];
  for (const [r, v, indent] of lines) {
    const c = ws.getCell(r, 1);
    c.value = v;
    if (indent) c.alignment = { indent };
  }
}

function workbook(org: string, rows: CLRow[]): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const y = Number(sydneyToday().slice(0, 4)); // the Christmas this list is for (last clean y, first clean y + 1)
  const ws = wb.addWorksheet("Xmas Schedule");
  // Brian's template: A Name | B Address | C Scope | D – | E Contact | F Name | G LAST CLEAN 2026 | H – | I FIRST CLEAN 2027
  const widths = [50.6, 42.8, 32.5, 8.8, 41.1, 11.3, 15.1, 8.7, 15.6, 8.7, 60];
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const head = ws.addRow(["Name", "Address", "Scope", "", "Contact", "Name", `LAST CLEAN ${y}`, "", `FIRST CLEAN ${y + 1}`, "", "*Clean as normal for all of Fortnightly Clean or less frequency"]);
  for (let c = 1; c <= 9; c++) head.getCell(c).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  for (const r of rows) {
    const need = needsContact(r); // washroom only / less often than weekly → no Contact / Name (owner, 14 Oct 2026)
    const row = ws.addRow([r.name, r.addresses.join("; "), r.scope, "", need ? r.email : "", need ? r.first : "", "", "", ""]); // G and I stay empty
    if (isInfrequent(r.scope)) row.getCell(3).font = { color: { argb: "FFFF0000" } };
    if (need && !r.matched) row.getCell(5).fill = YELLOW;
  }
  scheduleEmail(wb, y);
  const rep = wb.addWorksheet("Report");
  rep.getColumn(1).width = 60;
  rep.getColumn(2).width = 90;
  const unmatched = rows.filter((r) => needsContact(r) && !r.matched), blank = rows.filter((r) => !r.scope), doubt = rows.filter((r) => r.doubts.length);
  rep.addRow([`${org} Commercial Client List — ${sydneyToday()}`]).font = { bold: true };
  rep.addRow(["Rows", rows.length]);
  rep.addRow(["No contact needed (washroom only / less often than weekly — Scope in red)", rows.filter((r) => !needsContact(r)).length]);
  rep.addRow(["No Google contact match (Contact cell yellow)", unmatched.length]);
  rep.addRow(["Blank scope", blank.length]);
  rep.addRow(["To check", doubt.length]);
  rep.addRow([]);
  rep.addRow(["Client", "Check"]).font = { bold: true };
  for (const r of rows) for (const d of [...(r.matched || !needsContact(r) ? [] : [r.kept ? "no Google match — kept from the previous list" : "no Google match"]), ...r.doubts]) rep.addRow([r.name, d]);
  return wb;
}

/** The summary for the page, short enough for a header (lists cut down; the full list is on the Report sheet). */
function reportHeader(s: { rows: number; unmatched: string[]; blankScope: string[]; doubts: { name: string; doubts: string[] }[]; google: boolean; googleLabels: string[]; googleError: string }): string {
  for (const n of [1000, 60, 20, 0]) {
    const v = encodeURIComponent(JSON.stringify({
      ...s, counts: { unmatched: s.unmatched.length, blankScope: s.blankScope.length, doubts: s.doubts.length },
      unmatched: s.unmatched.slice(0, n), blankScope: s.blankScope.slice(0, n), doubts: s.doubts.slice(0, n),
    }));
    if (v.length <= 7000) return v;
  }
  return "";
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const org = String(form.get("org") ?? "") as OrgCode;
    if (!ORGS.includes(org as (typeof ORGS)[number])) return NextResponse.json({ error: "Pick TCCS, TPM, SOR or TF" }, { status: 400 });
    if (!orgCredentials(org)) return NextResponse.json({ error: `${org} is not connected` }, { status: 400 });

    const data = await xeroGet<{ RepeatingInvoices?: CLTemplate[] }>(org, "/RepeatingInvoices");
    const rows = clientRows(org, data.RepeatingInvoices ?? []);

    const needAddr = rows.filter((r) => !r.addresses.length).flatMap((r) => r.contactIds);
    if (needAddr.length) {
      const addr = await contactAddresses(org, [...new Set(needAddr)]);
      for (const r of rows) if (!r.addresses.length) r.addresses = r.contactIds.map((id) => addr.get(id) ?? "").filter(Boolean);
    }

    // Google Contacts: straight from the company's labels when ix is connected (owner, 14 Oct 2026 — no CSV);
    // an uploaded CSV still works as a fallback.
    const google = form.get("google");
    let googleLabels: string[] = [];
    let googleError = "";
    if (google instanceof File && google.size) matchContacts(rows, parseGoogleCsv(await google.text()));
    else if ((await googleStatus()).connected) {
      try {
        const g = await contactsFor(org);
        googleLabels = g.labels;
        matchContacts(rows, g.contacts);
      } catch (err) {
        googleError = err instanceof Error ? err.message : String(err);
      }
    }

    const prev = form.get("previous");
    if (prev instanceof File && prev.size) {
      const old = await previousList(await prev.arrayBuffer());
      for (const r of rows) {
        if (r.matched || !needsContact(r)) continue;
        const o = old.get(normName(r.name));
        if (o) { r.email = o.email; r.first = o.first; r.kept = true; }
      }
    }
    for (const r of rows) r.doubts = doubts(r);

    const buf = await workbook(org, rows).xlsx.writeBuffer();
    const summary = {
      rows: rows.length,
      unmatched: rows.filter((r) => needsContact(r) && !r.matched).map((r) => r.name),
      blankScope: rows.filter((r) => !r.scope).map((r) => r.name),
      doubts: rows.filter((r) => r.doubts.length).map((r) => ({ name: r.name, doubts: r.doubts })),
      google: (google instanceof File && google.size > 0) || googleLabels.length > 0,
      googleLabels,
      googleError,
    };
    return new Response(buf, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${org}_Commercial_List.xlsx"`,
        "X-Report": reportHeader(summary),
      },
    });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
