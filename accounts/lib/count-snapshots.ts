import "server-only";
import { readJson, writeJson } from "./atomic-json";
import { RECORDS_PAUSED } from "./records-config";
import path from "node:path";
import { orgCredentials, type OrgCode } from "./orgs";
import { xeroGet, xeroGetAll } from "./xero";
import { sydneyHour, sydneyToday } from "./invoices";
import { daysBetween, latestRecordableMonth, monthRange, monthsBetween, recordDate } from "./months";
import { strataInvoiceCount, templateCounts, templatesFromInvoices, type TemplateCounts } from "./template-counts";
import { siteCodes, TEAM_RULES_FROM } from "./team-sales";

/** Bump when the site counting rules change — recorded months from Sep 2026 are counted again. */
const CODES_VERSION = 6; // 3 = SOR S35 on its own line, 4 = S3D, S3P in S3, 5 = and on an "S3*" line (15 Oct 2026), 6 = SOR S1G line (18 Oct 2026)

// Monthly site counts for SOR / TF / TPM / TCCS (rules: lib/template-counts.ts). Owner's decisions, 27 Sep 2026:
//   Jun–Jul 2026 — reconstructed from the invoices that repeating invoices generated in that month
//                  (Xero keeps no history of the repeating list itself). SOR / TF strata instead count that month's
//                  invoices without "*" / "_" contacts and without ww/www references (owner, 28 Sep 2026).
//   Aug 2026     — the repeating list as it is now (owner, 28 Sep 2026), recorded once.
//   From Sep 2026 — the Xero repeating list, recorded from 07:00 on the 1st of the next month (owner, 1 Oct 2026:
//                  "on the 1st, do the month before"). A month is never recorded before its record time.
//                  Also per count code for SOR / TF (lib/team-sales.ts, owner's sheet of 1 Oct 2026).
// File: DATA_DIR/template-counts.json  { "2026-09": { counts: { SOR: {...}, ... }, source, recordedAt, version } }

const ORGS: OrgCode[] = ["SOR", "TF", "TPM", "TCCS"];
const INVOICE_MONTHS = ["2026-06", "2026-07"];
const FIRST_LIST_MONTH = "2026-08";

/** Bump when the counting rules change: invoice-reconstructed months are then recounted (list records stay). */
const RULES_VERSION = 5; // 5 = Aug from the list, no voided; 4 = SOR/TF strata = regular invoices; 3 = SOR FOC rules

export interface CountRecord {
  counts: Partial<Record<OrgCode, TemplateCounts>>;
  codes?: Partial<Record<"SOR" | "TF", Record<string, number>>>; // sites per count code (from Sep 2026)
  codesVersion?: number; // CODES_VERSION the codes were counted with
  source?: "invoices" | "list";
  recordedAt: string;
  note?: string;
  version?: number;
}
type Store = Record<string, CountRecord>;

const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "template-counts.json");

export async function loadCountRecords(): Promise<Store> {
  return (await readJson(file(), (v): v is Store => !!v && typeof v === "object" && !Array.isArray(v))) ?? {};
}

async function save(store: Store) {
  await writeJson(file(), store); // unique temp file + rename, direct write if the rename fails (lib/atomic-json.ts)
}

type Inv = {
  RepeatingInvoiceID?: string;
  Status?: string;
  Reference?: string;
  Contact?: { Name?: string };
  LineItems?: { Description?: string }[];
};

async function countsFromInvoices(org: OrgCode, month: string): Promise<TemplateCounts> {
  const { y, m, lastDay } = monthRange(month);
  const { items } = await xeroGetAll<Inv>(
    org,
    "/Invoices",
    "Invoices",
    // Full invoices (lines are needed for SOR's FOC (Commercial)); drafts included — "Save as Draft" templates make drafts.
    { where: `Type=="ACCREC" AND Date>=DateTime(${y},${m},1) AND Date<=DateTime(${y},${m},${lastDay})`, Statuses: "DRAFT,SUBMITTED,AUTHORISED,PAID" },
    30,
  );
  const counts = templateCounts(org, templatesFromInvoices(items));
  if (org === "SOR" || org === "TF") counts.strata = strataInvoiceCount(org, items);
  return counts;
}

