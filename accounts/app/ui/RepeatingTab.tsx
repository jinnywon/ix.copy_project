"use client";

import { useState } from "react";
import { BASE_PATH } from "@/lib/base";
import { ErrorBox, Loading, SortTh, byField, fmt, sortRows, useApi, useSort } from "./shared";

interface Summary {
  templates: number; perRun: number; perRunNet: number; monthly: number; monthlyNet: number;
  willBe: { draft: number; approved: number; approvedAndSent: number };
  frequencies: { label: string; count: number; perRun: number }[];
  nextRun: string;
}
interface Row { key: string; name: string; source: "custom" | "oauth"; summary?: Summary; error?: string }
interface Resp { today: string; oauthConfigured: boolean; rows: Row[] }

interface Template {
  id: string; contact: string; reference: string; schedule: string; nextRun: string; willBe: string;
  total: number; net: number; monthly: number; monthlyNet: number;
}

/** Every active repeating sales invoice of the selected organisation. */
function TemplateList({ org, gst, fresh }: { org: string; gst: boolean; fresh: number }) {
  const [q, setQ] = useState("");
  const { sort, toggle } = useSort();
  const list = useApi<{ rows: Template[] }>(`/api/${org}/repeating-list${fresh ? `?n=${fresh}` : ""}`);
  const term = q.trim().toLowerCase();
  const rows = (list.data?.rows ?? []).filter((r) => !term || `${r.contact} ${r.reference}`.toLowerCase().includes(term));
  return (
    <>
      <h3 style={{ marginTop: 28 }}>{org} — repeating invoices</h3>
      <div className="filters">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search contact or reference" style={{ minWidth: 260 }} />
        {list.data && <span className="muted">{rows.length} of {list.data.rows.length}</span>}
      </div>
      <ErrorBox error={list.error} />
      <Loading on={list.loading && !list.data} />
      {list.data && (
        <div className="table-scroll" style={{ maxHeight: 620 }}>
          <table>
            <thead>
              <tr>
                <SortTh label="Contact" k="contact" sort={sort} onSort={toggle} />
                <SortTh label="Reference" k="reference" sort={sort} onSort={toggle} />
                <SortTh label="One run" k={gst ? "total" : "net"} sort={sort} onSort={toggle} className="num" />
                <SortTh label="Per month" k={gst ? "monthly" : "monthlyNet"} sort={sort} onSort={toggle} className="num" />
                <SortTh label="Repeats" k="schedule" sort={sort} onSort={toggle} />
                <SortTh label="Next run" k="nextRun" sort={sort} onSort={toggle} />
                <SortTh label="Invoice will be" k="willBe" sort={sort} onSort={toggle} />
              </tr>
            </thead>
            <tbody>
              {sortRows(rows, sort, byField).map((r) => (
                <tr key={r.id}>
                  <td>{r.contact}</td>
                  <td>{r.reference}</td>
                  <td className="num">{fmt(gst ? r.total : r.net)}</td>
                  <td className="num">{fmt(gst ? r.monthly : r.monthlyNet)}</td>
                  <td className="muted">{r.schedule}</td>
                  <td>{r.nextRun}</td>
                  <td className="muted">{r.willBe}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function RepeatingTab({ org, isAccounts }: { org: string; isAccounts: boolean }) {
  const [fresh, setFresh] = useState(0);
  const [gst, setGst] = useState(true);
  const { data, error, loading } = useApi<Resp>(`/api/repeating${fresh ? `?fresh=1&n=${fresh}` : ""}`);

  const ok = (data?.rows ?? []).filter((r) => r.summary);
  const monthly = (s: Summary) => (gst ? s.monthly : s.monthlyNet);
  const total = ok.reduce((a, r) => a + monthly(r.summary!), 0);

  const disconnect = async (r: Row) => {
    if (!window.confirm(`Disconnect ${r.name} from this app? (Nothing in Xero is deleted.)`)) return;
    await fetch(`${BASE_PATH}/api/xero/disconnect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenantId: r.key }),
    });
    setFresh((n) => n + 1);
  };

  return (
    <>
      <div className="filters">
        <div className="seg">
          <button className={gst ? "on" : ""} onClick={() => setGst(true)}>Incl. GST</button>
          <button className={!gst ? "on" : ""} onClick={() => setGst(false)}>Excl. GST</button>
        </div>
        <button className="btn" onClick={() => setFresh((n) => n + 1)} disabled={loading}>Refresh</button>
        {isAccounts && data?.oauthConfigured && (
          <a className="btn primary" href={`${BASE_PATH}/api/xero/connect`}>+ Connect Xero organisation</a>
        )}
      </div>

      <ErrorBox error={error} />
      <Loading on={loading && !data} />

      {data && (
        <>
          <div className="summary">
            <div><span className="muted">All organisations — per month</span><b>{fmt(total)}</b></div>
            <div><span className="muted">Active templates</span><b>{ok.reduce((a, r) => a + r.summary!.templates, 0)}</b></div>
          </div>
          <p className="hint">
            Active repeating sales invoices (not deleted, not past their end date). &quot;Per month&quot; converts weekly or
            quarterly schedules to a monthly amount; &quot;One run&quot; is every template invoiced once.
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Organisation</th>
                  <th className="num">Templates</th>
                  <th className="num">One run</th>
                  <th className="num">Per month</th>
                  <th>Invoice will be</th>
                  <th>Schedules</th>
                  <th>Next run</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.key}>
                    <td className="strong">
                      {r.name}
                      {r.source === "oauth" && <span className="muted"> · connected</span>}
                    </td>
                    {r.summary ? (
                      <>
                        <td className="num">{r.summary.templates}</td>
                        <td className="num">{fmt(gst ? r.summary.perRun : r.summary.perRunNet)}</td>
                        <td className="num strong">{fmt(monthly(r.summary))}</td>
                        <td className="muted">
                          {[
                            r.summary.willBe.draft && `${r.summary.willBe.draft} draft`,
                            r.summary.willBe.approved && `${r.summary.willBe.approved} approved`,
                            r.summary.willBe.approvedAndSent && `${r.summary.willBe.approvedAndSent} approved & sent`,
                          ].filter(Boolean).join(" · ")}
                        </td>
                        <td className="muted">{r.summary.frequencies.map((f) => `${f.label} ×${f.count}`).join(", ")}</td>
                        <td>{r.summary.nextRun}</td>
                      </>
                    ) : (
                      <td colSpan={6} className="danger">{r.error}</td>
                    )}
                    <td>
                      {isAccounts && r.source === "oauth" && (
                        <button className="btn" onClick={() => disconnect(r)}>Disconnect</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {isAccounts && !data.oauthConfigured && (
            <p className="hint">
              To add another Xero organisation for free, set XERO_OAUTH_CLIENT_ID / XERO_OAUTH_CLIENT_SECRET (see README).
            </p>
          )}
        </>
      )}
      <TemplateList key={org} org={org} gst={gst} fresh={fresh} />
    </>
  );
}
