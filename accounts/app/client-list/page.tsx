"use client";

import { useEffect, useState } from "react";
import { ErrorBox, Loading } from "../ui/shared";
import { TopBar, type Me } from "../ui/TopBar";
import { BASE_PATH } from "@/lib/base";

// Commercial Client List (owner, 14 Oct 2026 — XERO bar "Extract repeating"): one company's commercial clients from
// its repeating invoices + the Google Contacts label (CSV) → Excel in Brian's "Xmas Schedule" layout. Read only.

const ORGS = ["TCCS", "TPM", "SOR", "TF"];
interface Report {
  rows: number; google: boolean; googleLabels?: string[]; googleError?: string;
  counts: { unmatched: number; blankScope: number; doubts: number };
  unmatched: string[]; blankScope: string[]; doubts: { name: string; doubts: string[] }[];
}

export default function ClientListPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [org, setOrg] = useState("TCCS");
  const [gs, setGs] = useState<{ configured: boolean; connected: boolean; email: string; labels?: string[]; error?: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [sq, setSq] = useState<{ busy: boolean; error: string; report: Record<string, [number, number]> | null }>({ busy: false, error: "", report: null });

  useEffect(() => {
    fetch(`${BASE_PATH}/api/me`).then((r) => (r.ok ? r.json() : null)).then(setMe);
    const m = /[?&]org=(TCCS|TPM|SOR|TF)/i.exec(window.location.search);
    if (m) setOrg(m[1].toUpperCase());
    const g = /[?&]google=([^&]+)/.exec(window.location.search);
    if (g) setNotice(g[1] === "connected" ? "Google Contacts connected." : `Google connection did not finish (${decodeURIComponent(g[1])}).`);
  }, []);
  useEffect(() => {
    fetch(`${BASE_PATH}/api/google/status?org=${org}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then(setGs).catch(() => setGs(null));
  }, [org]);

  const build = async () => {
    setBusy(true); setError(""); setReport(null);
    try {
      const fd = new FormData();
      fd.set("org", org);
      const res = await fetch(`${BASE_PATH}/api/client-list`, { method: "POST", body: fd });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
      const h = res.headers.get("X-Report");
      if (h) setReport(JSON.parse(decodeURIComponent(h)));
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${org}_Commercial_List.xlsx`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Accounts repeating Clients (same quotes) — owner, 1 Nov 2026
  const sameQuotes = async () => {
    setSq({ busy: true, error: "", report: null });
    try {
      const res = await fetch(`${BASE_PATH}/api/client-list/same-quotes`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
      const h = res.headers.get("X-Report");
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Same_Quotes.xlsx";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
      setSq({ busy: false, error: "", report: h ? JSON.parse(decodeURIComponent(h)) : null });
    } catch (e) {
      setSq({ busy: false, error: e instanceof Error ? e.message : String(e), report: null });
    }
  };

  return (
    <main className="wrap wide">
      <TopBar me={me} active="client-list" />
      <h2 style={{ margin: "4px 0 2px" }}>Commercial Client List (Extract repeating)</h2>
      <p className="hint">
        One row per commercial client from the company&apos;s repeating invoices: Name, Address, Scope (frequency only) — and Contact / Name
        {" "}from the Google Contacts label. LAST CLEAN 2026 / FIRST CLEAN 2027 stay empty. Read-only: nothing is changed in Xero or Google.
        {" "}SOR / TF: only &quot;*&quot; names (commercial), not strata.
      </p>

      <div className="filters" style={{ alignItems: "center" }}>
        <div className="seg">
          {ORGS.map((o) => <button key={o} className={org === o ? "on" : ""} onClick={() => setOrg(o)}>{o}</button>)}
        </div>
      </div>

      {notice && <p className="hint"><b>{notice}</b></p>}
      <div style={{ marginBottom: 12 }}>
        {gs?.connected ? (
          <p className="hint" style={{ margin: 0 }}>
            Contact / Name come from Google Contacts ({gs.email || "connected"}) — labels for {org}:{" "}
            {gs.labels?.length ? gs.labels.join(", ") : <b className="danger">none found (a label must start with &quot;{org}&quot;)</b>}
            {gs.error ? <span className="danger"> · {gs.error}</span> : null}
          </p>
        ) : (
          <p className="hint" style={{ margin: 0 }}>
            <b>Google Contacts is not connected</b> — Contact / Name stay empty (yellow).{" "}
            {!gs?.configured ? "The Google setup on the server is not finished yet." : me?.isAccounts
              ? <a className="btn" href={`${BASE_PATH}/api/google/connect`}>Connect Google (timelessclean5000@gmail.com, read only)</a>
              : "Ask Accounts to connect it."}
          </p>
        )}
      </div>

      <button className="btn primary" onClick={build} disabled={busy}>{busy ? "Building…" : `⬇ Download ${org}_Commercial_List.xlsx`}</button>
      <ErrorBox error={error} />
      <Loading on={busy} />

      {report && (
        <div style={{ marginTop: 16 }}>
          <div className="summary">
            <div><span className="muted">Rows</span><b>{report.rows}</b></div>
            <div><span className="muted">No contact match (yellow)</span><b className="danger">{report.counts.unmatched}</b></div>
            <div><span className="muted">Blank scope</span><b>{report.counts.blankScope}</b></div>
            <div><span className="muted">To check</span><b>{report.counts.doubts}</b></div>
          </div>
          {!report.google && <p className="hint">Google Contacts was not used — Contact / Name are empty (yellow).{report.googleError ? ` (${report.googleError})` : ""}</p>}
          {report.googleLabels?.length ? <p className="hint">Google labels used: {report.googleLabels.join(", ")}</p> : null}
          <p className="hint">The full list is on the &quot;Report&quot; sheet of the Excel file.</p>
          {report.doubts.length > 0 && (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Client</th><th>To check</th></tr></thead>
                <tbody>
                  {report.doubts.map((d) => (
                    <tr key={d.name}><td>{d.name}</td><td style={{ whiteSpace: "normal" }}>{d.doubts.join(" · ")}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <hr style={{ margin: "28px 0 16px" }} />
      <h2 style={{ margin: "4px 0 2px" }}>Accounts repeating Clients (same quotes)</h2>
      <p className="hint">
        Every repeating invoice of SOR / TF / TCCS / TPM whose regular amount is the same as another client&apos;s in that company —
        {" "}a bank line of that amount then matches several invoices. Regular amount = the lines above the dashed line (the extras
        {" "}under it are left out; no dashed line: every line except &quot;ex…&quot; items). One sheet per company, same amounts together.
        {" "}Goal: change the quotes so no two clients have the same amount. From Invoice Review&apos;s Xero copy; read only.
      </p>
      <button className="btn primary" onClick={sameQuotes} disabled={sq.busy}>{sq.busy ? "Building…" : "⬇ Download Same_Quotes.xlsx"}</button>
      <ErrorBox error={sq.error} />
      <Loading on={sq.busy} />
      {sq.report && (
        <div className="summary" style={{ marginTop: 12 }}>
          {Object.entries(sq.report).map(([o, [g, n]]) => (
            <div key={o}><span className="muted">{o}</span><b className={g ? "danger" : ""}>{g ? `${g} amounts · ${n} clients` : "none"}</b></div>
          ))}
        </div>
      )}
    </main>
  );
}
