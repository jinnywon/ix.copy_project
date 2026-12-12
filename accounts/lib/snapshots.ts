import "server-only";
import { readJson, writeJson } from "./atomic-json";
import { RECORDS_PAUSED } from "./records-config";
import path from "node:path";
import { repeatingSales } from "./repeating-sales";
import { timelessCleanOneOffs } from "./sales";
import { sydneyHour, sydneyToday } from "./invoices";
import { oauthConfigured } from "./oauth";
import type { RepeatingGroup } from "./repeating";
import { daysBetween, latestRecordableMonth, monthsBetween, recordDate } from "./months";

// Monthly record of Timeless Clean's repeating totals (FOC / Invoices only / Timeless Clean only). Timeless Clean has no
// invoices to look back at, so the only history is what we record: each month is recorded from 07:00 on the 1st of
// the next month (owner, 1 Oct 2026). Until then the current month shows the live figure.
// Owner's instruction (2026-09-27): Jun–Aug 2026 had no record → fill them with the repeating totals of that day.
//
// File: DATA_DIR/repeating-snapshots.json  { "2026-09": [{ name, groups, recordedAt, note? }], ... }
// A month, once recorded, is never overwritten.

export interface Snapshot {
  name: string;
  groups: RepeatingGroup[];
  recordedAt: string;
  note?: string;
  rules?: number; // SNAPSHOT_RULES when recorded
  oneOffs?: { net: number; gross: number; invoices: number; noPrice: number } | null; // TC paid one-off jobs that month (www line)
}

/** 2 = old bundles left out (owner, 1 Oct 2026). A month from Sep 2026 recorded under older rules within 3 days of its
 *  record day is recorded again (Sep 2026 was first taken with the bundles on 1 Oct 2026). */
const SNAPSHOT_RULES = 2;
type Store = Record<string, Snapshot[]>;

const BACKFILL = ["2026-06", "2026-07", "2026-08"];

const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "repeating-snapshots.json");

export async function loadSnapshots(): Promise<Store> {
  return (await readJson(file(), (v): v is Store => !!v && typeof v === "object" && !Array.isArray(v))) ?? {};
}

async function save(store: Store) {
  await writeJson(file(), store); // unique temp file + rename, direct write if the rename fails (lib/atomic-json.ts)
}

let running: Promise<string[]> | null = null;
let lastKeepAlive = 0;

/** Record every finished month from Sep 2026 (and the Jun–Aug 2026 backfill) if missing. Returns the months written. */
export function recordMissingSnapshots(): Promise<string[]> {
  if (!running) {
    running = (async () => {
      if (!oauthConfigured()) return [];
      const today = sydneyToday();
      if (RECORDS_PAUSED) {
        // owner, 29 Sep 2026 — lib/records-config.ts: record nothing, only keep the OAuth connection in use
        if (Date.now() - lastKeepAlive > 6 * 3_600_000) {
          await repeatingSales(today);
          lastKeepAlive = Date.now();
        }
        return [];
      }
      const month = today.slice(0, 7);
      const upTo = latestRecordableMonth(today, sydneyHour());
      const store = await loadSnapshots();
      // A month is only recorded once its record time has come — drop anything taken earlier (Sep on 27 Sep).
      const removed = Object.keys(store).filter((m) => m > upTo);
      for (const m of removed) delete store[m];
      const stale = (m: string) =>
        m >= "2026-09" && !!store[m] && store[m].some((r) => (r.rules ?? 1) < SNAPSHOT_RULES) && daysBetween(recordDate(m), today) <= 3;
      const todo = [...BACKFILL.filter((m) => m < month), ...monthsBetween("2026-09", upTo)].filter(
        (m, i, a) => a.indexOf(m) === i && (!store[m] || stale(m)),
      );
      // Months recorded before line counts existed get them added once (same backfill rule; amounts untouched).
      const needLines = Object.keys(store).filter((m) => store[m].some((r) => r.groups.some((g) => !g.lines)));
      if (!todo.length && !needLines.length) {
        if (removed.length) await save(store);
        if (Date.now() - lastKeepAlive > 6 * 3_600_000) {
          await repeatingSales(today); // keeps the OAuth connection in use
          lastKeepAlive = Date.now();
        }
        return [];
      }

      const current = (await repeatingSales(today)).filter((r) => !r.error && r.groups.length);
      if (!current.length) return []; // nothing connected (or Xero unreachable) — try again next time
      const recordedAt = new Date().toISOString();
      for (const m of needLines) {
        for (const r of store[m]) {
          const now = current.find((c) => c.name === r.name);
          for (const g of r.groups) {
            const lines = now?.groups.find((x) => x.key === g.key)?.lines;
            if (!g.lines && lines) g.lines = lines;
          }
        }
      }
      for (const m of todo) {
        const oneOffs = m >= "2026-09" ? await timelessCleanOneOffs(m, month) : undefined;
        store[m] = current.map((r) => ({
          name: r.name,
          groups: r.groups,
          recordedAt,
          rules: SNAPSHOT_RULES,
          ...(oneOffs !== undefined && /timeless clean/i.test(r.name) ? { oneOffs } : {}),
          ...(BACKFILL.includes(m)
            ? { note: `No record for this month — filled with the repeating totals of ${today} (owner's instruction)` }
            : daysBetween(recordDate(m), today) > 3
              ? { note: `Recorded late (${today}); the repeating totals of that day are used` }
              : {}),
        }));
      }
      await save(store);
      const foc = current[0]?.groups.find((g) => g.key === "foc")?.lines;
      console.log(`[snapshots] recorded ${todo.join(", ") || "-"}; line counts added to ${needLines.join(", ") || "-"}; FOC lines ${JSON.stringify(foc)}`);
      return todo;
    })().finally(() => {
      running = null;
    });
  }
  return running;
}
