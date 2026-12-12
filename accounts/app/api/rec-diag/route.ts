import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/guard";
import { signBarKey } from "@/lib/bar-key";

export const dynamic = "force-dynamic";

// GET /accounts/api/rec-diag — the last Rec Auto OK "not found" snapshots (Find & Match tables the XERO bar sent to
// /apps/api/rec-diag; kept in memory, last 20) for a signed-in staff member, so a failure can be read without a bar key
// (owner, 12 Nov 2026: INV-184982 / INV-185129 not found). Read only.
export async function GET() {
  const g = await requireStaff();
  if ("response" in g) return g.response;
  const key = signBarKey(g.user.email);
  if (!key) return NextResponse.json({ error: "No bar key signing" }, { status: 503 });
  const r = await fetch("https://ix.timelesscommercial.com.au/apps/api/rec-diag", {
    headers: { "X-Bar-Key": key },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  return new NextResponse(await r.text(), { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
