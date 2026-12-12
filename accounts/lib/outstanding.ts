// Outstanding payments (pure, unit tested; used by the page in the browser). Ported from the Payment-review dashboard
// (github.com/Timeless15000/Payment-review — build_dashboard.py + template.html), owner 1 Oct 2026: the same views on ix.
//
//   Rank by count / Rank by $ — awaiting-payment sales invoices grouped by contact ("site"); SOR shows sites with 2+ only.
//   Terminated / Urgent      — customers owing money with no invoice in the last regular month (regular invoices go
//                              out every month on the 30th — owner, 2 Oct 2026), plus unpaid ww / www one-off work.
//   Payment Review           — per customer: Skipped payment (a hole in the unpaid months), 3+ months in a row,
//                              2+ months (nothing unpaid since), Recent (last 1–2 months).

export const OUT_ORGS = ["SOR", "TCCS", "TPM", "TF"] as const;
export type OutOrg = (typeof OUT_ORGS)[number];

export interface OutRow {
  ent: OutOrg;
  contact: string;
  cid: string;
  em: string; // contact email
  inv: string; // invoice number
  id: string; // InvoiceID
  ref: string;
  amount: number; // amount due
  days: number | null; // days overdue (null when not overdue)
  date: string; // invoice date YYYY-MM-DD
}

export interface SiteInvoice { inv: string; id: string; ref: string; amount: number; days: number | null; date: string }
export interface Site { ent: OutOrg; site: string; cid: string; em: string; count: number; total: number; overdue: number; oldest: string; invoices: SiteInvoice[] }

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "2026-09-14" → month index (year × 12 + month − 1). */
export const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthText = (k: number) => `${MON[k % 12]} ${Math.floor(k / 12)}`;

