import "server-only";
import { READ_ONLY_ORGS, isReadOnlyOrg, orgCredentials, type OrgCode, type ReadOrg } from "./orgs";

// Xero Custom Connection = OAuth2 client_credentials.
// The body is grant_type=client_credentials ONLY. Scopes are fixed on the
// connection in the Xero developer portal; sending a scope string fails with invalid_scope.
const TOKEN_URL = "https://identity.xero.com/connect/token";
const API_BASE = "https://api.xero.com/api.xro/2.0";

export class XeroError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const tokenCache = new Map<OrgCode, { token: string; expiresAt: number }>();

async function getToken(org: OrgCode): Promise<string> {
  const cached = tokenCache.get(org);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const creds = orgCredentials(org);
  if (!creds) throw new XeroError(`${org}: Xero credentials are not set in the environment`, 503);

  const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
  });
  if (!res.ok) {
    // Never echo the response body verbatim beyond the error code — keep logs clean.
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new XeroError(`${org}: token request failed (${res.status} ${body.error ?? ""})`.trim(), 502);
  }
  const json = (await res.json()) as { access_token: string; expires_in: number };
  tokenCache.set(org, { token: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 });
  return json.access_token;
}

/** How to reach one Xero organisation: a Custom Connection (the 4 main orgs) or an OAuth connection (lib/oauth.ts). */
export interface XeroAuth {
  label: string; // for error messages, e.g. "SOR" or "Timeless Clean"
  tenantId: string;
  token: () => Promise<string>;
  invalidate: () => void; // drop a cached access token after a 401
}

function customAuth(org: OrgCode): XeroAuth {
  const creds = orgCredentials(org);
  if (!creds) throw new XeroError(`${org}: Xero credentials are not set in the environment`, 503);
  return { label: org, tenantId: creds.tenantId, token: () => getToken(org), invalidate: () => tokenCache.delete(org) };
}

/** A limited org's OAuth connection (lib/oauth.ts), found by its organisation name. */
export async function readOnlyAuth(org: keyof typeof READ_ONLY_ORGS): Promise<XeroAuth> {
  const { oauthAuths } = await import("./oauth"); // lazy: oauth.ts imports this module
  const auth = (await oauthAuths()).find((a) => READ_ONLY_ORGS[org].match.test(a.label));
  if (!auth) throw new XeroError(`${READ_ONLY_ORGS[org].name}: not connected — use "+ Connect Xero organisation" on the Repeating tab`, 503);
  return auth;
}

/** Accounting API GET. Read-only orgs (READ_ONLY_ORGS) go through their OAuth connection. */
export async function xeroGet<T>(org: ReadOrg, path: string, params: Record<string, string> = {}): Promise<T> {
  const auth = isReadOnlyOrg(org) ? await readOnlyAuth(org) : customAuth(org);
  return xeroGetFrom<T>(API_BASE, auth, path, params);
}

/** Accounting API GET for any connected organisation. */
export async function xeroGetAs<T>(auth: XeroAuth, path: string, params: Record<string, string> = {}): Promise<T> {
  return xeroGetFrom<T>(API_BASE, auth, path, params);
}

// Daily limit used up (Retry-After over an hour): stop calling that organisation until then (22 Oct 2026).
const blockedUntil = new Map<string, number>();

async function xeroGetFrom<T>(base: string, auth: XeroAuth, path: string, params: Record<string, string>): Promise<T> {
  const org = auth.label;
  const until = blockedUntil.get(org) ?? 0;
  if (until > Date.now()) {
    throw new XeroError(`${org}: Xero daily limit used up — back about ${new Date(until).toLocaleTimeString("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" })} (Sydney)`, 429);
  }
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params)) if (v !== "") url.searchParams.set(k, v);

  const send = async () => {
    // Network hiccups ("fetch failed", resets on large pages) are retried a few times before giving up.
    for (let attempt = 0; ; attempt++) {
      try {
        return await fetch(url, {
          headers: {
            Authorization: `Bearer ${await auth.token()}`,
            "xero-tenant-id": auth.tenantId,
            Accept: "application/json",
          },
          cache: "no-store",
        });
      } catch (err) {
        if (attempt >= 3 || err instanceof XeroError) throw err;
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      }
    }
  };

  let res = await send();
  if (res.status === 401) {
    auth.invalidate(); // token revoked/expired early — retry once with a fresh one
    res = await send();
  }
  // Short waits (concurrency / per-minute limits) are worth sitting out; long ones (daily limit) are not.
  for (let attempt = 0; attempt < 3 && res.status === 429; attempt++) {
    const wait = Number(res.headers.get("retry-after") ?? "2");
    if (!(wait <= 20)) break;
    await new Promise((r) => setTimeout(r, Math.max(wait, 1) * 1000));
    res = await send();
  }
  if (res.status === 429) {
    const wait = res.headers.get("retry-after");
    if (Number(wait) > 3600) {
      blockedUntil.set(org, Date.now() + Number(wait) * 1000);
      console.error(`[xero] ${org}: daily limit used up (${res.headers.get("x-daylimit-remaining") ?? "?"} left) — pausing calls for ${Math.round(Number(wait) / 3600)} h`);
      throw new XeroError(`${org}: Xero daily limit used up — back about ${new Date(Date.now() + Number(wait) * 1000).toLocaleTimeString("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" })} (Sydney)`, 429);
    }
    throw new XeroError(`${org}: Xero rate limit hit, retry in ${wait ?? "?"}s`, 429);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new XeroError(`${org}: Xero ${res.status} ${text.slice(0, 300)}`, res.status >= 500 ? 502 : res.status);
  }
  return (await res.json()) as T;
}

