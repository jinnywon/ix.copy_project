import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { addBankLines, recentBankLines } from "@/lib/bank-lines";

export const dynamic = "force-dynamic";

// POST /api/bank-lines {lines:[{d,a,text}]} — the XERO bar's CommBiz helper saves the last days' Transaction History
// lines (owner, 27 Oct 2026), through /apps/api/bank-lines (setup/server/bar-key.ts, staff bar key). Kept 10 days.
// GET /api/bank-lines — the saved lines, newest first, so staff can see what CommBiz / Westpac uploads brought in
// (signed-in staff; https://ix.timelesscommercial.com.au/accounts/api/bank-lines).
export async function GET() {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const lines = await recentBankLines();
  const perDay: Record<string, number> = {};
  for (const l of lines) perDay[l.d] = (perDay[l.d] ?? 0) + 1;
  return NextResponse.json({ total: lines.length, perDay, lines: lines.map((l) => ({ d: l.d, amount: (l.a / 100).toFixed(2), inv: l.inv, sp: l.sp, text: l.text })) });
}

export async function POST(request: NextRequest) {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { lines?: unknown } | null;
  if (!body || !Array.isArray(body.lines)) return NextResponse.json({ error: "Bad lines" }, { status: 400 });
  try {
    return NextResponse.json(await addBankLines(body.lines));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