async function countsFromList(org: OrgCode): Promise<{ counts: TemplateCounts; codes?: Record<string, number> }> {
  const data = await xeroGet<{ RepeatingInvoices?: (Parameters<typeof templateCounts>[1][number] & { Reference?: string })[] }>(org, "/RepeatingInvoices");
  const rows = data.RepeatingInvoices ?? [];
  return { counts: templateCounts(org, rows), ...(org === "SOR" || org === "TF" ? { codes: siteCodes(org, rows) } : {}) };
}

let running: Promise<string[]> | null = null;

export function recordMissingCounts(): Promise<string[]> {
  if (!running) {
    running = (async () => {
      if (RECORDS_PAUSED) return []; // owner, 29 Sep 2026 — lib/records-config.ts
      const today = sydneyToday();
      const month = today.slice(0, 7);
      const upTo = latestRecordableMonth(today, sydneyHour());
      const store = await loadCountRecords();
      const orgs = ORGS.filter((o) => orgCredentials(o));
      const done: string[] = [];

      // A month is only recorded once its record time has come — drop anything taken earlier (e.g. Sep on 27 Sep).
      for (const m of Object.keys(store)) {
        if (m > upTo) {
          delete store[m];
          done.push(`removed ${m}`);
        }
      }
      if (done.length) await save(store);

      for (const m of INVOICE_MONTHS.filter((x) => x < month)) {
        const r = store[m];
        if (r && r.source === "invoices" && r.version === RULES_VERSION && orgs.every((o) => r.counts[o])) continue;
        const counts: CountRecord["counts"] = {};
        for (const org of orgs) counts[org] = await countsFromInvoices(org, m);
        store[m] = {
          counts,
          source: "invoices",
          recordedAt: new Date().toISOString(),
          version: RULES_VERSION,
          note: "Reconstructed from the invoices repeating invoices generated in this month (owner's instruction)",
        };
        done.push(m);
        await save(store); // keep each finished month even if a later one fails
      }

      // Aug 2026 was first reconstructed from invoices; the owner chose the current list instead (28 Sep 2026).
      if (store["2026-08"]?.source === "invoices") delete store["2026-08"];

      // From Aug 2026: the list (from Sep, on the morning of the 1st of the next month).
      // codes counted by older rules are taken again from the current list (2 = one per address, 8 Oct 2026)
      const needCodes = (m: string) => m >= TEAM_RULES_FROM && (!store[m]?.codes || store[m].codesVersion !== CODES_VERSION);
      const listMonths = monthsBetween(FIRST_LIST_MONTH, upTo).filter(
        (m) => !store[m] || orgs.some((o) => !store[m].counts[o]) || needCodes(m),
      );
      if (listMonths.length) {
        const counts: CountRecord["counts"] = {};
        const codes: NonNullable<CountRecord["codes"]> = {};
        for (const org of orgs) {
          const r = await countsFromList(org);
          counts[org] = r.counts;
          if (r.codes) codes[org as "SOR" | "TF"] = r.codes;
        }
        for (const m of listMonths) {
          // on time = on the record day or up to 3 days after it
          const late = m !== "2026-08" && daysBetween(recordDate(m), today) > 3;
          store[m] = {
            counts: { ...counts, ...(store[m]?.counts ?? {}) },
            ...(m >= TEAM_RULES_FROM
              ? store[m]?.codes && store[m].codesVersion === CODES_VERSION
                ? { codes: { ...codes, ...store[m].codes }, codesVersion: CODES_VERSION }
                : { codes, codesVersion: CODES_VERSION }
              : {}),
            source: "list",
            recordedAt: new Date().toISOString(),
            version: RULES_VERSION,
            ...(m === "2026-08"
              ? { note: `The repeating list of ${today} (owner's instruction, 28 Sep 2026)` }
              : late
                ? { note: `Recorded late (${today}); the repeating list of that day is used` }
                : {}),
          };
          done.push(m);
        }
      }

      if (done.length) {
        await save(store);
        console.log(`[counts] ${done.join(", ")}`);
      }
      return done;
    })().finally(() => {
      running = null;
    });
  }
  return running;
}
