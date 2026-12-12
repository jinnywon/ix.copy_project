import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { loadNotes, MAX_NOTE, setNote, validNoteKey } from "@/lib/outstanding-notes";

export const dynamic = "force-dynamic";

// GET  /api/outstanding/notes                → { notes: { "<org>|<ContactID>": { text, by, at } } }
// POST /api/outstanding/notes { key, text }  → saves the customer's note (all staff); empty text deletes it
export async function GET() {
  return NextResponse.json({ notes: await loadNotes() });
}

export async function POST(request: Request) {
  const user = currentUser(await headers());
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { key?: unknown; text?: unknown };
  if (!validNoteKey(body.key)) return NextResponse.json({ error: "Unknown customer" }, { status: 400 });
  const text = typeof body.text === "string" ? body.text : "";
  if (text.trim().length > MAX_NOTE) return NextResponse.json({ error: `Max ${MAX_NOTE} characters` }, { status: 400 });
  return NextResponse.json({ key: body.key, note: await setNote(body.key, text, user.email) });
}
