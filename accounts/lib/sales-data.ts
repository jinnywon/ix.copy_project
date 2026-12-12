import "server-only";
import { ORG_CODES, orgCredentials, type OrgCode } from "./orgs";
import { sydneyToday } from "./invoices";
import { monthSales, pool, recentMonths, timelessCleanOneOffs, type MonthSales, type OneOffSales } from "./sales";
import { repeatingSales, type RepeatingSales } from "./repeating-sales";
import { loadSnapshots, recordMissingSnapshots, type Snapshot } from "./snapshots";
import { loadCountRecords, recordMissingCounts, type CountRecord } from "./count-snapshots";

export interface SalesData {
  today: string;
  thisMonth: string;
  months: string[];
  orgs: OrgCode[];
  cells: MonthSales[];
  repeating: RepeatingSales[];
  snapshots: Record<string, Snapshot[]>;
  templateCounts: Record<string, CountRecord>; // TPM/TCCS site counts from repeating invoices, per month
  oneOffs: Record<string, OneOffSales | null>; // Timeless Clean one-off jobs per month (www line, from Sep 2026)
}

/** Everything the Monthly sales tab shows — used by the tab (/api/sales) and the Excel download. */
export async function getSalesData(count: number, includeCurrent: boolean): Promise<SalesData> {
  const today = sydneyToday();
  // With this month included it counts as one of the `count` months (3 = this month + the 2 before it).
  const months = includeCurrent ? recentMonths(today, count - 1, true) : recentMonths(today, count);
  const thisMonth = today.slice(0, 7);
  const orgs = ORG_CODES.filter((o) => orgCredentials(o));

  // Orgs in parallel; within an org one month at a time (each month = 4 requests), under Xero's 5-concurrent limit.
  const [perOrg, repeating, oneOffList] = await Promise.all([
    Promise.all(orgs.map((org) => pool(months.map((m) => () => monthSales(org, m, thisMonth)), 1))),
    repeatingSales(today), // connected extra orgs (Timeless Clean): current repeating totals
    pool(months.map((m) => () => timelessCleanOneOffs(m, thisMonth)), 1),
    recordMissingSnapshots().catch(() => []), // also recorded by the background job (instrumentation.ts)
    recordMissingCounts().catch(() => []),
  ]);
  // Timeless Clean's recorded repeating totals for the months shown (the "Home" column).
  const all = await loadSnapshots();
  const snapshots = Object.fromEntries(months.filter((m) => all[m]).map((m) => [m, all[m]]));
  const counts = await loadCountRecords();
  const templateCounts = Object.fromEntries(months.filter((m) => counts[m]).map((m) => [m, counts[m]]));
  const oneOffs = Object.fromEntries(months.map((m, i) => [m, oneOffList[i]]));
  return { today, thisMonth, months, orgs, cells: perOrg.flat(), repeating, snapshots, templateCounts, oneOffs };
}

/** Timeless Clean groups for a month: that month's record, or the live figure for the current month. */
export function timelessCleanFor(data: SalesData, month: string) {
  const snap = data.snapshots[month]?.find((r) => /timeless clean/i.test(r.name));
  if (snap) return { groups: snap.groups, note: snap.note ?? `Recorded ${snap.recordedAt.slice(0, 10)}` };
  const live = month === data.thisMonth ? data.repeating.find((r) => /timeless clean/i.test(r.name) && !r.error) : undefined;
  return live ? { groups: live.groups, note: "Live (not recorded yet)" } : null;
}
