import { XeroClient } from "xero-node";
import { storage } from "./storage";
import type { XeroToken } from "@shared/schema";
import crypto from "crypto";

const APP_MODE = (process.env.APP_MODE || "").toUpperCase();
// Xero 는 2026-03-02 이후 만든 앱에 세분화된 스코프만 준다 (accounting.transactions 없음).
// Contact 읽기/쓰기, Invoice·Repeating Invoice 읽기/쓰기, 조직 정보 읽기. XERO_SCOPES 환경변수로 바꿀 수 있다.
const XERO_SCOPES = (process.env.XERO_SCOPES || "openid profile email accounting.contacts accounting.invoices accounting.settings.read offline_access").trim();
const XERO_AUTH_URL = "https://login.xero.com/identity/connect/authorize";
const XERO_TOKEN_URL = "https://identity.xero.com/connect/token";
const XERO_CONNECTIONS_URL = "https://api.xero.com/connections";

export function getRedirectUri(host?: string): string {
  if (host) {
    return `https://${host}/api/xero/callback`;
  }
  // 요청 Host 를 모를 때(클라이언트 초기화 등)만 쓰는 기본값. APP_BASE_URL 예: https://setup.timelesscommercial.com.au
  const base = (process.env.APP_BASE_URL || "").replace(/\/+$/, "");
  if (base) {
    return `${base}/api/xero/callback`;
  }
  return `http://localhost:5000/api/xero/callback`;
}

// Stateless OAuth state — encode mode+redirectUri+nonce in HMAC-signed base64url token.
// nonce links the OAuth callback to the browser session that initiated the flow.
// No in-memory Map needed, survives server restarts.
function signState(payload: object): string {
  const secret = process.env.XERO_CLIENT_SECRET || "fallback-secret";
  const data = JSON.stringify(payload);
  const sig = crypto.createHmac("sha256", secret).update(data).digest("hex");
  return Buffer.from(JSON.stringify({ data, sig })).toString("base64url");
}

function verifyState(state: string): { mode: string; redirectUri: string; nonce?: string } {
  try {
    const { data, sig } = JSON.parse(Buffer.from(state, "base64url").toString());
    const secret = process.env.XERO_CLIENT_SECRET || "fallback-secret";
    const expected = crypto.createHmac("sha256", secret).update(data).digest("hex");
    if (sig !== expected) throw new Error("HMAC mismatch");
    return JSON.parse(data);
  } catch {
    throw new Error("State verification failed - possible CSRF attack");
  }
}

/** Build Xero consent URL. nonce is stored in the browser session before calling this,
 *  then verified in the OAuth callback to bind the flow to the initiating browser. */
export function buildXeroConsentUrl(mode: string, host?: string, nonce?: string): string {
  const clientId = process.env.XERO_CLIENT_ID || "";
  const redirectUri = getRedirectUri(host);
  const state = signState({ mode, redirectUri, nonce });

  const scopeEncoded = XERO_SCOPES.split(" ").map(s => encodeURIComponent(s)).join("%20");
  const url = `${XERO_AUTH_URL}?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scopeEncoded}&state=${state}`;
  console.log(`[xero] Consent URL built for mode=${mode}, clientId: ${clientId.substring(0, 6)}..., redirectUri: ${redirectUri}`);
  return url;
}

export async function exchangeCodeForToken(code: string, state: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  idToken?: string;
  mode: string;
  nonce?: string;
}> {
  const pending = verifyState(state);

  const clientId = process.env.XERO_CLIENT_ID || "";
  const clientSecret = process.env.XERO_CLIENT_SECRET || "";

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: pending.redirectUri,
  });

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  console.log("[xero] Token exchange → redirect_uri:", pending.redirectUri);

  const response = await fetch(XERO_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Authorization": `Basic ${basicAuth}`,
      "User-Agent": "sor-xerosetup/1.0",
      "Accept": "application/json",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error("[xero] Token exchange failed:", response.status);
    console.error("[xero] Token exchange error body:", errorText);
    throw new Error(`Token exchange failed: ${response.status} ${errorText}`);
  }

  const data = await response.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Math.floor(Date.now() / 1000) + (data.expires_in || 1800),
    idToken: data.id_token,
    mode: pending.mode,
    nonce: pending.nonce,   // forwarded for session binding in callback handler
  };
}

