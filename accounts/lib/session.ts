// Minimal signed-cookie session for the shared staff password.
// Uses Web Crypto so it works in both the proxy and route handlers.

export const SESSION_COOKIE = "xa_session";
export const SESSION_DAYS = 7;

const enc = new TextEncoder();

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Token format: `<expiresAtMs>.<hmac>` */
export async function createSession(secret: string, now = Date.now()): Promise<string> {
  const exp = String(now + SESSION_DAYS * 86_400_000);
  return `${exp}.${await hmac(secret, exp)}`;
}

export async function verifySession(token: string | undefined, secret: string, now = Date.now()): Promise<boolean> {
  if (!token || !secret) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || Number(exp) < now) return false;
  return safeEqual(sig, await hmac(secret, exp));
}

export async function passwordMatches(input: string, expected: string): Promise<boolean> {
  if (!expected) return false;
  // Compare digests so length differences don't short-circuit.
  return safeEqual(await hmac("pw", input), await hmac("pw", expected));
}

/** Local dev without APP_PASSWORD skips login; production always requires it. */
export function authDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return !env.APP_PASSWORD && env.NODE_ENV !== "production";
}
