"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BASE_PATH } from "@/lib/base";
import { nextSlot, whenText } from "@/lib/schedule";
import { byField, sortRows, type SortState } from "@/lib/sort";

export { byField, sortRows, type SortState };

export const money = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" });
export const fmt = (n: number | null | undefined) => (n == null ? "" : money.format(n));

export type InvoiceType = "ACCREC" | "ACCPAY";

export interface InvoiceRow {
  id: string; number: string; reference: string; contact: string; contactId: string; status: string;
  date: string; dueDate: string; total: number; amountDue: number; amountPaid: number; daysOverdue: number;
}

export interface ContactRef { id: string; name: string }

/** GET a JSON API route; re-fetches whenever `url` changes. `url = null` skips. */
// The last answer kept in this browser (IndexedDB — big answers don't fit localStorage), so a page shows it at once
// and swaps in the server's answer when it arrives (owner, 1 Nov 2026: "why does it load every time?").
const IDB = "ix-cache";
function idb<R>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<R>): Promise<R | undefined> {
  return new Promise((ok) => {
    try {
      const open = indexedDB.open(IDB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore("a");
      open.onerror = () => ok(undefined);
      open.onsuccess = () => {
        try {
          const req = run(open.result.transaction("a", mode).objectStore("a"));
          req.onsuccess = () => ok(req.result);
          req.onerror = () => ok(undefined);
        } catch { ok(undefined); }
      };
    } catch { ok(undefined); }
  });
}

export function useApi<T>(url: string | null, opts: { keep?: string } = {}) {
  const keep = opts.keep;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
  const fresh = useRef(false);

  // The server answers from a saved copy (lib/read-cache.ts); Refresh (reload) asks it to read Xero now.
  useEffect(() => {
    if (!url) {
      setData(null);
      setError("");
      return;
    }
    let cancelled = false, got = false;
    setLoading(true);
    setError("");
    const force = fresh.current;
    fresh.current = false;
    // show this browser's last copy at once (only until the server answers)
    if (keep) idb<T>("readonly", (s) => s.get(keep) as IDBRequest<T>).then((v) => { if (v && !got && !cancelled) setData(v); });
    fetch(BASE_PATH + url, force ? { headers: { "x-refresh": "1" } } : undefined)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? res.statusText);
        got = true;
        if (!cancelled) setData(json as T);
        if (keep) idb("readwrite", (s) => s.put(json, keep));
      })
      .catch((e: unknown) => {
        got = true;
        if (cancelled) return;
        if (!keep) setData(null); // a kept copy stays on screen; the error shows above it
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [url, nonce, keep]);

  const reload = useCallback(() => {
    fresh.current = true;
    setNonce((n) => n + 1);
  }, []);
  return { data, error, loading, reload };
}

// ---- Click-to-sort table headers ----

/** Sort state for one table. Clicking the same column flips direction; a new column starts ascending. */
export function useSort(initial: SortState | null = null) {
  const [sort, setSort] = useState<SortState | null>(initial);
  const toggle = useCallback(
    (key: string) => setSort((s) => (s?.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" })),
    [],
  );
  return { sort, toggle };
}

/** A clickable column header showing ▲/▼ when it is the active sort. */
export function SortTh({
  label, k, sort, onSort, className = "",
}: { label: string; k: string; sort: SortState | null; onSort: (key: string) => void; className?: string }) {
  const active = sort?.key === k;
  return (
    <th
      className={`sortable ${active ? "sorted" : ""} ${className}`}
      onClick={() => onSort(k)}
      aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}
      title="Click to sort"
    >
      {label}<span className="arrow">{active ? (sort!.dir === "asc" ? " ▲" : " ▼") : " ↕"}</span>
    </th>
  );
}

export function TypeToggle({ value, onChange }: { value: InvoiceType; onChange: (t: InvoiceType) => void }) {
  return (
    <div className="seg">
      <button className={value === "ACCREC" ? "on" : ""} onClick={() => onChange("ACCREC")}>Sales</button>
      <button className={value === "ACCPAY" ? "on" : ""} onClick={() => onChange("ACCPAY")}>Bills</button>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const label: Record<string, string> = {
    AUTHORISED: "Awaiting payment",
    PAID: "Paid",
    DRAFT: "Draft",
    SUBMITTED: "Awaiting approval",
    VOIDED: "Voided",
    DELETED: "Deleted",
  };
  return <span className={`status s-${status.toLowerCase()}`}>{label[status] ?? status}</span>;
}

/** Invoice table used by the invoice list and the contact view. Rows open the detail panel. */
export function InvoiceTable({
  rows,
  onOpen,
  showContact = true,
  showStatus = false,
}: {
  rows: InvoiceRow[];
  onOpen: (id: string) => void;
  showContact?: boolean;
  showStatus?: boolean;
}) {
  const cols = 7 + (showContact ? 1 : 0) + (showStatus ? 1 : 0);
  const { sort, toggle } = useSort();
  const th = (label: string, k: string, className?: string) => (
    <SortTh label={label} k={k} sort={sort} onSort={toggle} className={className} />
  );
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {th("Number", "number")}
            {showContact && th("Contact", "contact")}
            {th("Reference", "reference")}
            {th("Date", "date")}
            {th("Due", "dueDate")}
            {showStatus && th("Status", "status")}
            {th("Total", "total", "num")}
            {th("Amount due", "amountDue", "num")}
            {th("Overdue", "daysOverdue")}
          </tr>
        </thead>
        <tbody>
          {sortRows(rows, sort, byField).map((r) => (
            <tr key={r.id} className={`click ${r.daysOverdue > 0 ? "overdue" : ""}`} onClick={() => onOpen(r.id)}>
              <td className="link">{r.number || "(no number)"}</td>
              {showContact && <td>{r.contact}</td>}
              <td className="muted">{r.reference}</td>
              <td>{r.date}</td>
              <td className="due">{r.dueDate}</td>
              {showStatus && <td><StatusBadge status={r.status} /></td>}
              <td className="num">{fmt(r.total)}</td>
              <td className="num">{fmt(r.amountDue)}</td>
              <td>{r.daysOverdue > 0 && <span className="badge">{r.daysOverdue}d</span>}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={cols} className="muted">No invoices</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function ErrorBox({ error }: { error: string }) {
  return error ? <div className="error">{error}</div> : null;
}

export function Loading({ on }: { on: boolean }) {
  return on ? <p className="muted">Loading…</p> : null;
}

/**
 * "Xero data from Wed 22 Oct, 12:00 pm · next automatic read Thu 23 Oct, 12:00 pm" (owner, 22 Oct 2026: the server reads
 * Xero only at set times — lib/schedule.ts — so the time of the copy must always be easy to see).
 */
export function UpdatedNote({ at, hours }: { at?: number | string | null; hours: number[] }) {
  if (at === undefined || at === null || at === "") return null;
  const t = typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(t)) return null;
  return (
    <div className="updated-note">
      🕒 <b>Xero data from {whenText(t)}</b>
      <span className="muted"> · next automatic read {whenText(nextSlot(hours))} · Refresh reads Xero now</span>
    </div>
  );
}
