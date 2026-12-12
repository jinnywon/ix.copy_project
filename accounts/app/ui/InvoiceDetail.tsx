"use client";

import { useEffect } from "react";
import { ErrorBox, Loading, StatusBadge, fmt, useApi } from "./shared";

interface Detail {
  id: string; number: string; reference: string; type: string; status: string;
  contact: string; contactEmail: string; date: string; dueDate: string; fullyPaidOn: string; sentToContact: boolean;
  subTotal: number; tax: number; total: number; amountDue: number; amountPaid: number; amountCredited: number;
  lines: { description: string; quantity: number; unitAmount: number; amount: number; accountCode: string }[];
  payments: { id: string; date: string; amount: number; reference: string }[];
  credits: { id: string; number: string; date: string; amount: number }[];
}

export function InvoiceDetail({ org, id, onClose }: { org: string; id: string; onClose: () => void }) {
  const { data, error, loading } = useApi<{ invoice: Detail }>(`/api/${org}/invoices/${id}`);
  const inv = data?.invoice;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Deep link into Xero for anything this app doesn't show (opens in the org the user is logged into).
  const xeroUrl = inv
    ? inv.type === "ACCPAY"
      ? `https://go.xero.com/AccountsPayable/View.aspx?InvoiceID=${inv.id}`
      : `https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${inv.id}`
    : "";

  return (
    <div className="overlay" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>{inv ? `${inv.number || "(no number)"}` : "Invoice"}</h2>
          <button className="btn" onClick={onClose}>Close ✕</button>
        </div>
        <ErrorBox error={error} />
        <Loading on={loading} />
        {inv && (
          <>
            <p style={{ marginTop: 0 }}>
              <StatusBadge status={inv.status} /> <strong>{inv.contact}</strong>
              {inv.contactEmail && <span className="muted"> · {inv.contactEmail}</span>}
            </p>
            <div className="kv">
              <span>Reference</span><b>{inv.reference || "—"}</b>
              <span>Date</span><b>{inv.date}</b>
              <span>Due</span><b>{inv.dueDate}</b>
              {inv.fullyPaidOn && (<><span>Paid on</span><b>{inv.fullyPaidOn}</b></>)}
              <span>Sent</span><b>{inv.sentToContact ? "Yes" : "No"}</b>
            </div>

            <div className="aging-cards">
              <div className="card"><span className="muted">Total</span><b>{fmt(inv.total)}</b></div>
              <div className="card"><span className="muted">Paid</span><b>{fmt(inv.amountPaid)}</b></div>
              {inv.amountCredited > 0 && <div className="card"><span className="muted">Credited</span><b>{fmt(inv.amountCredited)}</b></div>}
              <div className={inv.amountDue > 0 ? "card danger" : "card"}><span className="muted">Amount due</span><b>{fmt(inv.amountDue)}</b></div>
            </div>

            <h3>Payments</h3>
            {inv.payments.length === 0 && inv.credits.length === 0 ? (
              <p className="muted">None</p>
            ) : (
              <table>
                <thead><tr><th>Date</th><th>Type</th><th>Reference</th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {inv.payments.map((p) => (
                    <tr key={p.id}><td>{p.date}</td><td>Payment</td><td className="muted">{p.reference}</td><td className="num">{fmt(p.amount)}</td></tr>
                  ))}
                  {inv.credits.map((c) => (
                    <tr key={c.id}><td>{c.date}</td><td>Credit note</td><td className="muted">{c.number}</td><td className="num">{fmt(c.amount)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}

            <h3>Lines</h3>
            <table>
              <thead><tr><th>Description</th><th className="num">Qty</th><th className="num">Unit</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {inv.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="wrap-text">{l.description}</td>
                    <td className="num">{l.quantity || ""}</td>
                    <td className="num">{l.unitAmount ? fmt(l.unitAmount) : ""}</td>
                    <td className="num">{l.amount ? fmt(l.amount) : ""}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td colSpan={3}>Subtotal</td><td className="num">{fmt(inv.subTotal)}</td></tr>
                <tr><td colSpan={3}>GST</td><td className="num">{fmt(inv.tax)}</td></tr>
                <tr><td colSpan={3}><strong>Total</strong></td><td className="num"><strong>{fmt(inv.total)}</strong></td></tr>
              </tfoot>
            </table>

            <p><a href={xeroUrl} target="_blank" rel="noreferrer">Open in Xero ↗</a></p>
          </>
        )}
      </aside>
    </div>
  );
}
