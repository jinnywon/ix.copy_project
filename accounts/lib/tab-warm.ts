import "server-only";
import { ORG_CODES, orgCredentials } from "./orgs";
import { parseInvoiceQuery } from "./invoices";
import { DAILY_NOON, freshFor } from "./schedule";
import { cachedInvoiceRows } from "./queries";
import { cached } from "./read-cache";
import { getSalesData } from "./sales-data";

// Keeps the Accounts tabs' first views ready: once Mon–Fri at 12:00 Sydney (owner, 22 Oct 2026; checked every 15 minutes
// by instrumentation.ts) each organisation's unpaid sales invoices (Unpaid invoices + Aged by contact) and the Monthly
// sales default (last month). A read only runs when its copy is from before the last scheduled time (lib/schedule.ts).
export async function warmTabs(): Promise<void> {
  const parsed = parseInvoiceQuery(new URLSearchParams({ status: "AUTHORISED", type: "ACCREC" }));
  if ("error" in parsed) return;
  for (const org of ORG_CODES.filter((o) => orgCredentials(o))) {
    await cachedInvoiceRows(org, parsed.query).catch((err) => console.error(`[warm] ${org}:`, err instanceof Error ? err.message : err));
  }
  await cached("sales:1:0", () => getSalesData(1, false), { fresh: freshFor(DAILY_NOON) }).catch((err) =>
    console.error("[warm] sales:", err instanceof Error ? err.message : err),
  );
}
