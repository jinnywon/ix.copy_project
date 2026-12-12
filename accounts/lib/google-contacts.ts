import "server-only";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { readJson, writeJson } from "./atomic-json";
import type { GContact } from "./client-list";

// Google Contacts for the Commercial Client List (owner, 14 Oct 2026: "automatic, no CSV"). READ ONLY
// (scope contacts.readonly). This is Google — the Xero rules (Custom Connection, no OAuth flow) are unchanged.
// One-time "Connect Google" by an Accounts user (timelessclean5000@gmail.com) stores a refresh token on the server:
// DATA_DIR/google-token.json (mode 600). App settings: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (never in code or logs).

const SCOPE = "https://www.googleapis.com/auth/contacts.readonly openid email";
const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "google-token.json");
export const redirectUri = () => process.env.GOOGLE_REDIRECT_URI || "https://ix.timelesscommercial.com.au/accounts/api/google/callback";
export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

interface Stored { refresh_token: string; email: string; connectedAt: string }
const loadToken = () => readJson(file(), (v): v is Stored => !!v && typeof (v as Stored).refresh_token === "string");

export async function googleStatus(): Promise<{ configured: boolean; connected: boolean; email: string }> {
  const t = googleConfigured() ? await loadToken() : null;
  return { configured: googleConfigured(), connected: !!t, email: t?.email ?? "" };
}

export const newState = () => randomBytes(16).toString("hex");

export function authUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function tokenCall(body: Record<string, string>): Promise<{ access_token: string; expires_in: number; refresh_token?: string; id_token?: string }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "", ...body }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google sign-in failed: ${j.error_description ?? j.error ?? res.status}`); // no token values in messages
  return j;
}

/** The callback: swap the one-time code for a refresh token and keep it on the server. */
export async function finishConnect(code: string): Promise<string> {
  const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new Error("Google did not return a refresh token — remove ix's access in your Google account and connect again");
  let email = "";
  try { email = JSON.parse(Buffer.from((t.id_token ?? "").split(".")[1] ?? "", "base64url").toString()).email ?? ""; } catch {}
  await writeJson(file(), { refresh_token: t.refresh_token, email, connectedAt: new Date().toISOString() } satisfies Stored, 0o600);
  cache = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 };
  return email;
}

let cache: { token: string; until: number } | null = null;
async function accessToken(): Promise<string> {
  if (cache && cache.until > Date.now()) return cache.token;
  const s = await loadToken();
  if (!s) throw new Error("Google Contacts is not connected — an Accounts user presses Connect Google on the Client list page");
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: s.refresh_token });
  cache = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 };
  return t.access_token;
}

async function people<T>(url: string): Promise<T> {
  const res = await fetch(`https://people.googleapis.com/v1/${url}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Contacts: ${j.error?.message ?? res.status}`);
  return j as T;
}

interface Group { resourceName: string; name?: string; formattedName?: string; groupType?: string; memberCount?: number }
interface Person {
  names?: { givenName?: string; familyName?: string; displayName?: string }[];
  organizations?: { name?: string }[];
  emailAddresses?: { value?: string; type?: string; formattedType?: string }[];
}

/** Just the address: no spaces, no-break spaces or junk around it (" a@b.com.au .au" → "a@b.com.au"). */
const cleanEmail = (s: string) => (/[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[a-z]{2,}/i.exec(s.replace(/ /g, " "))?.[0] ?? s.trim());

/** The user's labels (not Google's system groups). */
export async function labels(): Promise<Group[]> {
  const j = await people<{ contactGroups?: Group[] }>("contactGroups?pageSize=1000");
  return (j.contactGroups ?? []).filter((g) => g.groupType === "USER_CONTACT_GROUP");
}

/** Labels for a company: names starting with its code (TCCS; TPM; SOR, SOR S1…S6; TF). */
export const labelsFor = (all: Group[], org: string) =>
  all.filter((g) => new RegExp(`^\\s*${org}\\b`, "i").test(g.formattedName ?? g.name ?? ""));

/** Contacts of the company's labels, as the CSV export would give them (first name = client, organisation = address). */
export async function contactsFor(org: string): Promise<{ contacts: GContact[]; labels: string[] }> {
  const groups = labelsFor(await labels(), org);
  const ids = new Set<string>();
  for (const g of groups) {
    const j = await people<{ memberResourceNames?: string[] }>(`${g.resourceName}?maxMembers=5000`);
    for (const id of j.memberResourceNames ?? []) ids.add(id);
  }
  const all = [...ids];
  const contacts: GContact[] = [];
  for (let i = 0; i < all.length; i += 200) {
    const q = all.slice(i, i + 200).map((r) => `resourceNames=${encodeURIComponent(r)}`).join("&");
    const j = await people<{ responses?: { person?: Person }[] }>(`people:batchGet?${q}&personFields=names,organizations,emailAddresses`);
    for (const r of j.responses ?? []) {
      const p = r.person;
      const e = p?.emailAddresses?.find((x) => x.value);
      if (!p || !e?.value) continue;
      const n = p.names?.[0];
      contacts.push({
        name: [n?.givenName ?? "", n?.familyName ?? ""].join(" ").trim() || n?.displayName || "",
        org: p.organizations?.[0]?.name ?? "",
        email: cleanEmail(e.value),
        label: e.type ?? e.formattedType ?? "",
      });
    }
  }
  return { contacts, labels: groups.map((g) => g.formattedName ?? g.name ?? "") };
}
