// Who is calling, and are they Accounts staff?
//
// AUTH_MODE=azure    — deployed behind Azure App Service auth (ix.timelesscommercial.com.au).
//                      Azure signs the user in with Microsoft and injects X-MS-CLIENT-PRINCIPAL-NAME
//                      (the login email); Azure strips any client-supplied copy of that header.
// AUTH_MODE=password — shared staff password (lib/session.ts). No personal identity, so never Accounts.
// Local dev without APP_PASSWORD — DEV_USER_EMAIL (default: treated as Accounts so every screen can be tested).

export interface User {
  email: string;
  isAccounts: boolean;
  canSeeSales: boolean; // Monthly sales tab (blue lock)
  canOneOff: boolean; // Timeless Clean card → Bulk actions (draft one-off invoices)
}

type Env = Record<string, string | undefined>;
type HeaderGetter = { get(name: string): string | null };

export function authMode(env: Env = process.env): "azure" | "password" {
  return env.AUTH_MODE === "azure" ? "azure" : "password";
}

export function accountsEmails(env: Env = process.env): string[] {
  return (env.ACCOUNTS_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Who may see Monthly sales (the tab, its Excel download and the AI's sales figures). Owner, 28 Sep 2026:
 * brian, aiden, hanna and catherine only. SALES_EMAILS (comma-separated) replaces this list when set.
 */
const DEFAULT_SALES_EMAILS = [
  "brian@timelesscommercial.com.au",
  "aiden@timelesscommercial.com.au",
  "hanna@timelesscommercial.com.au",
  "catherine@timelesscommercial.com.au",
];

export function salesEmails(env: Env = process.env): string[] {
  const list = (env.SALES_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : DEFAULT_SALES_EMAILS;
}

/**
 * Who may create Timeless Clean one-off draft invoices (TC card → Bulk actions). Owner, 29 Sep 2026:
 * claire, miae, jenny.j and brian. ONE_OFF_EMAILS (comma-separated) replaces this list when set.
 */
const DEFAULT_ONE_OFF_EMAILS = [
  "claire@timelesscommercial.com.au",
  "miae@timelesscommercial.com.au",
  "jenny.j@timelesscommercial.com.au",
  "jenny.j@timelesscleaning.com.au", // her sign-in (owner, 11 Oct 2026)
  "brian@timelesscommercial.com.au",
];

export function oneOffEmails(env: Env = process.env): string[] {
  const list = (env.ONE_OFF_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : DEFAULT_ONE_OFF_EMAILS;
}

export function azureEmail(headers: HeaderGetter): string {
  return (headers.get("x-ms-client-principal-name") ?? "").trim().toLowerCase();
}

/** Resolve the current user. Returns null when nobody is signed in (azure mode only). */
export function currentUser(headers: HeaderGetter, env: Env = process.env): User | null {
  const allow = accountsEmails(env);
  if (authMode(env) === "azure") {
    const email = azureEmail(headers);
    if (!email) return null;
    return { email, isAccounts: allow.includes(email), canSeeSales: salesEmails(env).includes(email), canOneOff: oneOffEmails(env).includes(email) };
  }
  if (!env.APP_PASSWORD && env.NODE_ENV !== "production") {
    const email = (env.DEV_USER_EMAIL ?? "local-dev").toLowerCase();
    return env.DEV_USER_EMAIL
      ? { email, isAccounts: allow.includes(email), canSeeSales: salesEmails(env).includes(email), canOneOff: oneOffEmails(env).includes(email) }
      : { email, isAccounts: true, canSeeSales: true, canOneOff: true };
  }
  // Shared password: the proxy already checked the cookie; nobody gets Accounts rights.
  return { email: "staff (shared password)", isAccounts: false, canSeeSales: false, canOneOff: false };
}
