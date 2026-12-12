"use client";

import { useState } from "react";
import { ErrorBox, UpdatedNote, Loading, SortTh, TypeToggle, fmt, sortRows, useApi, useSort, type ContactRef, type InvoiceType } from "./shared";

type Buckets = { current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number };
interface AgedContact { contactId: string; contact: string; invoiceCount: number; oldestDueDate: string; buckets: Buckets; overdue: number; total: number }
interface Resp { readAt?: number; today: string; hasMore: boolean; contacts: AgedContact[]; totals: Buckets & { overdue: number; total: number } }

export const BUCKET_LABELS: [keyof Buckets, string][] = [
  ["current", "Current"],
  ["d1_30", "1–30 days"],
  ["d31_60", "31–60 days"],
  ["d61_90", "61–90 days"],
  ["d90plus", "90+ days"],
];

export function AgedTab({ org, onOpenContact }: { org: string; onOpenContact: (c: ContactRef) => void }) {
  const [type, setType] = useState<InvoiceType>("ACCREC");
  const [search, setSearch] = useState("");
  const { data, error, loading, reload } = useApi<Resp>(`/api/${org}/aged?type=${type}`);

  const { sort, toggle } = useSort();
  const term = search.trim().toLowerCase();
  const filtered = (data?.contacts ?? []).filter((c) => !term || c.contact.toLowerCase().includes(term));
  // Bucket columns live under c.buckets; everything else is a plain field.
  const rows = sortRows(filtered, sort, (c, k) =>
    k in c.buckets ? c.buckets[k as keyof Buckets] : (c as unknown as Record<string, string | number>)[k],
  );
  const th = (label: string, k: string, className?: string) => (
    <SortTh key={k} label={label} k={k} sort={sort} onSort={toggle} className={className} />
  );

  return (
    <>
      <div className="filters">
        <TypeToggle value={type} onChange={setType} />
        <label>Filter
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Contact name" />
        </label>
        <button className="btn" onClick={reload} disabled={loading}>Refresh</button>
      </div>

      <UpdatedNote at={data?.readAt} hours={[12]} />
      <ErrorBox error={error} />
      <Loading on={loading && !data} />

      {data && (
        <>
          <div className="summary">
            <div><span className="muted">Total {type === "ACCREC" ? "receivable" : "payable"}</span><b>{fmt(data.totals.total)}</b></div>
            <div><span className="muted">Overdue</span><b className="danger">{fmt(data.totals.overdue)}</b></div>
            <div><span className="muted">90+ days</span><b className="danger">{fmt(data.totals.d90plus)}</b></div>
            <div><span className="muted">As of</span><b>{data.today}</b></div>
          </div>
          <p className="hint">Largest overdue first — click a column to sort, or a contact to see its invoices</p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {th("Contact", "contact")}
                  {th("Invoices", "invoiceCount", "num")}
                  {th("Oldest due", "oldestDueDate")}
                  {BUCKET_LABELS.map(([k, label]) => th(label, k, "num"))}
                  {th("Overdue", "overdue", "num")}
                  {th("Total", "total", "num")}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.contactId || c.contact} className="click" onClick={() => onOpenContact({ id: c.contactId, name: c.contact })}>
                    <td className="link">{c.contact}</td>
                    <td className="num">{c.invoiceCount}</td>
                    <td>{c.oldestDueDate}</td>
                    {BUCKET_LABELS.map(([k]) => (
                      <td key={k} className={`num ${k === "d90plus" && c.buckets[k] > 0 ? "danger" : ""}`}>{c.buckets[k] ? fmt(c.buckets[k]) : ""}</td>
                    ))}
                    <td className="num strong">{c.overdue ? fmt(c.overdue) : ""}</td>
                    <td className="num">{fmt(c.total)}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={10} className="muted">Nothing owing</td></tr>}
              </tbody>
              {!term && rows.length > 0 && (
                <tfoot>
                  <tr>
                    <td>Total</td><td></td><td></td>
                    {BUCKET_LABELS.map(([k]) => <td key={k} className="num">{fmt(data.totals[k])}</td>)}
                    <td className="num">{fmt(data.totals.overdue)}</td>
                    <td className="num">{fmt(data.totals.total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
    </>
  );
}
