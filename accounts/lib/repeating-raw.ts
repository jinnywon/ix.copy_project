import "server-only";
import { xeroGet } from "./xero";
import { cached, cachedAt } from "./read-cache";
import { ORG_CODES, orgCredentials, type ReadOrg } from "./orgs";
import { type RepTemplate } from "./rep-check";
import { REVIEW_HOURS, REVIEW_EVERY_DAY, freshFor, lastSlot } from "./schedule";

const key = (org: ReadOrg) => `${org}:repeating-raw`;

/** Invoice Review reads five organisations: the four plus Timeless Clean (TC, owner 17 Nov 2026). */
export const REVIEW_ORGS: ReadOrg[] = [...ORG_CODES, "TC"];
const connected = (org: ReadOrg) => org === "TC" || !!orgCredentials(org);

/** Invoice Review's copy is read every day at 12:00 Sydney (owner, 17 Nov 2026); in between it is used as is. */
const reviewMaxAge = () => freshFor(REVIEW_HOURS, Date.now(), REVIEW_EVERY_DAY);

/**
 * Every repeating invoice of one organisation, as Xero sends it (one call, no paging). One saved copy shared by
 * Repeating check (fresh for 10 minutes) and Invoice Review (every day 12:00). `fresh` = age after which a view reads again.
 */
export async function repeatingRaw(org: ReadOrg, { force = false, fresh = 10 * 60_000 } = {}): Promise<{ list: RepTemplate[]; at: number }> {
  const list = await cached(key(org), async () => {
    const d = await xeroGet<{ RepeatingInvoices?: RepTemplate[] }>(org, "/RepeatingInvoices");
    return d.RepeatingInvoices ?? [];
  }, { fresh, force });
  return { list, at: cachedAt(key(org)) ?? Date.now() };
}

/** Invoice Review: the saved copy if it is from the last 12:00 read or later, else read Xero now. */
export async function repeatingForReview(org: ReadOrg, force = false) {
  const r = await repeatingRaw(org, { force, fresh: reviewMaxAge() });
  return Date.now() - r.at > reviewMaxAge() ? repeatingRaw(org, { force: true }) : r;
}

/**
 * Invoice Review's scheduled read: every day at 12:00 Sydney (instrumentation.ts checks every 15 minutes) the five
 * organisations are read again; in between the page uses the last read.
 */
export async function warmRepeating(): Promise<void> {
  for (const org of REVIEW_ORGS.filter(connected)) {
    const at = cachedAt(key(org));
    if (at !== null && at >= lastSlot(REVIEW_HOURS, Date.now(), REVIEW_EVERY_DAY)) continue;
    await repeatingRaw(org, { force: true }).catch((err) => console.error(`[warm] repeating ${org}:`, err instanceof Error ? err.message : err));
  }
}
