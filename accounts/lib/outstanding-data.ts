import "server-only";
import path from "node:path";
import { orgCredentials } from "./orgs";
import { xeroGet, xeroGetAll } from "./xero";
import { parseInvoiceQuery, sydneyToday } from "./invoices";
import { loadInvoiceRows } from "./queries";
import { readJson, writeJson } from "./atomic-json";
import { OUT_ORGS, regularMonth, type OutOrg, type OutRow } from "./outstanding";
import { DAILY_NOON, freshFor, lastSlot } from "./schedule";

// Outstanding payments data (app/outstanding). Owner, 2 Oct 2026: it must open as fast as the old dashboard, which
// was a pre-built page. So the server keeps the latest read in memory and on disk (DATA_DIR/outstanding.json),
// answers from it at once, and reads Xero again in the background: every 15 minutes 06:00–20:00 Sydney
// (instrumentation.ts), and whenever someone opens the page and the copy is older than 10 minutes.

export interface OutstandingData {
  updatedAt: string; today: string; shortCodes: Partial<Record<OutOrg, string>>; rows: OutRow[]; errors: string[];
  regularMonth?: string; // YYYY-MM — the last month whose regular invoices have gone out
  invoiced?: Partial<Record<OutOrg, string[]>>; // (old copies) contacts invoiced in regularMonth
  repeating?: Partial<Record<OutOrg, string[]>>; // contacts with a live sales repeating invoice (Terminated rule)
  lastPaid?: Record<string, string>; // "org|contactId" → latest PAID invoice date, for customers owing (Skipped payment)
  lastPaidAt?: Partial<Record<OutOrg, string>>; // when lastPaid was last read from Xero, per organisation
}

const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "outstanding.json");
let memory: OutstandingData | null = null;
let running: Promise<OutstandingData> | null = null;

const emailCache = new Map<OutOrg, { at: number; map: Map<string, string> }>();

/** Every contact's email, a few pages of 1,000 (one call per contact batch would hit Xero's 60 calls a minute). 1 hour cache. */
async function contactEmails(org: OutOrg): Promise<Map<string, string>> {
  const hit = emailCache.get(org);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.map;
  const { items } = await xeroGetAll<{ ContactID: string; EmailAddress?: string }>(org, "/Contacts", "Contacts", {}, 10);
  const map = new Map(items.map((c) => [c.ContactID, (c.EmailAddress ?? "").trim()]));
  emailCache.set(org, { at: Date.now(), map });
  return map;
}

