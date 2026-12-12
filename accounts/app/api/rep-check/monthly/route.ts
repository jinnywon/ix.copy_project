import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/xero";
import { requireAccounts } from "@/lib/guard";
import { buildMonthlyReport, loadMonthlyReports } from "@/lib/rep-check-monthly";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// GET /api/rep-check/monthly — the saved run-day reports (newest first), all signed-in staff.
// ?build=YYYY-MM — Accounts only: build that month's report now and return it WITHOUT saving (a preview / check).
export async function GET(request: NextRequest) {
  try {
    const build = request.nextUrl.searchParams.get("build");
    if (build) {
      if (!/^\d{4}-\d{2}$/.test(build)) return NextResponse.json({ error: "build=YYYY-MM" }, { status: 400 });
      const guard = await requireAccounts();
      if ("response" in guard) return guard.response;
      return NextResponse.json({ reports: [{ ...(await buildMonthlyReport(build)), preview: true }] });
    }
    const store = await loadMonthlyReports();
    return NextResponse.json({ reports: Object.values(store).sort((a, b) => b.month.localeCompare(a.month)) });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
