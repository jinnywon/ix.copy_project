import { NextResponse } from "next/server";
import { requireAccounts } from "@/lib/guard";
import { authUrl, googleConfigured, newState } from "@/lib/google-contacts";

export const dynamic = "force-dynamic";

// GET /api/google/connect — Accounts only: send the browser to Google to allow read-only access to the contacts
// (Client list → Connect Google). A random state in a short-lived cookie is checked by the callback.
export async function GET() {
  const guard = await requireAccounts();
  if ("response" in guard) return guard.response;
  if (!googleConfigured()) return NextResponse.json({ error: "Google is not set up on the server yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)" }, { status: 400 });
  const state = newState();
  const res = NextResponse.redirect(authUrl(state));
  res.cookies.set("g_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}
