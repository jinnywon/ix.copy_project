import { NextResponse, type NextRequest } from "next/server";
import { requireSales } from "@/lib/guard";
import { errorResponse } from "@/lib/xero";
import { getSalesData } from "@/lib/sales-data";
import { cached, wantsFresh, cachedAt } from "@/lib/read-cache";
import { DAILY_NOON, freshFor } from "@/lib/schedule";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// GET /api/sales?months=6[&current=1] — monthly sales for every organisation (see lib/sales.ts for the rule).
// Whole calendar months ending last month; current=1 makes this (unfinished) month one of them.
export async function GET(request: NextRequest) {
  const auth = await requireSales();
  if ("response" in auth) return auth.response;
  const n = Number(request.nextUrl.searchParams.get("months") ?? "6");
  const count = [1, 3, 6, 12].includes(n) ? n : 6;
  const current = request.nextUrl.searchParams.get("current") === "1";
  try {
    // Saved copy, fresh for 10 minutes (lib/read-cache.ts); also kept warm by instrumentation.ts.
    const key = `sales:${count}:${current ? 1 : 0}`;
    // read again once the copy is from before the last scheduled time (Mon–Fri 12:00, lib/schedule.ts)
    const data = await cached(key, () => getSalesData(count, current), { fresh: freshFor(DAILY_NOON), force: wantsFresh(request) });
    return NextResponse.json({ ...data, readAt: cachedAt(key) ?? Date.now() });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
