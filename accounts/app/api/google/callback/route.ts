import { NextResponse, type NextRequest } from "next/server";
import { requireAccounts } from "@/lib/guard";
import { finishConnect, redirectUri } from "@/lib/google-contacts";

export const dynamic = "force-dynamic";

// GET /api/google/callback — Google sends the browser back here after "Allow"; the code becomes a refresh token kept
// on the server (lib/google-contacts.ts). Then back to the Client list page.
export async function GET(request: NextRequest) {
  const guard = await requireAccounts();
  if ("response" in guard) return guard.response;
  const back = (q: string) => NextResponse.redirect(`${new URL(redirectUri()).origin}/accounts/client-list?${q}`);
  const p = request.nextUrl.searchParams;
  const state = request.cookies.get("g_state")?.value;
  if (p.get("error")) return back(`google=${encodeURIComponent(p.get("error") ?? "denied")}`);
  if (!state || state !== p.get("state") || !p.get("code")) return back("google=bad-state");
  try {
    const email = await finishConnect(p.get("code")!);
    const res = back(`google=connected&as=${encodeURIComponent(email)}`);
    res.cookies.delete("g_state");
    return res;
  } catch (err) {
    console.error("[google] connect failed:", err instanceof Error ? err.message : err);
    return back("google=failed");
  }
}