/**
 * POST to the Xero Accounting API. Only call from Accounts-only routes that have shown the user a preview.
 * `idempotencyKey` makes a retried request safe (Xero ignores a repeat with the same key).
 */
export async function xeroPost<T>(
  org: OrgCode,
  path: string,
  body: unknown,
  opts: { params?: Record<string, string>; idempotencyKey?: string } = {},
): Promise<{ status: number; json: T }> {
  const creds = orgCredentials(org);
  if (!creds) throw new XeroError(`${org}: Xero credentials are not set in the environment`, 503);

  const url = new URL(API_BASE + path);
  for (const [k, v] of Object.entries(opts.params ?? {})) url.searchParams.set(k, v);

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await getToken(org)}`,
      "xero-tenant-id": creds.tenantId,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (res.status === 429) throw new XeroError(`${org}: Xero rate limit hit, try again in a minute`, 429);
  const json = (await res.json().catch(() => ({}))) as T;
  // With summarizeErrors=false Xero answers 200 and reports failures per item, so callers inspect `json`.
  if (!res.ok) throw new XeroError(`${org}: Xero ${res.status} ${JSON.stringify(json).slice(0, 300)}`, res.status >= 500 ? 502 : res.status);
  return { status: res.status, json };
}

/**
 * POST through an OAuth connection. The only caller is the Timeless Clean one-off route (draft invoices), which is
 * behind requireOneOff + preview + confirm + audit. Everything else on limited orgs stays read-only.
 */
export async function xeroPostAs<T>(
  auth: XeroAuth,
  path: string,
  body: unknown,
  opts: { params?: Record<string, string>; idempotencyKey?: string } = {},
): Promise<{ status: number; json: T }> {
  const url = new URL(API_BASE + path);
  for (const [k, v] of Object.entries(opts.params ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await auth.token()}`,
      "xero-tenant-id": auth.tenantId,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (res.status === 429) throw new XeroError(`${auth.label}: Xero rate limit hit, try again in a minute`, 429);
  if (res.status === 401 || res.status === 403) {
    throw new XeroError(`${auth.label}: Xero refused the write (${res.status}) — reconnect it on the Repeating tab so it gets the invoice write permission`, 403);
  }
  const json = (await res.json().catch(() => ({}))) as T;
  if (!res.ok) throw new XeroError(`${auth.label}: Xero ${res.status} ${JSON.stringify(json).slice(0, 300)}`, res.status >= 500 ? 502 : res.status);
  return { status: res.status, json };
}

/** GET from the Xero Payroll AU API (payroll.xro/1.0). */
export async function payrollGet<T>(org: OrgCode, path: string, params: Record<string, string> = {}): Promise<T> {
  return xeroGetFrom<T>("https://api.xero.com/payroll.xro/1.0", customAuth(org), path, params);
}

const PAGE_SIZE = 1000;
const MAX_PAGES = 5; // 5,000 records max per request — keeps us well under Xero's 60 calls/min

/** Fetch every page of a paged Xero list endpoint (Invoices, Contacts, ...). */
export async function xeroGetAll<T>(
  org: ReadOrg,
  path: string,
  key: string,
  params: Record<string, string> = {},
  maxPages = MAX_PAGES,
): Promise<{ items: T[]; hasMore: boolean }> {
  const items: T[] = [];
  let hasMore = false;
  for (let page = 1; page <= maxPages; page++) {
    const data = await xeroGet<Record<string, T[]>>(org, path, {
      ...params,
      page: String(page),
      pageSize: String(PAGE_SIZE),
    });
    const batch = data[key] ?? [];
    items.push(...batch);
    hasMore = batch.length === PAGE_SIZE;
    if (!hasMore) break;
  }
  return { items, hasMore };
}

/** Turn a thrown error into a JSON response body + status for route handlers. */
export function errorResponse(err: unknown): { body: { error: string }; status: number } {
  if (err instanceof XeroError) return { body: { error: err.message }, status: err.status };
  console.error(err);
  return { body: { error: "Unexpected server error" }, status: 500 };
}
