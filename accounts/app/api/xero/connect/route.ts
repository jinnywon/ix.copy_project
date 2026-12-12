import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { requireAccounts } from "@/lib/guard";
import { STATE_COOKIE, authorizeUrl, oauthConfigured } from "@/lib/oauth";
import { callbackUrl } from "@/lib/redirect";
import { BASE_PATH } from "@/lib/base";

export const dynamic = "force-dynamic";

// GET /api/xero/connect — start "Connect to Xero" for an extra organisation (Accounts only).
export async function GET(request: Request) {
  const guard = await requireAccounts();
  if ("response" in guard) {
    console.error(`[xero connect] refused: ${guard.response.status}`);
    return guard.response;
  }
  console.log(`[xero connect] start by ${guard.user.email} → ${callbackUrl(request)}`);
  if (!oauthConfigured()) {
    console.error("[xero connect] XERO_OAUTH_CLIENT_ID / SECRET missing");
    return NextResponse.json({ error: "XERO_OAUTH_CLIENT_ID / XERO_OAUTH_CLIENT_SECRET are not set" }, { status: 503 });
  }

  const state = randomBytes(24).toString("hex");
  const res = NextResponse.redirect(authorizeUrl(callbackUrl(request), state));
  res.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // sent on Xero's top-level redirect back to us
    path: `${BASE_PATH}/api/xero`,
    maxAge: 600,
  });
  return res;
}
