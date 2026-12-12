import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { findSaved, lookupRemittances, remitConfigured } from "@/lib/remittance";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/remittance/lookup?lines=[{"d":"2026-10-21","a":27500},…] — for the XERO bar's Rec Auto OK (owner, 22 Oct
// 2026). Finds Remittance Advice emails in remittance@ (±4 days, same amount; PDF attachments read) and returns the
// invoice numbers in them. GET (not POST) because the call comes from the Tampermonkey script in the Xero tab, which
// carries the ix sign-in cookie but not this site's Origin. Read only; signed-in staff.
export async function GET(request: NextRequest) {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!remitConfigured()) return NextResponse.json({ error: "Remittance mailbox is not set up" }, { status: 503 });
  // ?find=colliers — the saved emails from / about that sender (checking why a remittance isn't found)
  const find = request.nextUrl.searchParams.get("find");
  if (find) return NextResponse.json({ saved: await findSaved(find) });
  let lines: { d: string; a: number; i?: string }[] = [];
  try {
    const raw = JSON.parse(request.nextUrl.searchParams.get("lines") ?? "[]");
    if (Array.isArray(raw)) lines = raw.map((l) => ({ d: String(l?.d ?? ""), a: Math.round(Number(l?.a ?? 0)), i: String(l?.i ?? "").replace(/\D/g, "").replace(/^0+/, "") || undefined })).slice(0, 60);
  } catch {
    return NextResponse.json({ error: "Bad lines" }, { status: 400 });
  }
  try {
    return NextResponse.json({ results: await lookupRemittances(lines) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
