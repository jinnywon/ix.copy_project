import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { validNoteKey } from "@/lib/outstanding-notes";
import { loadRepeating, setRepeating } from "@/lib/outstanding-repeating";

export const dynamic = "force-dynamic";

// GET  /api/outstanding/repeating                      → { items: { "<org>|<ContactID>": { name, invs, into, by, at } } }
// POST /api/outstanding/repeating { key, inv, on, name } → tick / untick one old invoice (all staff). lib/outstanding-repeating.ts
export async function GET() {
  return NextResponse.json({ items: await loadRepeating() });
}

export async function POST(request: Request) {
  const user = currentUser(await headers());
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { key?: unknown; inv?: unknown; on?: unknown; name?: unknown };
  if (!validNoteKey(body.key)) return NextResponse.json({ error: "Unknown customer" }, { status: 400 });
  if (typeof body.inv !== "string" || !body.inv.trim()) return NextResponse.json({ error: "No invoice" }, { status: 400 });
  return NextResponse.json({ key: body.key, item: await setRepeating(body.key, body.inv, body.on === true, body.name, user.email) });
}
