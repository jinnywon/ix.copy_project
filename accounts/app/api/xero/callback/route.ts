import { NextResponse, type NextRequest } from "next/server";
import { requireAccounts } from "@/lib/guard";
import { STATE_COOKIE, completeConnect } from "@/lib/oauth";
import { callbackUrl } from "@/lib/redirect";
import { BASE_PATH } from "@/lib/base";

export const dynamic = "force-dynamic";

// GET /api/xero/callback?code=&state= — Xero sends the person back here after they approve access.
export async function GET(request: NextRequest) {
  const guard = await requireAccounts();
  if ("response" in guard) return guard.response;

  const q = request.nextUrl.searchParams;
  const back = (msg: string) => {
    if (msg.startsWith("error")) console.error(`[xero connect] ${guard.user.email}: ${msg}`);
    else console.log(`[xero connect] ${guard.user.email}: ${msg}`);
    const url = new URL(`${BASE_PATH}/`, callbackUrl(request));
    url.searchParams.set("xero", msg);
    const res = NextResponse.redirect(url);
    res.cookies.delete({ name: STATE_COOKIE, path: `${BASE_PATH}/api/xero` });
    return res;
  };

  const expected = request.cookies.get(STATE_COOKIE)?.value;
  if (!expected || q.get("state") !== expected) return back("error: sign-in expired, try Connect again");
  if (q.get("error")) return back(`error: ${q.get("error")}`); // e.g. access_denied when they press Cancel
  const code = q.get("code");
  if (!code) return back("error: no code from Xero");

  try {
    const tenants = await completeConnect(code, callbackUrl(request), guard.user.email);
    return back(`connected: ${tenants.map((t) => t.name).join(", ") || "no organisation selected"}`);
  } catch (err) {
    return back(`error: ${err instanceof Error ? err.message : String(err)}`);
  }
}
