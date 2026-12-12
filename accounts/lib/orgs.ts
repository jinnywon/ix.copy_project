// Four Xero organisations, each reached through its own Custom Connection.
// Only env var NAMES live here — values come from .env / host settings.

export const ORG_CODES = ["SOR", "TCCS", "TPM", "TF"] as const;
export type OrgCode = (typeof ORG_CODES)[number];

export const ORG_NAMES: Record<OrgCode, string> = {
  SOR: "SOR Services Pty Ltd",
  TCCS: "Timeless Commercial Clean Sydney Pty Ltd",
  TPM: "Timeless Property Maintenance Pty Ltd",
  TF: "TeamForce Sydney Pty Ltd",
};

/**
 * Organisations the app may only READ, reached through "Connect Xero organisation" (lib/oauth.ts), matched by name.
 * Owner, 29 Sep 2026: Timeless Clean — its own card with the Repeating and Contacts tabs only.
 * They never get a Custom Connection, so xeroPost (OrgCode only) cannot write to them.
 */
export const READ_ONLY_ORGS = {
  TC: { name: "Timeless Clean (Home Work only)", match: /timeless clean/i },
} as const;
export type ReadOnlyOrg = keyof typeof READ_ONLY_ORGS;
/** Any organisation the read routes accept. */
export type ReadOrg = OrgCode | ReadOnlyOrg;

export function isReadOnlyOrg(org: string): org is ReadOnlyOrg {
  return Object.prototype.hasOwnProperty.call(READ_ONLY_ORGS, org);
}

/** For read-only routes (contacts, invoices, aged, repeating list): the 4 orgs plus READ_ONLY_ORGS. */
export function parseReadOrg(value: string | null | undefined): ReadOrg | null {
  const code = (value ?? "").toUpperCase();
  return parseOrg(code) ?? (isReadOnlyOrg(code) ? code : null);
}

/** The organisation from its name as Xero shows it ("SOR Services Pty Ltd", or the start of it). */
export function orgFromName(name: string): ReadOrg | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  for (const c of ORG_CODES) if (ORG_NAMES[c].toLowerCase() === n || n.startsWith(ORG_NAMES[c].toLowerCase().slice(0, 18))) return c;
  for (const [c, o] of Object.entries(READ_ONLY_ORGS)) if (o.match.test(name)) return c as ReadOrg;
  return null;
}

export function parseOrg(value: string | null | undefined): OrgCode | null {
  const code = (value ?? "").toUpperCase();
  return (ORG_CODES as readonly string[]).includes(code) ? (code as OrgCode) : null;
}

export interface OrgCredentials {
  clientId: string;
  clientSecret: string;
  tenantId: string;
}

export function orgCredentials(
  org: OrgCode,
  env: Record<string, string | undefined> = process.env,
): OrgCredentials | null {
  const clientId = env[`XERO_${org}_CLIENT_ID`]?.trim();
  const clientSecret = env[`XERO_${org}_CLIENT_SECRET`]?.trim();
  const tenantId = env[`XERO_${org}_TENANT_ID`]?.trim();
  if (!clientId || !clientSecret || !tenantId) return null;
  return { clientId, clientSecret, tenantId };
}
