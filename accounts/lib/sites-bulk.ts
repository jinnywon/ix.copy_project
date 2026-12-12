import "server-only";
import type { OrgCode } from "./orgs";
import { xeroPost } from "./xero";
import { loadAllContacts, repeatingContactIds } from "./contacts-bulk";
import { DISCOUNT_STYLES, isDiscountTotalError, parseSites, repeatingPayload, type NewSiteOptions, type SiteDraft } from "./new-sites";
import type { AuditResult } from "./audit";

// Create one contact + one repeating invoice per pasted site (lib/new-sites.ts). Accounts only; the route shows a
// preview first and re-checks everything on confirm. An existing contact is never changed: if it has no repeating
// invoice yet (e.g. a run where only the contacts got made) it is reused for the repeating invoice; otherwise blocked.

export interface SitePlan extends SiteDraft {
  status: "ok" | "exists" | "duplicate" | "invalid";
  note: string;
  monthly: number; // before discount
  contactId?: string; // set when an existing contact (without a repeating invoice) is reused
}

const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export async function planSites(org: OrgCode, text: string): Promise<SitePlan[]> {
  const drafts = parseSites(text);
  const [contacts, withRepeating] = await Promise.all([loadAllContacts(org), repeatingContactIds(org)]);
  const existing = new Map(contacts.map((c) => [key(c.name), c.id]));
  const seen = new Map<string, number>();
  for (const d of drafts) seen.set(key(d.name), (seen.get(key(d.name)) ?? 0) + 1);
  return drafts.map((d) => {
    const monthly = Math.round(d.lines.reduce((s, l) => s + l.unitAmount, 0) * 100) / 100;
    if (d.problems.length) return { ...d, monthly, status: "invalid", note: d.problems.join(" · ") };
    if ((seen.get(key(d.name)) ?? 0) > 1) return { ...d, monthly, status: "duplicate", note: "Same name pasted twice" };
    const id = existing.get(key(d.name));
    if (id && withRepeating.has(id)) return { ...d, monthly, status: "exists", note: "Already in Xero with a repeating invoice" };
    if (id) return { ...d, monthly, contactId: id, status: "ok", note: "Contact already in Xero — only the repeating invoice will be made" };
    return { ...d, monthly, status: "ok", note: "" };
  });
}

interface SavedContact { ContactID?: string; Name?: string; StatusAttributeString?: string; ValidationErrors?: { Message?: string }[] }
interface SavedRepeating { RepeatingInvoiceID?: string; SubTotal?: number; StatusAttributeString?: string; ValidationErrors?: { Message?: string }[] }
const errs = (x?: { ValidationErrors?: { Message?: string }[] }) => x?.ValidationErrors?.map((v) => v.Message).filter(Boolean).join("; ");

