import { NextResponse } from "next/server";
import { ORG_CODES, ORG_NAMES, orgCredentials } from "@/lib/orgs";
import { xeroGet, xeroGetAs } from "@/lib/xero";
import { sydneyToday } from "@/lib/invoices";
import { summarise, type RepeatingSummary, type XeroRepeating } from "@/lib/repeating";
import { oauthAuths, oauthConfigured } from "@/lib/oauth";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface Row { key: string; name: string; source: "custom" | "oauth"; summary?: RepeatingSummary; error?: string }

const cache = new Map<string, { at: number; row: Row }>();
const TTL = 10 * 60_000;

// GET /api/repeating[?fresh=1] — active repeating sales invoices per organisation: count, one-run total, monthly equivalent.
// Covers the 4 Custom Connection orgs plus any org connected with "Connect Xero organisation" (lib/oauth.ts).
export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  const today = sydneyToday();

  const jobs: { key: string; name: string; source: Row["source"]; fetch: () => Promise<{ RepeatingInvoices?: XeroRepeating[] }> }[] = [];
  const seen = new Set<string>();
  for (const org of ORG_CODES) {
    const creds = orgCredentials(org);
    if (!creds) continue;
    seen.add(creds.tenantId);
    jobs.push({ key: org, name: `${org} — ${ORG_NAMES[org]}`, source: "custom", fetch: () => xeroGet(org, "/RepeatingInvoices") });
  }
  for (const auth of await oauthAuths()) {
    if (seen.has(auth.tenantId)) continue; // already covered by a Custom Connection
    seen.add(auth.tenantId);
    jobs.push({ key: auth.tenantId, name: auth.label, source: "oauth", fetch: () => xeroGetAs(auth, "/RepeatingInvoices") });
  }

  // One organisation failing (e.g. an expired connection) must not hide the others.
  const rows = await Promise.all(
    jobs.map(async (j): Promise<Row> => {
      const hit = cache.get(j.key);
      if (!fresh && hit && Date.now() - hit.at < TTL) return hit.row;
      try {
        const data = await j.fetch();
        const row: Row = { key: j.key, name: j.name, source: j.source, summary: summarise(data.RepeatingInvoices ?? [], today) };
        cache.set(j.key, { at: Date.now(), row });
        return row;
      } catch (err) {
        return { key: j.key, name: j.name, source: j.source, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
  return NextResponse.json({ today, oauthConfigured: oauthConfigured(), rows });
}
