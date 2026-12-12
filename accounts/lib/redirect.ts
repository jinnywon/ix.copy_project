import "server-only";
import { BASE_PATH } from "./base";

/** Public URL of the OAuth callback, as the browser sees this site (ix is behind a proxy). */
export function callbackUrl(request: Request): string {
  if (process.env.XERO_OAUTH_REDIRECT_URI) return process.env.XERO_OAUTH_REDIRECT_URI;
  const h = request.headers;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto")?.split(",")[0] ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}${BASE_PATH}/api/xero/callback`;
}
