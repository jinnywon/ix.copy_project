import "server-only";
import { invalidate } from "./read-cache";
import type { OrgCode } from "./orgs";
import { XeroError, xeroGet, xeroGetAll, xeroPost } from "./xero";
import { buildPlan, type NamedContact, type RenameRule } from "./rename";
import type { AuditResult } from "./audit";

export type RenameScope = "all" | "repeating";

interface XeroContactSummary { ContactID: string; Name?: string }
interface XeroRepeating { Status?: string; Contact?: { ContactID?: string } }

/** Every contact in the org, archived included (Xero names must be unique across both). */
export async function loadAllContacts(org: OrgCode): Promise<NamedContact[]> {
  const { items, hasMore } = await xeroGetAll<XeroContactSummary>(
    org, "/Contacts", "Contacts", { summaryOnly: "true", includeArchived: "true" }, 30,
  );
  if (hasMore) throw new XeroError(`${org}: more than 30,000 contacts — bulk rename not supported`, 400);
  return items.map((c) => ({ id: c.ContactID, name: c.Name ?? "" }));
}

/** ContactIDs used by active (not deleted) repeating invoice templates. */
export async function repeatingContactIds(org: OrgCode): Promise<Set<string>> {
  const data = await xeroGet<{ RepeatingInvoices: XeroRepeating[] }>(org, "/RepeatingInvoices");
  return new Set(
    (data.RepeatingInvoices ?? [])
      .filter((r) => r.Status !== "DELETED" && r.Contact?.ContactID)
      .map((r) => r.Contact!.ContactID!),
  );
}

export async function planRename(org: OrgCode, rule: RenameRule, scope: RenameScope) {
  const [all, repeating] = await Promise.all([
    loadAllContacts(org),
    scope === "repeating" ? repeatingContactIds(org) : Promise.resolve(null),
  ]);
  const candidates = repeating ? all.filter((c) => repeating.has(c.id)) : all;
  return buildPlan(candidates, all, rule);
}

interface XeroSaveResult {
  Contacts?: { ContactID?: string; Name?: string; StatusAttributeString?: string; ValidationErrors?: { Message?: string }[] }[];
}

const CHUNK = 50;

const running = new Set<string>(); // org codes, incl. read-limited ones (TC)

/** One bulk write per org at a time (a double click or two staff at once can't interleave). */
export async function withOrgLock<T>(org: string, fn: () => Promise<T>): Promise<T> {
  if (running.has(org)) throw new XeroError(`${org}: another bulk action is running — try again shortly`, 409);
  running.add(org);
  try {
    return await fn();
  } finally {
    running.delete(org);
    invalidate(`${org}:`); // the tabs read Xero again after a write (lib/read-cache.ts)
  }
}

/** Rename contacts in chunks of 50. Returns one result per requested change. */
export async function applyRenames(
  org: OrgCode,
  changes: { contactId: string; before: string; after: string }[],
  batchId: string,
): Promise<AuditResult[]> {
  const results: AuditResult[] = [];
  for (let i = 0; i < changes.length; i += CHUNK) {
    const chunk = changes.slice(i, i + CHUNK);
    try {
      const { json } = await xeroPost<XeroSaveResult>(
        org,
        "/Contacts",
        { Contacts: chunk.map((c) => ({ ContactID: c.contactId, Name: c.after })) },
        { params: { summarizeErrors: "false" }, idempotencyKey: `${batchId}-${i / CHUNK}` },
      );
      const saved = json.Contacts ?? [];
      chunk.forEach((c, j) => {
        const r = saved[j];
        const ok = r?.StatusAttributeString === "OK" || (!!r && !r.ValidationErrors?.length && r.Name === c.after);
        results.push({ ...c, ok, ...(ok ? {} : { error: r?.ValidationErrors?.map((v) => v.Message).join("; ") || "Xero did not confirm" }) });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      chunk.forEach((c) => results.push({ ...c, ok: false, error: msg }));
    }
  }
  return results;
}
