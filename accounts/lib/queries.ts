import "server-only";
import type { ReadOrg } from "./orgs";
import { xeroGetAll } from "./xero";
import { cached, cachedAt } from "./read-cache";
import { DAILY_NOON, freshFor } from "./schedule";
import { buildWhere, sydneyToday, toRow, type InvoiceQuery, type XeroInvoice } from "./invoices";

/** Fetch invoices matching the query and shape them into rows (sorted by due date, oldest first). */
export async function loadInvoiceRows(org: ReadOrg, q: InvoiceQuery) {
  const { items, hasMore } = await xeroGetAll<XeroInvoice>(org, "/Invoices", "Invoices", {
    Statuses: q.statuses.join(","),
    where: buildWhere(q),
    // Xero rejects order=DueDate with summaryOnly, so sort after fetching.
    summaryOnly: "true",
  });
  const today = sydneyToday();
  let rows = items.map((inv) => toRow(inv, today));
  if (q.overdueOnly) rows = rows.filter((r) => r.daysOverdue > 0);
  rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return { rows, hasMore, today };
}

/**
 * The tabs' invoice lists from the saved copy (lib/read-cache.ts): read again once the copy is from before the last
 * scheduled time (Mon–Fri 12:00, lib/schedule.ts); Refresh reads now. `at` = when the copy was read. "Overdue only" is filtered from the full list, so both views share one copy.
 */
export async function cachedInvoiceRows(org: ReadOrg, q: InvoiceQuery, force = false) {
  const base = { ...q, overdueOnly: false };
  const key = `${org}:invoices:${JSON.stringify(base)}`;
  const r0 = await cached(key, () => loadInvoiceRows(org, base), { fresh: freshFor(DAILY_NOON), force });
  const r = { ...r0, readAt: cachedAt(key) ?? Date.now() };
  return q.overdueOnly ? { ...r, rows: r.rows.filter((x) => x.daysOverdue > 0) } : r;
}
