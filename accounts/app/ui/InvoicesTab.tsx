"use client";

import { useState } from "react";
import { ErrorBox, UpdatedNote, InvoiceTable, Loading, TypeToggle, fmt, useApi, type InvoiceRow, type InvoiceType } from "./shared";

interface Resp { readAt?: number; count: number; totalDue: number; hasMore: boolean; today: string; invoices: InvoiceRow[] }

export function InvoicesTab({ org, onOpenInvoice }: { org: string; onOpenInvoice: (id: string) => void }) {
  const [type, setType] = useState<InvoiceType>("ACCREC");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");

  const params = new URLSearchParams({ status: "AUTHORISED", type });
  if (overdueOnly) params.set("overdue", "1");
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  const { data, error, loading, reload } = useApi<Resp>(`/api/${org}/invoices?${params}`);

  const term = search.trim().toLowerCase();
  const rows = (data?.invoices ?? []).filter(
    (r) => !term || r.contact.toLowerCase().includes(term) || r.number.toLowerCase().includes(term) || r.reference.toLowerCase().includes(term),
  );
  const shownDue = rows.reduce((s, r) => s + r.amountDue, 0);

  return (
    <>
      <div className="filters">
        <TypeToggle value={type} onChange={setType} />
        <label>Search (contact or number)
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Contact, INV-…" />
        </label>
        <label>From (invoice date)
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </label>
        <label>To
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
          Overdue only
        </label>
        <button className="btn" onClick={reload} disabled={loading}>Refresh</button>
      </div>

      <UpdatedNote at={data?.readAt} hours={[12]} />
      <ErrorBox error={error} />
      <Loading on={loading && !data} />

      {data && (
        <>
          <div className="summary">
            <div><span className="muted">Unpaid {type === "ACCREC" ? "invoices" : "bills"}</span><b>{rows.length}</b></div>
            <div><span className="muted">Amount {type === "ACCREC" ? "to receive" : "to pay"}</span><b>{fmt(shownDue)}</b></div>
            <div><span className="muted">As of</span><b>{data.today}</b></div>
          </div>
          {data.hasMore && <p className="muted">Showing the first 5,000 — narrow by date.</p>}
          <p className="hint">Click a row for details</p>
          <InvoiceTable rows={rows} onOpen={onOpenInvoice} />
        </>
      )}
    </>
  );
}