/** Contacts first (one call), then their repeating invoices (one call). One result per site. */
export async function createSites(org: OrgCode, sites: SitePlan[], o: NewSiteOptions, batchId: string): Promise<AuditResult[]> {
  const results: AuditResult[] = sites.map((s) => ({ contactId: s.contactId ?? "", before: "", after: s.name, ok: false }));

  const toCreate = sites.map((s, i) => ({ s, i })).filter(({ s }) => !s.contactId);
  if (toCreate.length) {
    try {
      const { json } = await xeroPost<{ Contacts?: SavedContact[] }>(
        org,
        "/Contacts",
        { Contacts: toCreate.map(({ s }) => ({ Name: s.name, EmailAddress: o.email })) },
        { params: { summarizeErrors: "false" }, idempotencyKey: `${batchId}-contacts` },
      );
      toCreate.forEach(({ i }, j) => {
        const c = json.Contacts?.[j];
        if (c?.ContactID && !errs(c)) {
          results[i].contactId = c.ContactID;
          results[i].contactCreated = true;
        } else {
          results[i].error = `Contact not created: ${errs(c) || "Xero did not confirm"}`;
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toCreate.forEach(({ i }) => (results[i].error = `Contact not created: ${msg}`));
    }
  }

  const kept = (i: number) => (results[i].contactCreated ? "Contact created" : "Contact kept");
  // Try each discount style in turn for the sites Xero rejected over the line total (a rejected item creates nothing).
  let todo = sites.map((s, i) => ({ s, i })).filter(({ i }) => results[i].contactId);
  for (const style of DISCOUNT_STYLES) {
    if (!todo.length) break;
    const retry: typeof todo = [];
    try {
      const { json } = await xeroPost<{ RepeatingInvoices?: SavedRepeating[] }>(
        org,
        "/RepeatingInvoices",
        { RepeatingInvoices: todo.map(({ s, i }) => repeatingPayload(results[i].contactId, s, o, style)) },
        { params: { summarizeErrors: "false" }, idempotencyKey: `${batchId}-repeating-${style}` },
      );
      const wrongTotal: string[] = [];
      todo.forEach((t, j) => {
        const r = json.RepeatingInvoices?.[j];
        let e = errs(r);
        // Accepted but with the discount lost → remove it at once and try the next style.
        const expected = t.s.lines.reduce((sum, l) => sum + Math.round(l.unitAmount * (1 - o.discountRate / 100) * 100) / 100, 0);
        if (r?.RepeatingInvoiceID && !e && typeof r.SubTotal === "number" && Math.abs(r.SubTotal - expected) > 0.01) {
          wrongTotal.push(r.RepeatingInvoiceID);
          e = `line total: Xero saved subtotal ${r.SubTotal} instead of ${expected.toFixed(2)} (removed again)`;
        }
        if (r?.RepeatingInvoiceID && !e) {
          results[t.i].repeatingInvoiceId = r.RepeatingInvoiceID;
          results[t.i].ok = true;
          results[t.i].error = undefined;
          results[t.i].before = `discount sent as "${style}"`;
        } else {
          results[t.i].error = `${kept(t.i)}, repeating invoice not: ${e || "Xero did not confirm"}`;
          if (e && isDiscountTotalError(e)) retry.push(t);
        }
      });
      if (wrongTotal.length) {
        await xeroPost(
          org,
          "/RepeatingInvoices",
          { RepeatingInvoices: wrongTotal.map((id) => ({ RepeatingInvoiceID: id, Status: "DELETED" })) },
          { params: { summarizeErrors: "false" }, idempotencyKey: `${batchId}-undo-${style}` },
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      todo.forEach(({ i }) => { if (!results[i].ok) results[i].error = `${kept(i)}, repeating invoice not: ${msg}`; });
    }
    todo = retry;
  }
  return results;
}

/** Undo a create-sites batch: delete its repeating invoices, then archive the contacts it created. */
export async function undoSites(org: OrgCode, done: AuditResult[], batchId: string): Promise<AuditResult[]> {
  const results: AuditResult[] = done.map((r) => ({ contactId: r.contactId, before: r.after, after: "(removed)", ok: true }));

  const withRepeating = done.map((r, i) => ({ r, i })).filter(({ r }) => r.repeatingInvoiceId);
  if (withRepeating.length) {
    try {
      const { json } = await xeroPost<{ RepeatingInvoices?: SavedRepeating[] }>(
        org,
        "/RepeatingInvoices",
        { RepeatingInvoices: withRepeating.map(({ r }) => ({ RepeatingInvoiceID: r.repeatingInvoiceId, Status: "DELETED" })) },
        { params: { summarizeErrors: "false" }, idempotencyKey: `${batchId}-repeating` },
      );
      withRepeating.forEach(({ i }, j) => {
        const e = errs(json.RepeatingInvoices?.[j]);
        if (e || !json.RepeatingInvoices?.[j]) {
          results[i].ok = false;
          results[i].error = `Repeating invoice not deleted: ${e || "Xero did not confirm"}`;
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      withRepeating.forEach(({ i }) => { results[i].ok = false; results[i].error = `Repeating invoice not deleted: ${msg}`; });
    }
  }

  // Archive only contacts this batch created, only once their repeating invoice is gone, and never one that another
  // run has since given a repeating invoice (a retry reuses contacts from a run whose invoices failed).
  const stillUsed = await repeatingContactIds(org);
  done.forEach((r, i) => {
    if (r.contactCreated && results[i].ok && stillUsed.has(r.contactId)) {
      results[i].after = "(contact kept — it has a repeating invoice from another run)";
    }
  });
  const toArchive = done
    .map((r, i) => ({ r, i }))
    .filter(({ r, i }) => r.contactCreated && r.contactId && results[i].ok && !stillUsed.has(r.contactId));
  if (toArchive.length) {
    try {
      const { json } = await xeroPost<{ Contacts?: SavedContact[] }>(
        org,
        "/Contacts",
        { Contacts: toArchive.map(({ r }) => ({ ContactID: r.contactId, ContactStatus: "ARCHIVED" })) },
        { params: { summarizeErrors: "false" }, idempotencyKey: `${batchId}-contacts` },
      );
      toArchive.forEach(({ i }, j) => {
        const e = errs(json.Contacts?.[j]);
        if (e || !json.Contacts?.[j]) {
          results[i].ok = false;
          results[i].error = `Contact not archived: ${e || "Xero did not confirm"}`;
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toArchive.forEach(({ i }) => { results[i].ok = false; results[i].error = `Contact not archived: ${msg}`; });
    }
  }
  return results;
}
