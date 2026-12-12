import { NextResponse, type NextRequest } from "next/server";
import { parseReadOrg } from "@/lib/orgs";
import { errorResponse } from "@/lib/xero";
import { ageByContact, parseInvoiceQuery } from "@/lib/invoices";
import { cachedInvoiceRows } from "@/lib/queries";
import { wantsFresh } from "@/lib/read-cache";

export const dynamic = "force-dynamic";

// GET /api/[org]/aged?type=ACCREC|ACCPAY&contactId=<guid>
// Aged receivables (or payables) by contact, computed from unpaid (AUTHORISED) invoices.
// Buckets are days past due: current, 1-30, 31-60, 61-90, 90+.
export async function GET(request: NextRequest, ctx: RouteContext<"/api/[org]/aged">) {
  const org = parseReadOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org. Use SOR, TCCS, TPM or TF." }, { status: 404 });

  const params = new URLSearchParams(request.nextUrl.searchParams);
  params.set("status", "AUTHORISED");
  params.delete("overdue");
  const parsed = parseInvoiceQuery(params);
  if ("error" in parsed) return NextResponse.json(parsed, { status: 400 });

  try {
    const { rows, hasMore, today, readAt } = await cachedInvoiceRows(org, parsed.query, wantsFresh(request));
    return NextResponse.json({ org, today, hasMore, readAt, type: parsed.query.type, ...ageByContact(rows) });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
