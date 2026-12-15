"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ErrorBox, Loading, SortTh, fmt, sortRows, useApi, useSort } from "../ui/shared";
import { TopBar, type Me } from "../ui/TopBar";
import { MonthlyTab } from "./MonthlyTab";
import { BASE_PATH } from "@/lib/base";
import { codeInTeam, monthName, refCodes, refInTeam, repeatingEditUrl, type DueRow, type FixRow, type TaxRow, type Ym } from "@/lib/rep-check";

// Repeating check (owner, 14 Oct 2026) — read only. 1) star lines to fix on S1–S5 repeating invoices that invoice this
// month; 2) every line saying when periodic work is due. Rules: lib/rep-check.ts.

interface Resp { month: Ym; today: string; shortCodes: Record<string, string>; errors: string[]; fixes: FixRow[]; dues: DueRow[]; codes?: string[]; tax?: TaxRow[] }
type Mode = "fix" | "due" | "monthly";
const ORGS = ["All", "SOR", "TF", "TPM", "TCCS"];
// S1–S5 by the reference codes (lib/rep-check.ts refInTeam; S4 also G24, G4P; S35 in S5, not S3); TF = the TeamForce organisation
const TEAMS = ["All", "S1", "S2", "S3", "S4", "S5", "TF"];
const teamOK = (team: string, org: string, ref: string) =>
  team === "All" || (team === "TF" ? org === "TF" : refInTeam(team, ref));
const STATES: [string, string][] = [["all", "All"], ["this", "Due this month"], ["next", "Due next month"], ["passed", "Next due passed"]];
const STATE_TEXT: Record<string, string> = { this: "Due this month", next: "Due next month", passed: "Next due passed", "": "" };

