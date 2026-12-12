import { NextResponse } from "next/server";
import { parseReadOrg } from "@/lib/orgs";
import { errorResponse, xeroGet } from "@/lib/xero";
import { GUID_RE } from "@/lib/invoices";
import { toDetail, type XeroInvoiceDetail } from "@/lib/reports";

export const dynamic = "force-dynamic";

// GET /api/[org]/invoices/[id] — one invoice with lines, payments and credit notes.
export async function GET(_request: Request, ctx: RouteContext<"/api/[org]/invoices/[id]">) {
  const { org: orgParam, id } = await ctx.params;
  const org = parseReadOrg(orgParam);
  if (!org) return NextResponse.json({ error: "Unknown org. Use SOR, TCCS, TPM or TF." }, { status: 404 });
  if (!GUID_RE.test(id)) return NextResponse.json({ error: "id must be a Xero InvoiceID (GUID)" }, { status: 400 });

  try {
    const data = await xeroGet<{ Invoices: XeroInvoiceDetail[] }>(org, `/Invoices/${id}`);
    const inv = data.Invoices?.[0];
    if (!inv) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    return NextResponse.json({ org, invoice: toDetail(inv) });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