async function readXero(): Promise<OutstandingData> {
  const parsed = parseInvoiceQuery(new URLSearchParams({ status: "AUTHORISED", type: "ACCREC" }));
  if ("error" in parsed) throw new Error(parsed.error);
  const shortCodes: OutstandingData["shortCodes"] = {};
  const errors: string[] = [];
  const today = sydneyToday();
  const month = regularMonth(today);
  const repeating: NonNullable<OutstandingData["repeating"]> = {};
  const lastPaid: Record<string, string> = {};
  const lastPaidAt: NonNullable<OutstandingData["lastPaidAt"]> = {};
  const prev = memory ?? (await readJson(file(), (v): v is OutstandingData => !!v && typeof v === "object" && Array.isArray((v as OutstandingData).rows)));
  const perOrg = await Promise.all(
    OUT_ORGS.filter((o) => orgCredentials(o)).map(async (org): Promise<OutRow[]> => {
      try {
        const [{ rows }, orgInfo] = await Promise.all([
          loadInvoiceRows(org, parsed.query),
          xeroGet<{ Organisations?: { ShortCode?: string }[] }>(org, "/Organisation").catch(() => null),
        ]);
        const sc = orgInfo?.Organisations?.[0]?.ShortCode ?? "";
        if (sc) shortCodes[org] = sc.startsWith("!") ? sc : `!${sc}`;
        // Contacts with a live sales repeating invoice are not terminated (owner, 11 Oct 2026) — one read.
        const rep = await xeroGet<{ RepeatingInvoices?: { Type?: string; Status?: string; Contact?: { ContactID?: string } }[] }>(org, "/RepeatingInvoices");
        repeating[org] = [...new Set((rep.RepeatingInvoices ?? [])
          .filter((r) => (r.Type ?? "ACCREC") === "ACCREC" && r.Status !== "DELETED")
          .map((r) => r.Contact?.ContactID ?? "").filter(Boolean))];
        const emails = await contactEmails(org).catch((err) => {
          errors.push(`${org} emails: ${err instanceof Error ? err.message : String(err)}`);
          // keep the emails of the last good read rather than showing none
          return new Map((prev?.rows ?? []).filter((r) => r.ent === org && r.em).map((r) => [r.cid, r.em] as [string, string]));
        });
        // Latest PAID invoice of each customer who owes, since their oldest unpaid month (owner, 21 Oct 2026: Skipped
        // payment = unpaid month then a paid one). 22 Oct 2026: read every 15 minutes this used up SOR's daily Xero
        // limit (5,000 calls) — now once every 12 hours per organisation; in between the last read is reused.
        const paidAt = prev?.lastPaidAt?.[org];
        if (paidAt && Date.parse(paidAt) >= lastSlot(DAILY_NOON)) {
          lastPaidAt[org] = paidAt;
          for (const [k, v] of Object.entries(prev?.lastPaid ?? {})) if (k.startsWith(`${org}|`)) lastPaid[k] = v;
        } else await readPaid();
        async function readPaid() {
        let failed = false;
        const owing = new Map<string, string>();
        for (const r of rows) if (r.contactId && r.date && (!owing.has(r.contactId) || r.date < owing.get(r.contactId)!)) owing.set(r.contactId, r.date);
        const ids = [...owing.keys()];
        for (let i = 0; i < ids.length; i += 40) {
          const part = ids.slice(i, i + 40);
          const from = part.map((id) => owing.get(id)!).sort()[0];
          try {
            const { items } = await xeroGetAll<{ Contact?: { ContactID?: string }; DateString?: string; Date?: string }>(org, "/Invoices", "Invoices", {
              ContactIDs: part.join(","), Statuses: "PAID", summaryOnly: "true", order: "Date DESC",
              where: `Type=="ACCREC" AND Date>=DateTime(${from.slice(0, 4)},${Number(from.slice(5, 7))},1)`,
            }, 3);
            for (const inv of items) {
              const cid = inv.Contact?.ContactID ?? "", d = (inv.DateString ?? "").slice(0, 10);
              if (cid && d && (!lastPaid[`${org}|${cid}`] || d > lastPaid[`${org}|${cid}`])) lastPaid[`${org}|${cid}`] = d;
            }
          } catch (err) {
            errors.push(`${org} paid invoices: ${err instanceof Error ? err.message : String(err)}`);
            failed = true;
            break;
          }
        }
        if (failed) {
          // keep the previous answers (and try again on the next refresh)
          for (const [k, v] of Object.entries(prev?.lastPaid ?? {})) if (k.startsWith(`${org}|`) && !lastPaid[k]) lastPaid[k] = v;
          if (prev?.lastPaidAt?.[org]) lastPaidAt[org] = prev.lastPaidAt[org];
        } else lastPaidAt[org] = new Date().toISOString();
        }
        return rows.map((r) => ({
          ent: org, contact: r.contact.trim(), cid: r.contactId, em: emails.get(r.contactId) ?? "",
          inv: r.number, id: r.id, ref: r.reference, amount: r.amountDue,
          days: r.daysOverdue > 0 ? r.daysOverdue : null, date: r.date,
        }));
      } catch (err) {
        errors.push(`${org}: ${err instanceof Error ? err.message : String(err)} — showing the last read`);
        // keep this organisation's last good read (22 Oct 2026: a daily-limit Refresh emptied SOR to 0 invoices)
        if (prev?.shortCodes?.[org]) shortCodes[org] = prev.shortCodes[org];
        if (prev?.repeating?.[org]) repeating[org] = prev.repeating[org];
        for (const [k, v] of Object.entries(prev?.lastPaid ?? {})) if (k.startsWith(`${org}|`)) lastPaid[k] = v;
        if (prev?.lastPaidAt?.[org]) lastPaidAt[org] = prev.lastPaidAt[org];
        return (prev?.rows ?? []).filter((r) => r.ent === org);
      }
    }),
  );
  return { updatedAt: new Date().toISOString(), today, shortCodes, rows: perOrg.flat(), errors, regularMonth: month, repeating, lastPaid, lastPaidAt };
}

/** Read Xero now (one read at a time); keeps the previous copy if this read failed for every company. */
export function refreshOutstanding(): Promise<OutstandingData> {
  if (!running) {
    running = (async () => {
      const data = await readXero();
      if (data.rows.length || !memory) {
        memory = data;
        await writeJson(file(), data).catch((err) => console.error("[outstanding] save failed:", err));
      }
      return memory;
    })().finally(() => {
      running = null;
    });
  }
  return running;
}

/** The latest copy at once (memory → disk); a stale or missing copy starts a background read. */
export async function getOutstanding(force = false): Promise<OutstandingData> {
  if (force) return refreshOutstanding();
  if (!memory) memory = await readJson(file(), (v): v is OutstandingData => !!v && typeof v === "object" && Array.isArray((v as OutstandingData).rows));
  if (!memory || !memory.repeating) return refreshOutstanding(); // copies from before the repeating rule (11 Oct 2026)
  // read again only once the copy is from before the last scheduled time (Mon–Fri 12:00) — lib/schedule.ts
  if (Date.now() - Date.parse(memory.updatedAt) > freshFor(DAILY_NOON)) refreshOutstanding().catch((err) => console.error("[outstanding] refresh failed:", err));
  return memory;
}

/** Background job (instrumentation.ts, checked every 15 minutes): read Xero once Mon–Fri at 12:00 Sydney. */
export async function warmOutstanding(): Promise<void> {
  if (!memory) memory = await readJson(file(), (v): v is OutstandingData => !!v && typeof v === "object" && Array.isArray((v as OutstandingData).rows));
  // once Mon–Fri at 12:00 (owner, 22 Oct 2026) — and again while an organisation's read failed (e.g. its Xero daily
  // limit): lib/xero.ts makes no calls until Xero's retry time, so these retries cost nothing until then
  const failed = (memory?.errors ?? []).some((e) => /showing the last read/.test(e));
  if (memory && !failed && Date.parse(memory.updatedAt) >= lastSlot(DAILY_NOON)) return;
  await refreshOutstanding();
}
