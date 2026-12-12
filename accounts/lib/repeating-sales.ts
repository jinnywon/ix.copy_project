import "server-only";
import { ORG_CODES, orgCredentials } from "./orgs";
import { xeroGetAs } from "./xero";
import { oauthAuths } from "./oauth";
import { timelessCleanGroups, type RepeatingGroup, type XeroRepeating } from "./repeating";

// Organisations connected with "Connect Xero organisation" (e.g. Timeless Clean) have no invoice-based
// monthly sales here: their sales = the current repeating templates (owner's choice, 2026-09-27).

export interface RepeatingSales { name: string; groups: RepeatingGroup[]; error?: string }

const cache = new Map<string, { at: number; data: RepeatingSales }>();
const TTL = 10 * 60_000;

export async function repeatingSales(today: string): Promise<RepeatingSales[]> {
  const custom = new Set(ORG_CODES.map((o) => orgCredentials(o)?.tenantId).filter(Boolean));
  const auths = (await oauthAuths()).filter((a) => !custom.has(a.tenantId));
  return Promise.all(
    auths.map(async (auth): Promise<RepeatingSales> => {
      const hit = cache.get(auth.tenantId);
      if (hit && Date.now() - hit.at < TTL) return hit.data;
      try {
        const data = await xeroGetAs<{ RepeatingInvoices?: XeroRepeating[] }>(auth, "/RepeatingInvoices");
        const rows = data.RepeatingInvoices ?? [];
        const groups = /timeless clean/i.test(auth.label)
          ? timelessCleanGroups(rows, today)
          : timelessCleanGroups(rows, today).slice(0, 1); // other orgs: the total only
        const out = { name: auth.label, groups };
        cache.set(auth.tenantId, { at: Date.now(), data: out });
        return out;
      } catch (err) {
        return { name: auth.label, groups: [], error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
}

