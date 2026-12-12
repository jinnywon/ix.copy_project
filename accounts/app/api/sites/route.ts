import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/xero";
import { loadCountRecords } from "@/lib/count-snapshots";
import { TEAM_RULES_FROM } from "@/lib/team-sales";

export const dynamic = "force-dynamic";

// GET /api/sites — Monthly sites tab (owner, 7 Oct 2026; all signed-in staff, not only the Monthly sales list):
// the sites per count code recorded each month (DATA_DIR/template-counts.json `codes`, from Sep 2026), one per
// address (lib/site-key.ts).
export async function GET() {
  try {
    const store = await loadCountRecords();
    const months = Object.keys(store).filter((m) => m >= TEAM_RULES_FROM && store[m].codes).sort();
    return NextResponse.json({ months, codes: Object.fromEntries(months.map((m) => [m, store[m].codes])) });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
