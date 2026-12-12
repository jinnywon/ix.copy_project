import "server-only";
import path from "node:path";
import { xeroGet, xeroGetAll } from "./xero";
import { ORG_CODES, orgCredentials } from "./orgs";
import { sydneyHour, sydneyToday } from "./invoices";
import { monthRange, repeatingRunDate } from "./months";
import { readJson, writeJson } from "./atomic-json";
import { monthlyPart, type DueRow, type FixRow, type MonthInvoice, type RepTemplate } from "./rep-check";

// Repeating check — monthly report (owner, 14 Oct 2026): built by itself on the repeating run day (the 30th; February:
// its last day) from 10:00 Sydney, after that month's invoices have gone out, and saved for the Repeating check page.
// Read only. File: DATA_DIR/rep-check-monthly.json  { "2026-10": MonthlyReport }

export interface MonthlyReport {
  month: string; // YYYY-MM — the month whose invoices went out on the run day
  builtAt: string;
  notBilled: DueRow[]; // this month's due extras the sent invoice does not bill
  nextDue: DueRow[]; // next month's due extras
  fixes: FixRow[]; // star lines to fix for next month's invoice
  errors: string[];
}

const BUILD_HOUR = 10;
const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "rep-check-monthly.json");

export async function loadMonthlyReports(): Promise<Record<string, MonthlyReport>> {
  return (await readJson(file(), (v): v is Record<string, MonthlyReport> => !!v && typeof v === "object")) ?? {};
}

/** Build the report for `month` now (reads Xero: the repeating invoices + that month's sales invoices). Not saved. */
export async function buildMonthlyReport(month: string): Promise<MonthlyReport> {
  const { y, m, lastDay } = monthRange(month);
  const errors: string[] = [];
  const parts = [];
  for (const org of ORG_CODES.filter((o) => orgCredentials(o))) {
    try {
      const rep = await xeroGet<{ RepeatingInvoices?: RepTemplate[] }>(org, "/RepeatingInvoices");
      const { items } = await xeroGetAll<MonthInvoice>(org, "/Invoices", "Invoices", {
        where: `Type=="ACCREC" AND Date>=DateTime(${y},${m},1) AND Date<=DateTime(${y},${m},${lastDay})`,
        Statuses: "DRAFT,SUBMITTED,AUTHORISED,PAID",
      }, 10);
      parts.push(monthlyPart(org, rep.RepeatingInvoices ?? [], items, { y, m }));
    } catch (err) {
      errors.push(`${org}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return {
    month,
    builtAt: new Date().toISOString(),
    notBilled: parts.flatMap((p) => p.notBilled),
    nextDue: parts.flatMap((p) => p.nextDue),
    fixes: parts.flatMap((p) => p.fixes),
    errors,
  };
}

let running: Promise<void> | null = null;

/** Hourly (instrumentation.ts): on/after this month's run day from 10:00, build and save the month once. */
export function recordMonthlyReportIfDue(): Promise<void> {
  if (!running) {
    running = (async () => {
      const today = sydneyToday();
      const month = today.slice(0, 7);
      if (today < repeatingRunDate(month) || (today === repeatingRunDate(month) && sydneyHour() < BUILD_HOUR)) return;
      const store = await loadMonthlyReports();
      if (store[month] && !store[month].errors.length) return;
      const r = await buildMonthlyReport(month);
      store[month] = r;
      await writeJson(file(), store);
      console.log(`[rep-check] ${month}: ${r.notBilled.length} not billed, ${r.nextDue.length} next due, ${r.fixes.length} to fix`);
    })().finally(() => {
      running = null;
    });
  }
  return running;
}
