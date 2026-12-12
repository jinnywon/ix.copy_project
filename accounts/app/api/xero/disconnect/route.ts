import { NextResponse } from "next/server";
import { requireAccounts } from "@/lib/guard";
import { disconnect } from "@/lib/oauth";

export const dynamic = "force-dynamic";

// POST /api/xero/disconnect { tenantId } — remove an OAuth-connected organisation (Accounts only).
export async function POST(request: Request) {
  const guard = await requireAccounts();
  if ("response" in guard) return guard.response;
  const { tenantId } = (await request.json().catch(() => ({}))) as { tenantId?: string };
  if (!tenantId) return NextResponse.json({ error: "tenantId required" }, { status: 400 });
  const ok = await disconnect(tenantId);
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "Not connected" }, { status: 404 });
}
