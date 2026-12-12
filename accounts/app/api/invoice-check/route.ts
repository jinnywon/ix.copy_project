import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { errorResponse, xeroGet } from "@/lib/xero";
import { ORG_CODES, orgFromName, type ReadOrg } from "@/lib/orgs";
import { checkSuggestion, type InvLite } from "@/lib/invoice-check";

export const dynamic = "force-dynamic";

// GET /api/invoice-check?org=<organisation name>&inv=185552&a=68903&d=2026-10-30&name=<suggestion text> — Rec Auto OK
// (via /apps/api/invoice-check, staff key): is the invoice the bank text names the one Xero suggests, when Xero shows no
// number? Read only (lib/invoice-check.ts decides).

interface XInvoice { InvoiceNumber?: string; Type?: string; Status?: string; AmountDue?: number; DateString?: string; Date?: string; Contact?: { ContactID?: string; Name?: string } }

const isoOf = (s?: string, d?: string) => {
  if (s) return s.slice(0, 10);
  const ms = /\/Date\((\d+)/.exec(d ?? "")?.[1];
  return ms ? new Date(Number(ms)).toISOString().slice(0, 10) : "";
};
const lite = (i: XInvoice): InvLite => ({
  num: i.InvoiceNumber ?? "", type: i.Type ?? "", status: i.Status ?? "", date: isoOf(i.DateString, i.Date),
  owing: Math.round((i.AmountDue ?? 0) * 100), contact: i.Contact?.Name ?? "",
});

export async function GET(request: NextRequest) {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const named = orgFromName(q.get("org") ?? "");
  const inv = (q.get("inv") ?? "").replace(/\D/g, "").replace(/^0+/, ""), a = Math.round(Number(q.get("a") ?? 0));
  if (inv.length < 4 || !(a > 0)) return NextResponse.json({ error: "Bad invoice or amount" }, { status: 400 });
  const sq = { a, d: q.get("d") ?? "", name: q.get("name") ?? "" };
  // the bar could not read the organisation from the Xero page (Reconcile, 10 Nov 2026): try each — only one can have
  // this invoice for the contact shown, open, with this date and amount
  const orgs: ReadOrg[] = named ? [named] : [...ORG_CODES];
  try {
    let last = { match: false, why: "invoice not in Xero" };
    for (const org of orgs) {
      let got: XInvoice[];
      try {
        got = (await xeroGet<{ Invoices?: XInvoice[] }>(org, "/Invoices", { InvoiceNumbers: `INV-${inv}`, summaryOnly: "true" })).Invoices ?? [];
      } catch (e) {
        if (named) throw e;
        continue; // an organisation not connected: try the next
      }
      const found = got.filter((i) => (i.InvoiceNumber ?? "").replace(/\D/g, "").replace(/^0+/, "") === inv);
      const x = found.length === 1 ? found[0] : null;
      if (!x) continue;
      const id = x.Contact?.ContactID;
      const open = id ? ((await xeroGet<{ Invoices?: XInvoice[] }>(org, "/Invoices", { ContactIDs: id, Statuses: "AUTHORISED", summaryOnly: "true", page: "1", pageSize: "200" })).Invoices ?? []).map(lite) : [];
      last = checkSuggestion(lite(x), open, sq);
      if (last.match) return NextResponse.json(last);
    }
    return NextResponse.json(last);
  } catch (e) {
    const { body, status } = errorResponse(e);
    return NextResponse.json(body, { status });
  }
}
