import "server-only";
import { randomUUID } from "node:crypto";
import { readJson, writeJson } from "./atomic-json";
import path from "node:path";
import { XeroError, type XeroAuth } from "./xero";

// Extra Xero organisations connected through a normal OAuth web app ("Connect to Xero") instead of a
// paid Custom Connection. Xero's Starter developer tier is free for up to 5 connections.
// Needs XERO_OAUTH_CLIENT_ID / XERO_OAUTH_CLIENT_SECRET (a *Web app* in developer.xero.com) and the
// redirect URI  <site>/accounts/api/xero/callback  registered on that app.
//
// Tokens live in DATA_DIR/oauth-tokens.json (server only, git-ignored). Xero rotates the refresh token on
// every refresh, and an unused refresh token expires after 60 days — then Accounts just reconnects.

const AUTHORIZE_URL = "https://login.xero.com/identity/connect/authorize";
const TOKEN_URL = "https://identity.xero.com/connect/token";
const CONNECTIONS_URL = "https://api.xero.com/connections";
export const STATE_COOKIE = "xa_oauth_state";
// Repeating invoices and the Timeless Clean card read under the invoices scope; contacts for its Contacts tab; invoice
// WRITE only for its one-off draft invoices (owner, 29 Sep 2026 — lib/one-off.ts, requireOneOff).
// offline_access = refresh tokens. A change here needs the org to be connected again.
export const OAUTH_SCOPES = "offline_access accounting.invoices accounting.contacts.read";

export interface OAuthTenant { tenantId: string; name: string; connectionId: string }
interface Grant {
  id: string;
  refreshToken: string;
  accessToken: string;
  expiresAt: number;
  tenants: OAuthTenant[];
  connectedBy: string;
  connectedAt: string;
}
interface Store { grants: Grant[] }

export function oauthConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!(env.XERO_OAUTH_CLIENT_ID && env.XERO_OAUTH_CLIENT_SECRET);
}

const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "oauth-tokens.json");

const isStore = (v: unknown): v is Store => !!v && typeof v === "object" && Array.isArray((v as Store).grants);

async function load(): Promise<Store> {
  return (await readJson(file(), isStore)) ?? { grants: [] };
}

// Writes go through one promise chain so two requests never interleave file writes. A failed write must not block
// the ones after it (29 Sep 2026: one failed rename made every later save — even reconnecting — fail).
let writing: Promise<void> = Promise.resolve();
function save(store: Store): Promise<void> {
  const next = writing.catch(() => {}).then(() => writeJson(file(), store, 0o600));
  writing = next;
  return next;
}

async function tokenRequest(body: Record<string, string>) {
  const id = process.env.XERO_OAUTH_CLIENT_ID ?? "";
  const secret = process.env.XERO_OAUTH_CLIENT_SECRET ?? "";
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body).toString(),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string; refresh_token?: string; expires_in?: number; error?: string;
  };
  if (!res.ok || !json.access_token || !json.refresh_token) {
    throw new XeroError(`Xero sign-in failed (${res.status} ${json.error ?? ""})`.trim(), res.status === 400 ? 401 : 502);
  }
  return { accessToken: json.access_token, refreshToken: json.refresh_token, expiresAt: Date.now() + (json.expires_in ?? 1800) * 1000 };
}

export function authorizeUrl(redirectUri: string, state: string): string {
  const u = new URL(AUTHORIZE_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", process.env.XERO_OAUTH_CLIENT_ID ?? "");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("scope", OAUTH_SCOPES);
  u.searchParams.set("state", state);
  return u.toString();
}

/** Finish "Connect to Xero": swap the code for tokens and remember which organisations were granted. */
export async function completeConnect(code: string, redirectUri: string, user: string): Promise<OAuthTenant[]> {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
  const res = await fetch(CONNECTIONS_URL, { headers: { Authorization: `Bearer ${t.accessToken}` }, cache: "no-store" });
  const conns = (await res.json().catch(() => [])) as { id: string; tenantId: string; tenantName?: string; tenantType?: string }[];
  const tenants = (Array.isArray(conns) ? conns : [])
    .filter((c) => c.tenantType === "ORGANISATION")
    .map((c) => ({ tenantId: c.tenantId, name: c.tenantName ?? c.tenantId, connectionId: c.id }));

  const store = await load();
  const ids = new Set(tenants.map((x) => x.tenantId));
  // A re-connect of the same organisation replaces its old grant.
  store.grants = store.grants
    .map((g) => ({ ...g, tenants: g.tenants.filter((x) => !ids.has(x.tenantId)) }))
    .filter((g) => g.tenants.length > 0);
  store.grants.push({ id: randomUUID(), ...t, tenants, connectedBy: user, connectedAt: new Date().toISOString() });
  await save(store);
  return tenants;
}

export async function listTenants(): Promise<(OAuthTenant & { connectedBy: string; connectedAt: string })[]> {
  const store = await load();
  return store.grants.flatMap((g) => g.tenants.map((t) => ({ ...t, connectedBy: g.connectedBy, connectedAt: g.connectedAt })));
}

const refreshing = new Map<string, Promise<string>>();

async function accessTokenFor(grantId: string): Promise<string> {
  const store = await load();
  const g = store.grants.find((x) => x.id === grantId);
  if (!g) throw new XeroError("This Xero organisation is no longer connected", 401);
  if (g.expiresAt > Date.now() + 60_000) return g.accessToken;

  // One refresh per grant at a time — a second concurrent refresh would use an already-rotated token.
  let p = refreshing.get(grantId);
  if (!p) {
    p = (async () => {
      const fresh = await load();
      const cur = fresh.grants.find((x) => x.id === grantId);
      if (!cur) throw new XeroError("This Xero organisation is no longer connected", 401);
      if (cur.expiresAt > Date.now() + 60_000) return cur.accessToken;
      let t;
      try {
        t = await tokenRequest({ grant_type: "refresh_token", refresh_token: cur.refreshToken });
      } catch (err) {
        throw new XeroError(
          `${cur.tenants.map((x) => x.name).join(", ")}: Xero connection expired — reconnect it (Repeating tab)`,
          err instanceof XeroError ? err.status : 502,
        );
      }
      Object.assign(cur, t);
      await save(fresh);
      return t.accessToken;
    })().finally(() => refreshing.delete(grantId));
    refreshing.set(grantId, p);
  }
  return p;
}

/** XeroAuth for every OAuth-connected organisation. */
export async function oauthAuths(): Promise<XeroAuth[]> {
  const store = await load();
  return store.grants.flatMap((g) =>
    g.tenants.map((t) => ({
      label: t.name,
      tenantId: t.tenantId,
      token: () => accessTokenFor(g.id),
      invalidate: () => {}, // the stored expiry decides; a 401 after refresh means the grant was revoked
    })),
  );
}

/** Remove an organisation: tell Xero to drop the connection, then forget it locally. */
export async function disconnect(tenantId: string): Promise<boolean> {
  const store = await load();
  const g = store.grants.find((x) => x.tenants.some((t) => t.tenantId === tenantId));
  if (!g) return false;
  const t = g.tenants.find((x) => x.tenantId === tenantId)!;
  try {
    const token = await accessTokenFor(g.id);
    await fetch(`${CONNECTIONS_URL}/${t.connectionId}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  } catch {
    // Already expired/revoked on Xero's side — still forget it here.
  }
  const fresh = await load();
  fresh.grants = fresh.grants
    .map((x) => ({ ...x, tenants: x.tenants.filter((y) => y.tenantId !== tenantId) }))
    .filter((x) => x.tenants.length > 0);
  await save(fresh);
  return true;
}
