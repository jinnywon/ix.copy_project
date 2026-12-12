import { createHmac, timingSafeEqual } from "node:crypto";

// XERO bar key (owner, 25 Oct 2026). The bar runs inside Xero and can't carry the ix sign-in to /accounts/api, so a
// signed-in staff member opens /accounts/bar-key once and the page hands the bar a signed key (email + expiry). The bar
// sends it to /apps/api/remittance-lookup (setup/server/bar-key.ts checks the same signature). The signing key is
// derived from a server secret, so nothing new to store. Same code in setup/server/bar-key.ts — keep them in step.

type Env = Record<string, string | undefined>;
const DAYS = 180;
export const BAR_KEY_DOMAINS = ["timelesscommercial.com.au", "teamforce.net.au", "timelesscleaning.com.au"];

function signingKey(env: Env): Buffer | null {
  const s = env.BAR_KEY_SECRET || env.REMIT_CLIENT_SECRET || env.SESSION_SECRET || "";
  return s ? createHmac("sha256", s).update("xbar-key-v1").digest() : null;
}

const sig = (k: Buffer, body: string) => createHmac("sha256", k).update(body).digest("base64url");

/** A key for this staff email, valid 180 days; null for non-company emails or when no secret is set. */
export function signBarKey(email: string, now = Date.now(), env: Env = process.env): string | null {
  const k = signingKey(env), e = email.trim().toLowerCase();
  if (!k || !BAR_KEY_DOMAINS.some((d) => e.endsWith("@" + d))) return null;
  const body = `${Buffer.from(e).toString("base64url")}.${now + DAYS * 86400_000}`;
  return `${body}.${sig(k, body)}`;
}

/** The staff email in a valid, unexpired key; null otherwise. */
export function verifyBarKey(token: string, now = Date.now(), env: Env = process.env): string | null {
  const k = signingKey(env), m = /^([A-Za-z0-9_-]+)\.(\d{10,16})\.([A-Za-z0-9_-]+)$/.exec(token.trim());
  if (!k || !m || Number(m[2]) < now) return null;
  const want = Buffer.from(sig(k, `${m[1]}.${m[2]}`)), got = Buffer.from(m[3]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const email = Buffer.from(m[1], "base64url").toString();
  return BAR_KEY_DOMAINS.some((d) => email.endsWith("@" + d)) ? email : null;
}
