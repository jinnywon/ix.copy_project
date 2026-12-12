"use client";

import { useState } from "react";
import { ErrorBox, Loading, fmt, useApi } from "./shared";

interface Line { kind: "heading" | "row" | "total" | "highlight"; label: string; amount: number | null; amounts?: (number | null)[] }

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Quick ranges, computed in local (Sydney) time. Australian FY starts 1 July. */
function presets(): { label: string; from: string; to: string; months?: boolean }[] {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const fyStart = m >= 6 ? y : y - 1;
  return [
    { label: "This month", from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) },
    { label: "Last month", from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) },
    // owner, 13 Nov 2026: the last three whole months side by side (Aug, Sep, Oct)
    { label: "Last 3 months", from: iso(new Date(y, m - 3, 1)), to: iso(new Date(y, m, 0)), months: true },
    { label: "This FY", from: `${fyStart}-07-01`, to: `${fyStart + 1}-06-30` },
    { label: "Last FY", from: `${fyStart - 1}-07-01`, to: `${fyStart}-06-30` },
  ];
}

export function PnlTab({ org }: { org: string }) {
  const quick = presets();
  const [from, setFrom] = useState(quick[0].from);
  const [to, setTo] = useState(quick[0].to);
  const [showDetail, setShowDetail] = useState(true);
  const [months, setMonths] = useState(false);
  const valid = from && to && from <= to;
  const { data, error, loading } = useApi<{ titles: string[]; lines: Line[]; columns?: string[] }>(
    valid ? `/api/${org}/pnl?from=${from}&to=${to}${months ? "&compare=month" : ""}` : null,
  );
  const cols = months ? data?.columns ?? [] : [];

  const lines = (data?.lines ?? []).filter((l) => showDetail || l.kind !== "row");

  return (
    <>
      <div className="filters">
        <label>From<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setMonths(false); }} /></label>
        <label>To<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setMonths(false); }} /></label>
        <div className="seg">
          {quick.map((p) => (
            <button key={p.label} className={p.from === from && p.to === to && !!p.months === months ? "on" : ""} onClick={() => { setFrom(p.from); setTo(p.to); setMonths(!!p.months); }}>
              {p.label}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={showDetail} onChange={(e) => setShowDetail(e.target.checked)} />
          Show accounts
        </label>
      </div>

      {!valid && <div className="error">Check the date range</div>}
      <ErrorBox error={error} />
      <Loading on={loading} />

      {data && !loading && (
        <>
          <p className="muted">{data.titles.slice(1).join(" · ")}</p>
          <table className={cols.length ? "pnl pnl-months" : "pnl"}>
            {cols.length > 0 && (
              <thead>
                <tr><th></th>{cols.map((c) => <th key={c} className="num">{c}</th>)}<th className="num">Total</th></tr>
              </thead>
            )}
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className={`pnl-${l.kind}`}>
                  <td>{l.label}</td>
                  {cols.map((c, k) => {
                    const a = l.kind === "heading" ? null : l.amounts?.[k] ?? null;
                    return <td key={c} className={`num ${l.kind === "highlight" && (a ?? 0) < 0 ? "danger" : ""}`}>{fmt(a)}</td>;
                  })}
                  <td className={`num ${l.kind === "highlight" && (l.amount ?? 0) < 0 ? "danger" : ""}`}>{fmt(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
