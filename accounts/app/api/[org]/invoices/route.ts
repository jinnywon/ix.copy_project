import { NextResponse, type NextRequest } from "next/server";
import { parseReadOrg } from "@/lib/orgs";
import { errorResponse } from "@/lib/xero";
import { parseInvoiceQuery } from "@/lib/invoices";
import { cachedInvoiceRows } from "@/lib/queries";
import { wantsFresh } from "@/lib/read-cache";

export const dynamic = "force-dynamic";

// GET /api/[org]/invoices
//   ?status=AUTHORISED[,PAID...]  (default AUTHORISED = awaiting payment)
//   &type=ACCREC|ACCPAY           (default ACCREC = sales invoices)
//   &contactId=<guid> &dateFrom=YYYY-MM-DD &dateTo=YYYY-MM-DD
//   &overdue=1                    (only rows past due with money owing)
export async function GET(request: NextRequest, ctx: RouteContext<"/api/[org]/invoices">) {
  const org = parseReadOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org. Use SOR, TCCS, TPM or TF." }, { status: 404 });

  const parsed = parseInvoiceQuery(request.nextUrl.searchParams);
  if ("error" in parsed) return NextResponse.json(parsed, { status: 400 });

  try {
    const { rows, hasMore, today, readAt } = await cachedInvoiceRows(org, parsed.query, wantsFresh(request));
    return NextResponse.json({
      readAt,
      org,
      today,
      hasMore,
      count: rows.length,
      totalDue: Math.round(rows.reduce((s, r) => s + r.amountDue, 0) * 100) / 100,
      invoices: rows,
    });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
