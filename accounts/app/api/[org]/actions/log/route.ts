import { NextResponse } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireStaff } from "@/lib/guard";
import { readAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// GET /api/[org]/actions/log — recent Xero write batches for this org (all signed-in staff — owner, 29 Sep 2026).
export async function GET(_request: Request, ctx: RouteContext<"/api/[org]/actions/log">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;

  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });

  const entries = await readAudit(org, 30);
  const undone = new Set(entries.map((e) => e.undoOf).filter(Boolean));
  return NextResponse.json({
    org,
    entries: entries.map((e) => ({
      ...e,
      undone: undone.has(e.batchId),
      okCount: e.results.filter((r) => r.ok).length,
      failCount: e.results.filter((r) => !r.ok).length,
    })),
  });
}
