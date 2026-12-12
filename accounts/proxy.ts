import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, authDisabled, verifySession } from "./lib/session";
import { authMode, azureEmail } from "./lib/identity";
import { BASE_PATH } from "./lib/base";

export async function proxy(request: NextRequest) {
  const isApi = request.nextUrl.pathname.startsWith("/api/");

  // Writes must come from this site's own pages (blocks cross-site form posts).
  if (request.method !== "GET" && request.method !== "HEAD") {
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (!origin || new URL(origin).host !== host) {
      return NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 });
    }
  }

  if (authMode() === "azure") {
    if (azureEmail(request.headers)) return NextResponse.next();
    return NextResponse.json({ error: "Not signed in (Microsoft)" }, { status: 401 });
  }

  if (authDisabled()) return NextResponse.next();

  const ok = await verifySession(request.cookies.get(SESSION_COOKIE)?.value, process.env.SESSION_SECRET ?? "");
  if (ok) return NextResponse.next();

  if (isApi) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.redirect(new URL(`${BASE_PATH}/login`, request.url));
}

export const config = {
  // Everything except the login screen/endpoint and Next.js static assets.
  matcher: ["/((?!login|api/login|_next/static|_next/image|favicon.ico).*)"],
};
