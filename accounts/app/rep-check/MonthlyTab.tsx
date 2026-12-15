"use client";

import { Fragment, useMemo, useState } from "react";
import { ErrorBox, Loading, SortTh, fmt, sortRows, useApi, useSort } from "../ui/shared";
import { monthName, repeatingEditUrl, type DueRow, type FixRow } from "@/lib/rep-check";

// Repeating check — Monthly report tab (owner, 14 Oct 2026): the report ix saves by itself on the repeating run day
// (the 30th, from 10:00). lib/rep-check-monthly.ts builds it; lib/rep-check.ts has the rules.

interface Report { month: string; builtAt: string; notBilled: DueRow[]; nextDue: DueRow[]; fixes: FixRow[]; errors: string[]; preview?: boolean }

const monText = (ym: string, add = 0) => {
  let [y, m] = ym.split("-").map(Number);
  m += add;
  if (m > 12) { m -= 12; y++; }
  return `${monthName(m)} ${y}`;
};

// showRef: a sortable Reference column, for TF only (TF has teams inside; the others are split by the team buttons — owner, 25 Nov 2026)
export function MonthlyTab({ shortCodes, keep, isAccounts, thisMonth, showRef }: {
  shortCodes: Record<string, string>;
  keep: (r: { org: string; id: string; ref: string; site: string; text: string }) => boolean; // page filters
  isAccounts: boolean;
  thisMonth: string;
  showRef: boolean;
}) {
  const [build, setBuild] = useState<string | null>(null);
  const { data, error, loading } = useApi<{ reports: Report[] }>(build ? `/api/rep-check/monthly?build=${build}` : "/api/rep-check/monthly");
  const [pick, setPick] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const reports = data?.reports ?? [];
  const rep = reports.find((r) => r.month === pick) ?? reports[0];
  const link = (o: string, id: string) => (shortCodes[o] ? repeatingEditUrl(shortCodes[o], id) : "");

  const refSort = useSort(null);
  const byRef = <T extends { ref: string }>(rows: T[]) => (showRef ? sortRows(rows, refSort.sort, (r, k) => (k === "ref" ? r.ref.toLowerCase() : "")) : rows);
  const nb = byRef(useMemo(() => (rep?.notBilled ?? []).filter((d) => keep({ ...d, text: d.item })), [rep, keep]));
  const nd = byRef(useMemo(() => (rep?.nextDue ?? []).filter((d) => keep({ ...d, text: d.item })), [rep, keep]));
  const fx = byRef(useMemo(() => (rep?.fixes ?? []).filter((f) => keep({ ...f, text: f.issues.map((i) => i.text).join(" ") })), [rep, keep]));
  const refTh = showRef ? <SortTh label="Reference" k="ref" sort={refSort.sort} onSort={refSort.toggle} /> : null;
  const cols = showRef ? 1 : 0;
  const all = [...nb, ...nd, ...fx];

  const tick = (id: string, on: boolean) => setTicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const open = () => {
    const seen = new Set<string>();
    const list = all.filter((r) => ticked.has(r.id) && !seen.has(r.id) && seen.add(r.id));
    if (!list.length) return window.alert("Nothing ticked — tick the invoices first (or Select all).");
    if (list.length > 20 && !window.confirm(`Open ${list.length} Xero tabs at once?`)) return;
    let blocked = 0;
    for (const r of list) { const u = link(r.org, r.id); if (u && !window.open(u, "_blank")) blocked++; }
    if (blocked) window.alert(`${blocked} tab(s) were blocked — allow pop-ups for this page and press again.`);
  };

  const dueTable = (rows: DueRow[], empty: string) => (
    <div className="table-scroll">
      <table>
        <thead><tr><th className="ckcol"></th><th>Org</th><th>Site</th>{refTh}<th>Item</th><th>Due</th><th className="num">Per service</th></tr></thead>
        <tbody>
          {rows.map((d, n) => (
            <tr key={`${d.id}-${n}`}>
              <td className="ckcol"><input type="checkbox" className="pdfck" checked={ticked.has(d.id)} onChange={(e) => tick(d.id, e.target.checked)} /></td>
              <td className="muted">{d.org}</td>
              <td style={{ whiteSpace: "normal", maxWidth: 380 }}>
                {d.site} <span className="muted small">{d.ref}</span>
                {link(d.org, d.id) && <> <a className="small" href={link(d.org, d.id)} target="_blank" rel="noopener noreferrer">open in Xero ↗</a></>}
              </td>
              {showRef && <td>{d.ref}</td>}
              <td style={{ whiteSpace: "normal", maxWidth: 380 }}>{d.item}</td>
              <td style={{ whiteSpace: "pre-wrap" }}>{d.dueText ?? d.due}{d.warn && <div className="small danger">⚠ {d.warn}</div>}</td>
              <td className="num">{d.perService == null ? "" : fmt(d.perService)}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={6 + cols} className="muted">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      <p className="hint">
        Built by itself on the 30th (February: the last day) from 10:00, after that month&apos;s invoices have gone out, and saved here.
        {" "}Due extras = due lines with no amount on the repeating invoice (a line with an amount is billed every month).
      </p>
      <div className="filters stickybar" style={{ alignItems: "center" }}>
        {reports.length > 0 && !rep?.preview && (
          <div className="seg">
            {reports.map((r) => <button key={r.month} className={rep?.month === r.month ? "on" : ""} onClick={() => setPick(r.month)}>{monText(r.month)}</button>)}
          </div>
        )}
        {isAccounts && (build
          ? <button className="btn" onClick={() => setBuild(null)}>Back to saved reports</button>
          : <button className="btn" onClick={() => setBuild(thisMonth)} title="Builds this month's report from Xero now — shown here only, not saved">Preview now (not saved)</button>)}
        <button className="btn" onClick={() => setTicked(new Set(all.map((r) => r.id)))}>Select all</button>
        <button className="btn" onClick={() => setTicked(new Set())}>Clear</button>
        <button className="btn primary" onClick={open}>Open ticked in Xero ({new Set(all.filter((r) => ticked.has(r.id)).map((r) => r.id)).size})</button>
      </div>
      <ErrorBox error={error || (rep?.errors.length ? rep.errors.join(" · ") : "")} />
      <Loading on={loading} />
      {loading && build && <p className="hint">Reading the repeating invoices and this month&apos;s invoices from Xero — about 30 seconds.</p>}
      {!loading && !rep && <p className="muted">No report yet — the first one is saved on the next run day (30th, from 10:00).</p>}
      {rep && (
        <>
          <p className="hint">
            {rep.preview ? <b>Preview — not saved. </b> : null}
            {monText(rep.month)} report, built {new Date(rep.builtAt).toLocaleString("en-AU", { timeZone: "Australia/Sydney" })}.
          </p>
          <h3 style={{ margin: "14px 0 2px" }}>1. Due in {monText(rep.month)} — not billed on the {monText(rep.month)} invoice ({nb.length})</h3>
          <p className="hint">The invoice sent on the run day has no amount line for this work (same per-service price or naming the work).</p>
          {dueTable(nb, "Everything due was billed")}
          <h3 style={{ margin: "22px 0 2px" }}>2. Due in {monText(rep.month, 1)} — extras ({nd.length})</h3>
          {dueTable(nd, "No extras due next month")}
          <h3 style={{ margin: "22px 0 2px" }}>3. To fix for the {monText(rep.month, 1)} invoice — * lines ({fx.length})</h3>
          <div className="table-scroll">
            <table>
              <thead><tr>{refTh}<th>Line</th><th className="num">Amount</th><th>What to do</th></tr></thead>
              <tbody>
                {fx.map((f) => (
                  <Fragment key={f.id}>
                    <tr className="group-head">
                      <td colSpan={3 + cols}>
                        <input type="checkbox" className="pdfck" checked={ticked.has(f.id)} onChange={(e) => tick(f.id, e.target.checked)} />
                        {f.site} <span className="muted small">{f.org} · {f.ref}</span>
                        {link(f.org, f.id) && <> <a className="small" href={link(f.org, f.id)} target="_blank" rel="noopener noreferrer">open in Xero ↗</a></>}
                      </td>
                    </tr>
                    {f.issues.map((i, n) => (
                      <tr key={n}>
                        {showRef && <td className="muted">{f.ref}</td>}
                        <td style={{ whiteSpace: "normal", maxWidth: 620 }}>{i.text}</td>
                        <td className="num">{fmt(i.amount)}</td>
                        <td style={{ whiteSpace: "normal" }} className="danger">{i.why}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
                {fx.length === 0 && <tr><td colSpan={3 + cols} className="muted">Nothing to fix</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