/** Unpaid invoices grouped by contact (a leading "=" is ignored when grouping, as on the dashboard). */
export function sites(rows: OutRow[]): Site[] {
  const groups = new Map<string, OutRow[]>();
  for (const r of rows) {
    const k = `${r.ent}|${r.contact.replace(/^=/, "").trim()}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((items) => {
    const eq = items.some((i) => i.contact.trimStart().startsWith("="));
    const name = items[0].contact.replace(/^=/, "").trim();
    const dated = items.filter((i) => i.date).map((i) => i.date).sort();
    const invoices = [...items]
      .sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount)
      .map(({ inv, id, ref, amount, days, date }) => ({ inv, id, ref, amount, days, date }));
    return {
      ent: items[0].ent,
      site: eq ? `=${name}` : name,
      cid: items.find((i) => i.cid)?.cid ?? "",
      em: items.find((i) => i.em)?.em ?? "",
      count: items.length,
      total: round2(items.reduce((s, i) => s + i.amount, 0)),
      overdue: round2(items.filter((i) => i.days).reduce((s, i) => s + i.amount, 0)),
      oldest: dated[0] ? monthText(monthIndex(dated[0])) : "",
      invoices,
    };
  });
}

/**
 * SOR teams from the references: "s3…" → S3, "c2…" → Commercial, a "g"/"o" block counts when there is no "s" block.
 * Only the latest month's invoices count when dates are known — the current team, not old codes (owner, 8 Oct 2026:
 * Core Building was "O1" until Jan 2025, then "C2" → Commercial, not S1).
 */
export function teamsOf(invoices: { ref: string; date?: string }[], seedTeam = ""): string[] {
  let commercial = false;
  const teams = new Set<string>();
  const tokOf = (ref: string) => ref.trim().toLowerCase().split(/\s+/)[0];
  const coded = invoices.filter((v) => { const t = tokOf(v.ref); return t && !t.startsWith("ww") && /[scgo]\d/.test(t); });
  const latest = coded.reduce((m, v) => ((v.date ?? "").slice(0, 7) > m ? (v.date ?? "").slice(0, 7) : m), "");
  for (const v of coded) {
    if (latest && (v.date ?? "").slice(0, 7) !== latest) continue;
    const tok = tokOf(v.ref);
    const blocks = tok.match(/[scgo]\d/g) ?? [];
    const hasS = blocks.some((b) => b[0] === "s");
    for (const b of blocks) {
      if (b[0] === "c") commercial = true;
      else if (b[0] === "s" || !hasS) teams.add(b[1]);
    }
  }
  const out = [...teams].sort().map((d) => `S${d}`);
  if (commercial) out.push("Commercial");
  return out.length ? out : seedTeam ? [seedTeam] : [];
}
export const SOR_TEAMS = ["Commercial", "S1", "S2", "S3", "S4", "S5"];

// ---- Terminated customers (owner, 2 Oct 2026; rule changed 11 Oct 2026) ----
// A customer who still owes money but has no repeating invoice any more has been terminated. (Before: no invoice in
// the last regular month — that caught new customers whose first invoice is not out yet.)

/** The last month whose regular invoices have gone out: this month from its run day (the 30th), else last month. */
export function regularMonth(today: string): string {
  const month = today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const runDay = Math.min(30, new Date(Date.UTC(y, m, 0)).getUTCDate());
  if (Number(today.slice(8, 10)) >= runDay) return month;
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export interface TerminatedSite extends Site { lastUnpaid: string }

/**
 * Sites owing money (other than one-off ww / www work, listed separately) whose contact has no live sales repeating
 * invoice. `active` = contact IDs on the repeating list (not deleted).
 */
export function terminatedSites(all: Site[], active: Set<string>): TerminatedSite[] {
  return all
    .filter((s) => s.cid && !active.has(s.cid) && s.invoices.some((v) => !isOneOff(v.ref)))
    .map((s) => {
      const last = s.invoices.map((v) => v.date).filter(Boolean).sort().at(-1) ?? "";
      return { ...s, lastUnpaid: last ? monthText(monthIndex(last)) : "" };
    });
}

/** Unpaid one-off work: reference containing "ww" (covers "www") — shown with the terminated sites as urgent (owner, 2 Oct 2026). */
export const isWork = (ref: string) => /ww/i.test(ref);

/**
 * A repeating-invoice reference: a code with a number first ("C4 October 2026", "S1S3 49 2025", "H1 36 2026"), or
 * "Month Year" ("C October 2026", "RA October 2026"), or "week year" ("7 2025").
 */
const MONTH_YEAR = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{4}\b/i;
export const isRegularRef = (ref: string) =>
  /^\s*[a-z][a-z0-9,.*]*\d/i.test(ref) || MONTH_YEAR.test(ref) || /^\s*\d{1,2}\s+\d{4}\s*$/.test(ref);

/**
 * One-off invoices (owner, 11 Oct 2026): "ww" / "www" work, and anything not made by a repeating invoice (no code —
 * e.g. "Pressure and water fed cleaning", an empty reference). Overdue ones are Urgent; they never make a site Terminated.
 */
export const isOneOff = (ref: string) => isWork(ref) || !isRegularRef(ref);


// ---- Payment Review ----

export type PayCat = "gap" | "late" | "old" | "ok";
export interface PayCustomer {
  contact: string; cid: string; em: string; rows: OutRow[]; months: number[]; total: number;
  first: number; last: number; run: number; ago: number; od: number | null; cat: PayCat;
}

/**
 * Group by customer and classify (current month = `now`, a month index). `lastPaid` = "org|contactId" → latest PAID
 * invoice date: a customer who paid a later month than their last unpaid one skipped a payment (owner, 21 Oct 2026 —
 * Gower St: Aug unpaid, Sep paid).
 */
export function analyzePay(rows: OutRow[], now: number, lastPaid: Record<string, string> = {}): Record<PayCat, PayCustomer[]> {
  const by = new Map<string, OutRow[]>();
  for (const r of rows) if (r.date) by.set(r.contact, [...(by.get(r.contact) ?? []), r]);
  const out: Record<PayCat, PayCustomer[]> = { gap: [], late: [], old: [], ok: [] };
  for (const [contact, arr] of [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const set = new Set(arr.map((r) => monthIndex(r.date)));
    const months = [...set].sort((a, b) => a - b);
    const first = months[0], last = months[months.length - 1];
    const past = months.filter((k) => k <= now);
    let run = 0;
    if (past.length) {
      const top = past[past.length - 1];
      run = 1;
      while (set.has(top - run)) run++;
    }
    const ods = arr.map((r) => r.days).filter((d): d is number => d !== null);
    const c: PayCustomer = {
      contact, cid: arr.find((r) => r.cid)?.cid ?? "", em: arr.find((r) => r.em)?.em ?? "", rows: arr, months,
      total: round2(arr.reduce((s, r) => s + r.amount, 0)), first, last, run, ago: 0,
      od: ods.length ? Math.max(...ods) : null, cat: "ok",
    };
    const paid = arr.map((r) => lastPaid[`${r.ent}|${r.cid}`]).filter(Boolean).sort().at(-1);
    if (last - first + 1 > months.length || (paid && monthIndex(paid) > last)) c.cat = "gap";
    else if (past.length && past[past.length - 1] < now - 1) {
      c.cat = "old";
      c.ago = now - past[past.length - 1];
    } else if (run >= 3) c.cat = "late";
    out[c.cat].push(c);
  }
  const byOd = (a: PayCustomer, b: PayCustomer) => (b.od ?? -1) - (a.od ?? -1) || a.first - b.first || b.total - a.total;
  for (const k of Object.keys(out) as PayCat[]) out[k].sort(byOd);
  return out;
}

/** Per-company quick filters on the Payment Review: reference tokens, or contact-name rules. */
export const PAY_PRESETS: Record<OutOrg, [string, string[] | "HOME" | "COM" | "RETAIL" | null][]> = {
  // S1 added (owner, 2 Oct 2026)
  SOR: [["All", null], ["Work", ["www"]], ["Commercial", ["c2", "c4"]], ["S1", ["s1"]], ["S2", ["s2", "g2"]], ["S3", ["s3"]], ["S4", ["s4", "g4"]], ["S5", ["s5", "s6"]]],
  TCCS: [["All", null], ["Commercial", "COM"], ["Home", "HOME"]],
  TPM: [["All", null], ["Commercial", "COM"], ["Home", "HOME"]],
  TF: [["All", null], ["Retail", "RETAIL"]],
};
const isHome = (name: string) => /^\.\.(?!\.)/.test(name.trim());
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function presetOK(org: OutOrg, preset: string, r: OutRow): boolean {
  const sel = PAY_PRESETS[org].find((p) => p[0] === preset)?.[1];
  if (!sel) return true;
  if (sel === "HOME") return isHome(r.contact);
  if (sel === "COM") return !isHome(r.contact);
  if (sel === "RETAIL") return r.contact.includes("_");
  return sel.some((t) => new RegExp(`(^|[^A-Za-z0-9])${t}(?![0-9])`, "i").test(r.ref));
}

/** "ww1, ww2" → rows whose reference has one of those words; empty = everything. */
export function refFilter(text: string): ((ref: string) => boolean) | null {
  const toks = text.split(",").map((s) => s.trim()).filter(Boolean);
  if (!toks.length) return null;
  const rx = toks.map((t) => new RegExp(`(^|[^A-Za-z0-9])${esc(t)}([^A-Za-z0-9]|$)`, "i"));
  return (ref) => rx.some((r) => r.test(ref));
}

export const PAY_SECTIONS: { cat: PayCat; title: string; sub: string; tag: (c: PayCustomer) => string }[] = [
  { cat: "gap", title: "Skipped payment", sub: "unpaid month(s) followed by paid months — the customer likely missed an invoice", tag: (c) => `first unpaid ${monthText(c.first)}` },
  { cat: "late", title: "3+ months", sub: "consecutive unpaid months up to now", tag: (c) => `${c.run} months in a row` },
  { cat: "old", title: "2+ months", sub: "nothing unpaid after the last unpaid month (service ended? paid since?)", tag: (c) => `last unpaid ${monthText(c.last)} (${c.ago} mo ago)` },
  { cat: "ok", title: "Recent", sub: "unpaid in the last 1–2 months only — normal cycle", tag: (c) => `${c.run || 1} mo unpaid` },
];

/** CSV of the Payment Review (Excel opens it). */
export function payCsv(groups: Record<PayCat, PayCustomer[]>): string {
  const lines: (string | number)[][] = [["Section", "Customer", "Status", "Month", "Invoice", "Reference", "Date", "Overdue days", "Due AUD", "Email"]];
  for (const s of PAY_SECTIONS) {
    for (const c of groups[s.cat]) {
      for (const r of [...c.rows].sort((a, b) => a.date.localeCompare(b.date) || a.inv.localeCompare(b.inv))) {
        lines.push([s.title, c.contact, s.tag(c), monthText(monthIndex(r.date)), r.inv, r.ref, r.date, r.days ?? "", r.amount.toFixed(2), c.em]);
      }
    }
  }
  const cell = (v: string | number) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return "﻿" + lines.map((l) => l.map(cell).join(",")).join("\r\n");
}

/** Xero links: open an invoice / a contact's invoices in the right organisation. */
export function invoiceUrl(shortCode: string, invoiceId: string): string {
  const inner = `/AccountsReceivable/View.aspx?InvoiceID=${invoiceId}`;
  return `https://go.xero.com/OrganisationLogin/?shortCode=${encodeURIComponent(shortCode)}&redirecturl=${encodeURIComponent(encodeURIComponent(inner))}`;
}
export const contactUrl = (shortCode: string, contactId: string) =>
  `https://go.xero.com/app/${shortCode}/contacts/contact/${contactId}/activity/invoices`;

/** Reminder text the dashboard copied to the clipboard. */
export const reminderText = (amount: string, count: number) =>
  `Dear "",\n\nThe current outstanding is ${amount}.\n${count} invoices have to be paid urgently.\nPlease arrange the payment at your earliest convenience.`;

/**
 * Old invoices put on a newer repeating invoice (owner, 1 Nov 2026): staff end the newer invoice's reference with
 * "+0326" (= the March 2026 invoice was added to it; several: "+0326+0426"). The old one is the customer's only other
 * open invoice dated in that month (two in the month → left to a person). Pass one customer's invoices; `open` says
 * which can be the old one (unpaid).
 */
export function addedInto<T extends { inv: string; ref: string; date: string }>(rows: T[], open: (r: T) => boolean = () => true): { old: T; into: T }[] {
  const out: { old: T; into: T }[] = [];
  for (const r of rows) {
    for (const m of r.ref.matchAll(/\+\s*(0[1-9]|1[0-2])\/?(\d{2})(?!\d)/g)) {
      const ym = `20${m[2]}-${m[1]}`;
      const c = rows.filter((o) => o !== r && o.inv !== r.inv && open(o) && o.date.slice(0, 7) === ym && o.date < r.date);
      if (c.length === 1) out.push({ old: c[0], into: r });
    }
  }
  return out;
}