export async function getXeroTenants(accessToken: string): Promise<Array<{ tenantId: string; tenantName: string; tenantType: string }>> {
  const response = await fetch(XERO_CONNECTIONS_URL, {
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to get tenants: ${response.status}`);
  }

  const connections = await response.json();
  return connections.map((c: any) => ({
    tenantId: c.tenantId,
    tenantName: c.tenantName,
    tenantType: c.tenantType,
  }));
}

function decodeJwtPayload(token: string): any {
  const parts = token.split(".");
  if (parts.length !== 3) return {};
  const payload = Buffer.from(parts[1], "base64url").toString("utf-8");
  return JSON.parse(payload);
}

let xeroClient: XeroClient | null = null;
let lastClientId: string = "";

export function getXeroClient(): XeroClient {
  const clientId = process.env.XERO_CLIENT_ID || "";
  const clientSecret = process.env.XERO_CLIENT_SECRET || "";
  const redirectUri = getRedirectUri();

  if (!xeroClient || lastClientId !== clientId) {
    lastClientId = clientId;
    xeroClient = new XeroClient({
      clientId,
      clientSecret,
      redirectUris: [redirectUri],
      scopes: XERO_SCOPES.split(" "),
    });
  }
  return xeroClient;
}

// Per-mode refresh locks
const refreshLocks = new Map<string, Promise<XeroToken | null>>();

export async function getValidTokenForMode(mode: string): Promise<XeroToken | null> {
  const token = await storage.getTokenByUserId(mode);
  if (!token) return null;

  const now = Math.floor(Date.now() / 1000);
  const bufferSeconds = 120;

  if (token.expiresAt > now + bufferSeconds) {
    return token;
  }

  let lock = refreshLocks.get(mode);
  if (!lock) {
    const p = refreshTokenFlow(token);
    p.finally(() => refreshLocks.delete(mode));
    refreshLocks.set(mode, p);
    lock = p;
  }
  return lock;
}

// Backward-compat: get first token (for legacy SOR mode)
export async function getValidToken(): Promise<XeroToken | null> {
  const token = await storage.getFirstToken();
  if (!token) return null;

  const now = Math.floor(Date.now() / 1000);
  if (token.expiresAt > now + 120) return token;

  let lock = refreshLocks.get(token.xeroUserId);
  if (!lock) {
    const p = refreshTokenFlow(token);
    p.finally(() => refreshLocks.delete(token.xeroUserId));
    refreshLocks.set(token.xeroUserId, p);
    lock = p;
  }
  return lock;
}

// Keep-alive (owner, 15 Oct 2026): Xero drops a connection whose refresh token is not used for 60 days, so the
// server refreshes every saved connection once a day even when nobody opens /setup or /extra. Same lock as normal use.
const DAY = 24 * 3600;
export async function keepTokensAlive(): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  for (const token of await storage.listTokens()) {
    const lastRefresh = token.expiresAt - 1800; // access tokens last 30 minutes from the refresh
    if (now - lastRefresh < DAY - 3600) continue;
    let lock = refreshLocks.get(token.xeroUserId);
    if (!lock) {
      const p = refreshTokenFlow(token);
      p.finally(() => refreshLocks.delete(token.xeroUserId));
      refreshLocks.set(token.xeroUserId, p);
      lock = p;
    }
    const ok = await lock;
    console.log(`[xero keepalive] ${token.xeroUserId}: ${ok ? "refreshed" : "FAILED - reconnect Xero on /setup if this repeats"}`);
  }
}

async function refreshTokenFlow(token: XeroToken): Promise<XeroToken | null> {
  try {
    const clientId = process.env.XERO_CLIENT_ID || "";
    const clientSecret = process.env.XERO_CLIENT_SECRET || "";
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: token.refreshToken,
    });

    const response = await fetch(XERO_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Authorization": `Basic ${basicAuth}`,
        "User-Agent": "sor-xerosetup/1.0",
        "Accept": "application/json",
      },
      body: body.toString(),
    });

    if (!response.ok) {
      const errBody = await response.text();
      console.error("[xero] Token refresh failed:", response.status);
      console.error("[xero] Token refresh error body:", errBody);
      return null;
    }

    const data = await response.json();

    const updated = await storage.updateToken(token.xeroUserId, {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Math.floor(Date.now() / 1000) + (data.expires_in || 1800),
    });

    return updated || null;
  } catch (error) {
    console.error("Failed to refresh Xero token:", error);
    return null;
  }
}

export function setXeroTokenSet(token: XeroToken) {
  const xero = getXeroClient();
  xero.setTokenSet({
    access_token: token.accessToken,
    refresh_token: token.refreshToken,
    expires_at: token.expiresAt,
    token_type: "Bearer",
    scope: XERO_SCOPES,
  });
}

export { decodeJwtPayload, APP_MODE };