export default function RepCheckPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [mode, setMode] = useState<Mode>("fix");
  const [org, setOrg] = useState("All");
  const [team, setTeam] = useState("All");
  const [state, setState] = useState("all");
  const [q, setQ] = useState("");
  const { data, error, loading, reload } = useApi<Resp>("/api/rep-check");
  const allCodes = useMemo(() => data?.codes ?? [...new Set([...(data?.dues ?? []), ...(data?.fixes ?? [])].flatMap((r) => refCodes(r.ref)))], [data]);
  const dueSort = useSort({ key: "state", dir: "asc" });
  const fixSort = useSort(null);
  // Reference column only for TF: TF has teams inside, the others are split by the team buttons (owner, 25 Nov 2026)
  const showRef = org === "TF" || team === "TF";

  // XERO bar "Repeating check 1p" opens this page with #ids=… — only the repeating invoices on that Xero list page
  // (owner, 14 Oct 2026: test one page at a time).
  const [only, setOnly] = useState<Set<string> | null>(null);
  useEffect(() => {
    fetch(`${BASE_PATH}/api/me`).then((r) => (r.ok ? r.json() : null)).then(setMe);
    const m = /[#&]ids=([0-9a-fA-F,-]+)/.exec(window.location.hash);
    if (m) setOnly(new Set(m[1].toLowerCase().split(",").filter(Boolean)));
  }, []);
  const showAll = () => {
    setOnly(null);
    history.replaceState(null, "", window.location.pathname + window.location.search);
  };
  const inOnly = (id: string) => !only || only.has(id.toLowerCase());

  // ticked repeating invoices (by id) — one set per tab; ticking a Due line ticks its invoice
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [tickedDue, setTickedDue] = useState<Set<string>>(new Set());
  const flip = (set: typeof setTicked) => (id: string, on: boolean) => set((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const tick = flip(setTicked), tickDue = flip(setTickedDue);
  const openTicked = (rows: { org: string; id: string }[], picked: Set<string>) => {
    const seen = new Set<string>();
    const list = rows.filter((f) => picked.has(f.id) && !seen.has(f.id) && seen.add(f.id));
    if (!list.length) return window.alert("Nothing ticked — tick the invoices first (or Select all).");
    if (list.length > 20 && !window.confirm(`Open ${list.length} Xero tabs at once?`)) return;
    let blocked = 0;
    for (const f of list) {
      const u = link(f.org, f.id);
      if (!u) continue;
      const w = window.open(u, "_blank");
      if (!w) blocked++;
    }
    if (blocked) window.alert(`${blocked} tab(s) were blocked — allow pop-ups for this page (icon at the right of the address bar) and press again.`);
  };

  const ql = q.trim().toLowerCase();
  // the same organisation / team / search / 1p filters for the Monthly report tab
  const keepRow = useCallback((r: { org: string; id: string; ref: string; site: string; text: string }) =>
    inOnly(r.id) && (org === "All" || r.org === org) && teamOK(team, r.org, r.ref)
    && (!ql || r.site.toLowerCase().includes(ql) || r.text.toLowerCase().includes(ql)), [org, team, ql, only]);
  const link = (o: string, id: string) => (data?.shortCodes[o] ? repeatingEditUrl(data.shortCodes[o], id) : "");

  const fixes = useMemo(() => (data?.fixes ?? []).filter((f) =>
    inOnly(f.id)
    && (org === "All" || f.org === org)
    && teamOK(team, f.org, f.ref)
    && (!ql || f.site.toLowerCase().includes(ql) || f.issues.some((i) => i.text.toLowerCase().includes(ql)))), [data, org, team, ql, only]);

  // every repeating invoice must be Tax Exclusive (owner, 15 Oct 2026) — shown live at the top of Review
  const tax = useMemo(() => (data?.tax ?? []).filter((t) => keepRow({ ...t, text: "" })), [data, keepRow]);

  const dues = useMemo(() => (data?.dues ?? []).filter((d) =>
    inOnly(d.id)
    && (org === "All" || d.org === org)
    && teamOK(team, d.org, d.ref)
    && (state === "all" || d.state === state)
    && (!ql || d.site.toLowerCase().includes(ql) || d.item.toLowerCase().includes(ql))), [data, org, team, state, ql, only]);
  // this month's due work first (owner, 14 Oct 2026), then next-due dates already passed, then next month
  const STATE_ORDER: Record<string, number> = { this: 0, passed: 1, next: 2, "": 3 };
  const dueList = sortRows(dues, dueSort.sort, (d, k) =>
    k === "site" ? d.site.replace(/^[=*\s]+/, "").toLowerCase()
      : k === "ref" ? d.ref.toLowerCase()
      : k === "item" ? d.item.toLowerCase()
      : k === "due" ? d.due
      : k === "ps" ? d.perService ?? -1
      : k === "amount" ? d.amount
      : k === "state" ? STATE_ORDER[d.state]
      : k === "org" ? d.org
      : "");

  const downloadCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["Org", "Site", "Reference", "Item", "Due", "Per service", "Line amount", "State", "Schedule warning"],
      ...dueList.map((d) => [d.org, d.site, d.ref, d.item, d.dueText ?? d.due, d.perService ?? "", d.amount, STATE_TEXT[d.state], d.warn ?? ""])];
    const blob = new Blob(["﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Due list ${data?.today ?? ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // Review: Reference column, sortable (owner, 25 Nov 2026)
  const fixList = sortRows(fixes, fixSort.sort, (f, k) => (k === "ref" ? f.ref.toLowerCase() : ""));

  const monthText = data ? `${monthName(data.month.m)} ${data.month.y}` : "this month";
  const issueCount = fixes.reduce((s, f) => s + f.issues.length, 0);

  return (
    <main className="wrap wide">
      <TopBar me={me} active="rep-check" />
      <h2 style={{ margin: "4px 0 2px" }}>Repeating check</h2>
      <p className="hint">Repeating invoices, live from Xero (saved copy up to 10 minutes old — Refresh reads now). Read-only: change things in Xero.</p>

      <div className="filters">
        <div className="seg">
          {ORGS.map((o) => <button key={o} className={org === o ? "on" : ""} onClick={() => setOrg(o)}>{o}</button>)}
        </div>
        <div className="seg">
          <button className={mode === "fix" ? "on" : ""} onClick={() => setMode("fix")}>Review</button>
          <button className={mode === "due" ? "on" : ""} onClick={() => setMode("due")}>Due list</button>
          <button className={mode === "monthly" ? "on" : ""} onClick={() => setMode("monthly")}>Monthly report (30th)</button>
        </div>
        <input className="search" placeholder="Search site or line…" value={q} onChange={(e) => setQ(e.target.value)} />
        {mode === "due" && <button className="btn" onClick={downloadCsv} disabled={!data}>⬇ Excel</button>}
        <button className="btn" onClick={reload} disabled={loading}>Refresh</button>
      </div>

      {only && (
        <div className="filters" style={{ alignItems: "center", background: "#fff7e6", padding: "8px 12px", borderRadius: 8 }}>
          <b>Only the {only.size} repeating invoices from the Xero list page (XERO bar &quot;Repeating check 1p&quot;)</b>
          <button className="btn" onClick={showAll}>Show all</button>
        </div>
      )}
      <ErrorBox error={error || (data?.errors.length ? data.errors.join(" · ") : "")} />
      <Loading on={loading && !data} />

      {mode === "monthly" && (
        <>
          <div className="seg" style={{ marginBottom: 10 }}>
            {TEAMS.map((t) => <button key={t} className={team === t ? "on" : ""} onClick={() => setTeam(t)}>{t}</button>)}
          </div>
          <TeamCodes codes={allCodes} />
          <MonthlyTab shortCodes={data?.shortCodes ?? {}} keep={keepRow} isAccounts={!!me?.isAccounts} thisMonth={(data?.today ?? new Date().toISOString()).slice(0, 7)} showRef={showRef} />
        </>
      )}

      {data && mode === "fix" && (
        <>
          <div className="seg" style={{ marginBottom: 10 }}>
            {TEAMS.map((t) => <button key={t} className={team === t ? "on" : ""} onClick={() => setTeam(t)}>{t}</button>)}
          </div>
          <TeamCodes codes={allCodes} />
          <p className="hint">
            S1–S5 repeating invoices (and every TeamForce one) whose next invoice is in {monthText}. Lines starting with * : <b>*</b> = extra of this month,
            {" "}<b>**</b> = last month&apos;s extra billed now (kept), <b>***</b> = older extra with the billing month (MM/YYYY) —
            {" "}this month = bill, earlier = delete. A * line with no date and no amount is a note and is left alone.
          </p>
          {tax.length > 0 && (
            <div className="error" style={{ marginBottom: 12 }}>
              <b>Not &quot;Tax Exclusive&quot; ({tax.length})</b> — every repeating invoice should be Amounts are: Tax Exclusive (all repeating invoices, not only this month's S1–S5).
              {tax.map((t) => (
                <div key={t.id}>
                  {t.org} · {t.site} <span className="small">{t.ref}</span> — <b>{t.amounts}</b>
                  {link(t.org, t.id) && <> <a className="small" href={link(t.org, t.id)} target="_blank" rel="noopener noreferrer">open in Xero ↗</a></>}
                </div>
              ))}
            </div>
          )}
          <div className="summary">
            <div><span className="muted">Repeating invoices to fix</span><b className="danger">{fixes.length}</b></div>
            <div><span className="muted">Lines</span><b>{issueCount}</b></div>
          </div>
          {/* owner, 14 Oct 2026: tick invoices (or Select all) and open the ticked ones in Xero at once */}
          <div className="filters stickybar" style={{ alignItems: "center" }}>
            <button className="btn" onClick={() => setTicked(new Set(fixes.map((f) => f.id)))}>Select all</button>
            <button className="btn" onClick={() => setTicked(new Set())}>Clear</button>
            <button className="btn primary" onClick={() => openTicked(fixes, ticked)}>Open ticked in Xero ({fixes.filter((f) => ticked.has(f.id)).length})</button>
            <span className="hint" style={{ margin: 0 }}>Opens one Xero tab per invoice — allow pop-ups for this page the first time.</span>
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr>
                {showRef && <SortTh label="Reference" k="ref" sort={fixSort.sort} onSort={fixSort.toggle} />}
                <th>Line</th><th className="num">Amount</th><th>What to do</th>
              </tr></thead>
              <tbody>
                {fixList.map((f) => (
                  <Fragment key={f.id}>
                    <tr className="group-head">
                      <td colSpan={showRef ? 4 : 3}>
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
                {fixes.length === 0 && <tr><td colSpan={showRef ? 4 : 3} className="muted">Nothing to fix</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {data && mode === "due" && (
        <>
          <div className="seg" style={{ marginBottom: 10 }}>
            {TEAMS.map((t) => <button key={t} className={team === t ? "on" : ""} onClick={() => setTeam(t)}>{t}</button>)}
          </div>
          <TeamCodes codes={allCodes} />
          <div className="seg" style={{ marginBottom: 10 }}>
            {STATES.map(([k, label]) => <button key={k} className={state === k ? "on" : ""} onClick={() => setState(k)}>{label}</button>)}
          </div>
          <p className="hint">
            Every repeating line for work that is not done every month and has its scheduled months written (&quot;Feb May Aug Nov&quot;, &quot;03 06 09 12&quot;,
            {" "}&quot;Due Dec&quot;, &quot;Next due Nov 2026&quot;); lines on HOLD are left out. All organisations. This month = {monthText}.
          </p>
          <div className="summary">
            <div><span className="muted">Lines</span><b>{dues.length}</b></div>
            <div><span className="muted">Due this month</span><b className="danger">{dues.filter((d) => d.state === "this").length}</b></div>
            <div><span className="muted">Due next month</span><b>{dues.filter((d) => d.state === "next").length}</b></div>
            <div><span className="muted">Next due passed</span><b className="danger">{dues.filter((d) => d.state === "passed").length}</b></div>
          </div>
          <div className="filters stickybar" style={{ alignItems: "center" }}>
            <button className="btn" onClick={() => setTickedDue(new Set(dueList.map((d) => d.id)))}>Select all</button>
            <button className="btn" onClick={() => setTickedDue(new Set())}>Clear</button>
            <button className="btn primary" onClick={() => openTicked(dueList, tickedDue)}>Open ticked in Xero ({new Set(dueList.filter((d) => tickedDue.has(d.id)).map((d) => d.id)).size})</button>
            <span className="hint" style={{ margin: 0 }}>One Xero tab per repeating invoice — allow pop-ups for this page the first time.</span>
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr>
                <th className="ckcol"></th>
                <SortTh label="Org" k="org" sort={dueSort.sort} onSort={dueSort.toggle} />
                <SortTh label="Site" k="site" sort={dueSort.sort} onSort={dueSort.toggle} />
                {/* TF has teams inside: Reference shows which (owner, 25 Nov 2026) */}
                {showRef && <SortTh label="Reference" k="ref" sort={dueSort.sort} onSort={dueSort.toggle} />}
                <SortTh label="Item" k="item" sort={dueSort.sort} onSort={dueSort.toggle} />
                <SortTh label="Due" k="due" sort={dueSort.sort} onSort={dueSort.toggle} />
                <SortTh label="Per service" k="ps" sort={dueSort.sort} onSort={dueSort.toggle} className="num" />
                <SortTh label="Line amount" k="amount" sort={dueSort.sort} onSort={dueSort.toggle} className="num" />
                <SortTh label="State" k="state" sort={dueSort.sort} onSort={dueSort.toggle} />
              </tr></thead>
              <tbody>
                {dueList.map((d, n) => (
                  <tr key={`${d.id}-${n}`}>
                    <td className="ckcol"><input type="checkbox" className="pdfck" checked={tickedDue.has(d.id)} onChange={(e) => tickDue(d.id, e.target.checked)} /></td>
                    <td className="muted">{d.org}</td>
                    <td style={{ whiteSpace: "normal", maxWidth: 360 }}>
                      {d.site}
                      {link(d.org, d.id) && <> <a className="small" href={link(d.org, d.id)} target="_blank" rel="noopener noreferrer">open in Xero ↗</a></>}
                    </td>
                    {showRef && <td>{d.ref}</td>}
                    <td style={{ whiteSpace: "normal", maxWidth: 360 }}>{d.item}</td>
                    <td style={{ whiteSpace: "pre-wrap" }}>{d.dueText ?? d.due}{d.warn && <div className="small danger">⚠ {d.warn}</div>}</td>
                    <td className="num">{d.perService == null ? "" : fmt(d.perService)}</td>
                    <td className="num">{fmt(d.amount)}</td>
                    <td className={d.state === "this" || d.state === "passed" ? "danger" : ""}>{STATE_TEXT[d.state]}</td>
                  </tr>
                ))}
                {dueList.length === 0 && <tr><td colSpan={showRef ? 9 : 8} className="muted">No lines</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

/** What each team button takes: the reference codes in use on the repeating invoices (owner, 15 Oct 2026). */
function TeamCodes({ codes }: { codes: string[] }) {
  return (
    <p className="hint" style={{ marginTop: -4 }}>
      {TEAMS.filter((t) => t !== "All").map((t, i) => (
        <span key={t}>
          {i > 0 && " · "}<b>{t}</b> ({t === "TF" ? "TeamForce organisation" : codes.filter((c) => codeInTeam(t, c)).join(", ") || "none"})
        </span>
      ))}
    </p>
  );
}
