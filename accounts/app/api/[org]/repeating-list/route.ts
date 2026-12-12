import { NextResponse } from "next/server";
import { parseReadOrg } from "@/lib/orgs";
import { errorResponse, xeroGet } from "@/lib/xero";
import { sydneyToday } from "@/lib/invoices";
import { templateRows, type XeroRepeating } from "@/lib/repeating";
import { cached, wantsFresh } from "@/lib/read-cache";

export const dynamic = "force-dynamic";

// GET /api/[org]/repeating-list — every active repeating sales invoice of one organisation (read only).
// Works for the 4 orgs and the read-only Timeless Clean card (lib/orgs.ts READ_ONLY_ORGS).
export async function GET(request: Request, ctx: RouteContext<"/api/[org]/repeating-list">) {
  const org = parseReadOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });
  try {
    // Saved copy, fresh for 10 minutes (lib/read-cache.ts); the tab's Refresh adds ?n=… and reads now.
    const force = wantsFresh(request) || new URL(request.url).searchParams.has("n");
    const rows = await cached(`${org}:repeating-list`, async () => {
      const data = await xeroGet<{ RepeatingInvoices?: XeroRepeating[] }>(org, "/RepeatingInvoices");
      return templateRows(data.RepeatingInvoices ?? [], sydneyToday());
    }, { fresh: 10 * 60_000, force });
    return NextResponse.json({ org, rows });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
