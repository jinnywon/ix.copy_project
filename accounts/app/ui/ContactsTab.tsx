"use client";

import { useEffect, useState } from "react";
import { BUCKET_LABELS } from "./AgedTab";
import { ErrorBox, InvoiceTable, Loading, SortTh, TypeToggle, byField, fmt, sortRows, useApi, useSort, type ContactRef, type InvoiceRow, type InvoiceType } from "./shared";

interface Contact { id: string; name: string; email: string; status: string; isCustomer: boolean; isSupplier: boolean }

export function ContactsTab({
  org,
  selected,
  onSelect,
  onOpenInvoice,
}: {
  org: string;
  selected: ContactRef | null;
  onSelect: (c: ContactRef | null) => void;
  onOpenInvoice: (id: string) => void;
}) {
  const [input, setInput] = useState("");
  const [term, setTerm] = useState("");
  const { sort, toggle } = useSort();
  const { data, error, loading } = useApi<{ contacts: Contact[] }>(
    term.length >= 2 ? `/api/${org}/contacts?q=${encodeURIComponent(term)}` : null,
  );

  // Search as you type, after a short pause (keeps Xero calls low).
  useEffect(() => {
    const t = setTimeout(() => setTerm(input.trim()), 400);
    return () => clearTimeout(t);
  }, [input]);

  if (selected) {
    return <ContactView org={org} contact={selected} onBack={() => onSelect(null)} onOpenInvoice={onOpenInvoice} />;
  }

  return (
    <>
      <div className="filters">
        <label style={{ flex: 1, minWidth: 240 }}>Search contacts (name or email)
          <input autoFocus value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. Strata, SP 12345, @email.com" />
        </label>
      </div>
      <ErrorBox error={error} />
      <Loading on={loading} />
      {data && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <SortTh label="Name" k="name" sort={sort} onSort={toggle} />
                <SortTh label="Email" k="email" sort={sort} onSort={toggle} />
                <th>Type</th>
                <SortTh label="Status" k="status" sort={sort} onSort={toggle} />
              </tr>
            </thead>
            <tbody>
              {sortRows(data.contacts, sort, byField).map((c) => (
                <tr key={c.id} className="click" onClick={() => onSelect({ id: c.id, name: c.name })}>
                  <td className="link">{c.name}</td>
                  <td className="muted">{c.email}</td>
                  <td>{[c.isCustomer && "Customer", c.isSupplier && "Supplier"].filter(Boolean).join(" · ")}</td>
                  <td className="muted">{c.status === "ACTIVE" ? "" : c.status}</td>
                </tr>
              ))}
              {data.contacts.length === 0 && <tr><td colSpan={4} className="muted">No contacts found</td></tr>}
            </tbody>
          </table>
          {data.contacts.length === 100 && <p className="muted">Showing the first 100 — try a more specific search.</p>}
        </div>
      )}
      {!term && <p className="muted">Type at least 2 characters.</p>}
    </>
  );
}

type Buckets = { current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number };

function ContactView({
  org,
  contact,
  onBack,
  onOpenInvoice,
}: {
  org: string;
  contact: ContactRef;
  onBack: () => void;
  onOpenInvoice: (id: string) => void;
}) {
  const [type, setType] = useState<InvoiceType>("ACCREC");
  const [includePaid, setIncludePaid] = useState(false);
  const status = includePaid ? "AUTHORISED,PAID" : "AUTHORISED";
  const inv = useApi<{ invoices: InvoiceRow[]; hasMore: boolean }>(
    `/api/${org}/invoices?contactId=${contact.id}&type=${type}&status=${status}`,
  );
  const aged = useApi<{ totals: Buckets & { overdue: number; total: number } }>(`/api/${org}/aged?contactId=${contact.id}&type=${type}`);

  // Newest first when paid history is included; oldest due first otherwise.
  const rows = [...(inv.data?.invoices ?? [])];
  if (includePaid) rows.sort((a, b) => b.date.localeCompare(a.date));

  return (
    <>
      <div className="filters">
        <button className="btn" onClick={onBack}>← Back to search</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>{contact.name}</h2>
      </div>
      <div className="filters">
        <TypeToggle value={type} onChange={setType} />
        <label className="check">
          <input type="checkbox" checked={includePaid} onChange={(e) => setIncludePaid(e.target.checked)} />
          Include paid
        </label>
      </div>

      <ErrorBox error={aged.error || inv.error} />
      {aged.data && (
        <div className="aging-cards">
          {BUCKET_LABELS.map(([k, label]) => (
            <div key={k} className={k === "d90plus" && aged.data!.totals[k] > 0 ? "card danger" : "card"}>
              <span className="muted">{label}</span>
              <b>{fmt(aged.data!.totals[k])}</b>
            </div>
          ))}
          <div className="card total">
            <span className="muted">Total due</span>
            <b>{fmt(aged.data.totals.total)}</b>
          </div>
        </div>
      )}

      <Loading on={inv.loading && !inv.data} />
      {inv.data && (
        <>
          {inv.data.hasMore && <p className="muted">Showing the first 5,000.</p>}
          <InvoiceTable rows={rows} onOpen={onOpenInvoice} showContact={false} showStatus={includePaid} />
        </>
      )}
    </>
  );
}
