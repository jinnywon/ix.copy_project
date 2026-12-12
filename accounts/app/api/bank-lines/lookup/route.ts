import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { lookupBankLines } from "@/lib/bank-lines";

export const dynamic = "force-dynamic";

// GET /api/bank-lines/lookup?lines=[{"d":"2026-10-26","a":63515},…] — Rec Auto OK asks for the CommBiz lines of the
// same amount near each Xero line's date (lib/bank-lines.ts). Read only; via /apps/api/bank-lines-lookup.
export async function GET(request: NextRequest) {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let qs: { d: string; a: number }[] = [];
  try {
    const raw = JSON.parse(request.nextUrl.searchParams.get("lines") ?? "[]");
    if (Array.isArray(raw)) qs = raw.map((l) => ({ d: String(l?.d ?? ""), a: Math.round(Number(l?.a ?? 0)) }));
  } catch {
    return NextResponse.json({ error: "Bad lines" }, { status: 400 });
  }
  return NextResponse.json({ results: await lookupBankLines(qs) });
}
