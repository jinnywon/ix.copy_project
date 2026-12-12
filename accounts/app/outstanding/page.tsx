"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ErrorBox, Loading, SortTh, fmt, sortRows, useApi, useSort, UpdatedNote } from "../ui/shared";
import { TopBar, type Me } from "../ui/TopBar";
import { FollowNoteCell, type FollowNote } from "../ui/FollowNote";

interface RepItem { name: string; invs: string[]; into?: Record<string, string>; by: string; at: string }
import { BASE_PATH } from "@/lib/base";
import {
  OUT_ORGS, PAY_PRESETS, PAY_SECTIONS, SOR_TEAMS, analyzePay, contactUrl, invoiceUrl, monthIndex, monthText, payCsv,
  isOneOff, presetOK, refFilter, reminderText, sites, teamsOf, type OutOrg, type OutRow, type PayCustomer, type SiteInvoice, type TerminatedSite,
} from "@/lib/outstanding";

// Outstanding payments (owner, 1 Oct 2026) — the Payment-review dashboard on ix: live from Xero, staff sign-in only.

interface Resp {
  updatedAt: string; today: string; shortCodes: Partial<Record<OutOrg, string>>; rows: OutRow[]; errors: string[];
  terminated: TerminatedSite[]; regularMonth?: string; regular?: string[]; lastPaid?: Record<string, string>;
}
type Mode = "count" | "total" | "termi" | "pay";
// Order and default (owner, 2 Oct 2026): Payment Review first.
const MODES: [Mode, string][] = [["pay", "Payment Review"], ["termi", "(Possible) Terminated / Urgent"], ["count", "By count"], ["total", "By amount"]];
const REF_KEY = "outstanding-ref";

function InvoiceTable({ invoices, sc, picked, onPick }: {
  invoices: SiteInvoice[]; sc: string; picked: Map<string, string>; onPick: (list: { id: string; num: string }[], on: boolean) => void;
}) {
  const last = useRef(-1);
  const list = invoices.filter((v) => v.id).map((v) => ({ id: v.id, num: pdfName(v.inv || `INV_${v.id.slice(0, 8)}`) }));
  const tick = (id: string, on: boolean, shift: boolean) => {
    const i = list.findIndex((x) => x.id === id);
    const prev = last.current;
    onPick(shift && prev >= 0 && i >= 0 ? list.slice(Math.min(prev, i), Math.max(prev, i) + 1) : list.filter((x) => x.id === id), on);
    last.current = i;
  };
  return (
    <table className="inner">
      <thead><tr><th>Number</th><th>Reference</th><th>Month</th><th className="num">Amount</th><th className="num">Overdue</th></tr></thead>
      <tbody>
        {invoices.map((v) => (
          <tr key={v.id || v.inv}>
            <td>
              {v.id && (
                <input type="checkbox" className="pdfck" checked={picked.has(v.id)}
                  onClick={(e) => tick(v.id, e.currentTarget.checked, e.shiftKey)} onChange={() => {}} />
              )}
              {v.id && sc ? <a href={invoiceUrl(sc, v.id)} target="_blank" rel="noopener noreferrer">{v.inv}</a> : v.inv}
            </td>
            <td>{v.ref || "—"}</td>
            <td>{v.date ? monthText(monthIndex(v.date)) : "—"}</td>
            <td className="num">{fmt(v.amount)}</td>
            <td className="num">{v.days ? <span className="od">{v.days}d</span> : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CopyReminder({ total, count }: { total: number; count: number }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="linkish"
      title="Copy a payment reminder"
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard.writeText(reminderText(`$${fmt(total)}`, count)).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      {done ? "✓ copied" : "copy reminder"}
    </button>
  );
}

// PDFs (as on the Payment-review dashboard): a Xero tab opens with the picks in its address (#xpdf=…) and the
// XERO bar extension downloads them there. Needs a Xero login to that company + the XERO bar on this PC.
const XPDF = "https://go.xero.com/AccountsReceivable/Search.aspx#xpdf=";
const pdfName = (s: string) => s.replace(/[^A-Za-z0-9._ -]+/g, " ").trim();
type PdfPick = { id: string; num: string } | { sid: string; num: string }; // invoice / customer statement
function openXeroPdf(picks: PdfPick[], company: string): boolean {
  let w: Window | null = null;
  try {
    w = window.open(XPDF + encodeURIComponent(JSON.stringify(picks)), "_blank");
  } catch {}
  if (!w) window.alert("Popup blocked — allow pop-ups for this page and press the button again.");
  else if (picks.length && "id" in picks[0]) window.alert(`A Xero tab has opened — the PDFs download there.\nNeeds: Xero login to ${company} + the XERO bar.`);
  return !!w;
}

export default function OutstandingPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [nonce, setNonce] = useState(0);
  const [ent, setEnt] = useState<OutOrg>("SOR");
  const [mode, setMode] = useState<Mode>("pay");
  const [q, setQ] = useState("");
  const [team, setTeam] = useState("All");
  const [preset, setPreset] = useState("All");
  const [ref, setRef] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [shut, setShut] = useState<Set<string>>(new Set()); // folded sections (Terminated / Urgent / Payment Review)
  const [payFold, setPayFold] = useState<Set<string>>(new Set()); // folded Payment Review customers
  const flipPay = (contact: string) => setPayFold((m) => { const n = new Set(m); if (n.has(contact)) n.delete(contact); else n.add(contact); return n; });
  const flip = (k: string) => setShut((m) => { const n = new Set(m); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const [picked, setPicked] = useState<Map<string, string>>(new Map()); // InvoiceID → file name (Payment Review PDFs)
  const lastPick = useRef(-1);
  // Click-to-sort headers (owner, 2 Oct 2026) — one state per table.
  // Follow-up notes per customer (owner, 8 Oct 2026) — key "<org>|<ContactID>"
  // One note per customer, so every view (Payment Review, Terminated / Urgent, By count, By amount) shows the same one;
  // re-read every minute so notes other staff write appear without a reload.
  // bumped when the Outstanding data arrives: the server may have just ticked a "+0326" invoice and noted it
  const [kick, setKick] = useState(0);
  const [notes, setNotes] = useState<Record<string, FollowNote>>({});
  const [noteEdits, setNoteEdits] = useState<Record<string, FollowNote | null>>({});
  useEffect(() => {
    let stop = false;
    const load = () => fetch(`${BASE_PATH}/api/outstanding/notes`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { notes: Record<string, FollowNote> } | null) => {
        if (stop || !j) return;
        setNotes(j.notes);
        setNoteEdits({});
      })
      .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => { stop = true; clearInterval(t); };
  }, [kick]);
  // "Repeating" ticks (owner, 31 Oct 2026): the old unpaid invoice was put on a newer repeating invoice — listed together,
  // and no chase-up draft for them (lib/outstanding-repeating.ts). Re-read every minute like the notes.
  const [reps, setReps] = useState<Record<string, RepItem>>({});
  const [showRep, setShowRep] = useState(false);
  useEffect(() => {
    let stop = false;
    const load = () => fetch(`${BASE_PATH}/api/outstanding/repeating`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { items: Record<string, RepItem> } | null) => { if (!stop && j) setReps(j.items); })
      .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => { stop = true; clearInterval(t); };
  }, [kick]);
  // one old invoice per tick (owner, 1 Nov 2026); "+0326" references are ticked by the server (lib/outstanding-repeating.ts)
  const setRep = async (key: string, inv: string, on: boolean, name: string) => {
    const before = reps;
    setReps((m) => {
      const n = { ...m }, it = n[key] ?? { name, invs: [], by: me?.email ?? "", at: new Date().toISOString() };
      const invs = on ? [...new Set([...it.invs, inv])] : it.invs.filter((x) => x !== inv);
      if (invs.length) n[key] = { ...it, invs }; else delete n[key];
      return n;
    });
    try {
      const res = await fetch(`${BASE_PATH}/api/outstanding/repeating`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, inv, on, name }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
    } catch (e) {
      setReps(before);
      alert(`Repeating tick not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const noteOf = (key: string | null) => (key ? (key in noteEdits ? noteEdits[key] : notes[key] ?? null) : null);
  const noteKey = (org: string, cid: string) => (cid ? `${org}|${cid}` : null);
  const savedNote = (key: string, note: FollowNote | null) => setNoteEdits((m) => ({ ...m, [key]: note }));
  const siteSort = useSort();
  const termSort = useSort({ key: "last", dir: "asc" }); // oldest last-unpaid first (owner, 11 Oct 2026)
  const workSort = useSort({ key: "od", dir: "desc" }); // most overdue (oldest) first (owner, 12 Oct 2026)
  const { data, error, loading } = useApi<Resp>(`/api/outstanding${nonce ? `?refresh=1&n=${nonce}` : ""}`, { keep: "outstanding" });
  useEffect(() => { if (data) setKick(Date.now()); }, [data]);

  useEffect(() => {
    fetch(`${BASE_PATH}/api/me`).then((r) => (r.ok ? r.json() : null)).then(setMe);
    try {
      setRef(localStorage.getItem(REF_KEY) ?? "");
    } catch {}
  }, []);

  const pickEnt = (e: OutOrg) => {
    setPicked(new Map());
    setEnt(e);
    setTeam("All");
    setPreset("All");
    setOpen(new Set());
  };
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const sc = data?.shortCodes[ent] ?? "";
  const ql = q.trim().toLowerCase();
  const teamOK = (invoices: { ref: string }[], seedTeam = "") => ent !== "SOR" || team === "All" || teamsOf(invoices, seedTeam).includes(team);

  const allSites = useMemo(() => (data ? sites(data.rows) : []), [data]);
  const siteList = allSites
    .filter((s) => s.ent === ent && !(ent === "SOR" && s.count < 2) && s.site.toLowerCase().includes(ql) && teamOK(s.invoices))
    .sort((a, b) => (mode === "total" ? b.total - a.total || b.count - a.count : b.count - a.count || b.total - a.total));
  // Terminated / Urgent (owner, 2 Oct 2026): terminated sites still owing (paid ones are not listed) + unpaid ww / www work.
  const termList = (data?.terminated ?? [])
    .filter((t) => t.ent === ent && t.site.toLowerCase().includes(ql) && teamOK(t.invoices))
    .sort((a, b) => b.total - a.total);
  // Overdue one-off work only — not yet due is left out (owner, 2 Oct 2026).
  const workList = useMemo(() => (data ? (() => {
    // A site is Urgent for its overdue one-off work, and then shows every unpaid invoice it has, not yet due included
    // (owner, 12 Oct 2026 — the whole picture).
    // A regular site (on the Repeating list) is only Urgent when its oldest unpaid invoice is 3+ months old — a month
    // or two behind is the normal cycle (owner, 12 Oct 2026).
    const mine = data.rows.filter((r) => r.ent === ent);
    const regular = new Set(data.regular ?? []);
    const now = monthIndex(data.today);
    const urgent = new Set(mine.filter((r) => isOneOff(r.ref) && (r.days ?? 0) > 0).map((r) => r.contact.trim()));
    return sites(mine.filter((r) => urgent.has(r.contact.trim())))
      .filter((s) => {
        if (!regular.has(`${s.ent}|${s.cid}`)) return true;
        const first = s.invoices.map((v) => v.date).filter(Boolean).sort()[0];
        return !!first && now - monthIndex(first) >= 3;
      });
  })() : []), [data, ent])
    .filter((s) => s.site.toLowerCase().includes(ql) && teamOK(s.invoices))
    .sort((a, b) => Math.max(0, ...b.invoices.map((v) => v.days ?? 0)) - Math.max(0, ...a.invoices.map((v) => v.days ?? 0)) || b.total - a.total);
  const dates = (s: { invoices: SiteInvoice[] }) => s.invoices.map((v) => v.date).filter(Boolean).sort();
  const maxOd = (s: { invoices: SiteInvoice[] }) => Math.max(0, ...s.invoices.map((v) => v.days ?? 0));
  const siteValue = (s: { site: string; count: number; total: number; overdue?: number; em?: string; invoices: SiteInvoice[] }, k: string) =>
    k === "site" ? s.site.replace(/^[=*\s]+/, "").toLowerCase()
      : k === "team" ? teamsOf(s.invoices).join(" ")
      : k === "count" ? s.count
      : k === "total" ? s.total
      : k === "overdue" ? s.overdue ?? 0
      : k === "oldest" ? dates(s)[0] ?? ""
      : k === "last" ? dates(s).at(-1) ?? ""
      : k === "od" ? maxOd(s)
      : k === "email" ? (s.em ?? "").toLowerCase()
      : "";
  const siteRows = sortRows(siteList, siteSort.sort, siteValue);
  const termRows = sortRows(termList, termSort.sort, siteValue);
  const workRows = sortRows(workList, workSort.sort, siteValue);
  const payGroups = useMemo(() => {
    if (!data) return null;
    const rf = refFilter(ref);
    const rows = data.rows.filter(
      (r) => r.ent === ent && presetOK(ent, preset, r) && (!ql || r.contact.toLowerCase().includes(ql)) && (!rf || rf(r.ref)),
    );
    return { rows, groups: analyzePay(rows, monthIndex(data.today), data.lastPaid) };
  }, [data, ent, preset, ql, ref]);

  // Every invoice row of the Payment Review, in screen order (for Select all and shift-click ranges).
  const payOrder = useMemo(() => {
    if (!payGroups) return [] as { id: string; num: string }[];
    return PAY_SECTIONS.flatMap((sec) => payGroups.groups[sec.cat].flatMap((c) =>
      [...c.rows].sort((a, b) => a.date.localeCompare(b.date) || a.inv.localeCompare(b.inv))
        .filter((r) => r.id).map((r) => ({ id: r.id, num: pdfName(r.inv || `INV_${r.id.slice(0, 8)}`) }))));
  }, [payGroups]);
  const pick = (id: string, on: boolean, shift: boolean) => {
    const i = payOrder.findIndex((x) => x.id === id);
    const prev = lastPick.current; // read before the state update runs
    const range = shift && prev >= 0 && i >= 0
      ? payOrder.slice(Math.min(prev, i), Math.max(prev, i) + 1)
      : payOrder.filter((x) => x.id === id);
    setPicked((m) => {
      const n = new Map(m);
      for (const x of range) if (on) n.set(x.id, x.num); else n.delete(x.id);
      return n;
    });
    lastPick.current = i;
  };
  const pickList = (list: { id: string; num: string }[], on: boolean) => setPicked((m) => {
    const n = new Map(m);
    for (const x of list) if (on) n.set(x.id, x.num); else n.delete(x.id);
    return n;
  });
  const downloadPdfs = () => {
    if (!picked.size) return window.alert("No invoices ticked — tick the checkboxes first.");
    openXeroPdf([...picked].map(([id, num]) => ({ id, num })), ent);
  };

  const downloadCsv = () => {
    if (!payGroups) return;
    const blob = new Blob([payCsv(payGroups.groups)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Payment review ${ent}${preset !== "All" ? ` ${preset}` : ""} ${data?.today ?? ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <main className="wrap wide">
      <TopBar me={me} active="outstanding" />
      <h2 style={{ margin: "4px 0 2px" }}>Outstanding payments</h2>
      <p className="hint">
        Every sales invoice awaiting payment, from Xero. Read-only.
      </p>
      {data && <UpdatedNote at={data.updatedAt} hours={[12]} />}

      <div className="filters">
        <div className="seg">
          {OUT_ORGS.map((o) => <button key={o} className={ent === o ? "on" : ""} onClick={() => pickEnt(o)}>{o}</button>)}
        </div>
        <div className="seg">
          {MODES.map(([m, label]) => <button key={m} className={mode === m ? "on" : ""} onClick={() => { setMode(m); setOpen(new Set()); setPicked(new Map()); }}>{label}</button>)}
        </div>
        <input className="search" placeholder={mode === "pay" ? "Search customer…" : "Search site…"} value={q} onChange={(e) => setQ(e.target.value)} />
        {mode === "pay" && (
          <>
            <input
              className="search"
              placeholder="Ref filter, e.g. ww1, ww2, ww3"
              value={ref}
              onChange={(e) => {
                setRef(e.target.value);
                try { localStorage.setItem(REF_KEY, e.target.value); } catch {}
              }}
            />
            <button className="btn" onClick={downloadCsv} disabled={!payGroups}>⬇ Excel</button>
          </>
        )}
        <button className="btn" onClick={() => setNonce(Date.now())} disabled={loading}>Refresh</button>
        <button className={`btn${showRep ? " primary" : ""}`} onClick={() => setShowRep((v) => !v)}
          title="Old invoices added to a newer repeating invoice (ticked under Repeating)">Repeating ({Object.values(reps).reduce((t, x) => t + x.invs.length, 0)})</button>
      </div>
      {showRep && <RepList reps={reps} rows={data?.rows ?? []} shortCodes={data?.shortCodes ?? {}} onUntick={(k, inv, name) => setRep(k, inv, false, name)} noteOf={noteOf} savedNote={savedNote} />}

      {mode === "pay" ? (
        <div className="seg" style={{ marginBottom: 10 }}>
          {PAY_PRESETS[ent].map(([p]) => <button key={p} className={preset === p ? "on" : ""} onClick={() => setPreset(p)}>{p}</button>)}
        </div>
      ) : ent === "SOR" ? (
        <div className="seg" style={{ marginBottom: 10 }}>
          {["All", ...SOR_TEAMS].map((t) => <button key={t} className={team === t ? "on" : ""} onClick={() => setTeam(t)}>{t}</button>)}
        </div>
      ) : null}

      <ErrorBox error={error || (data?.errors.length ? data.errors.join(" · ") : "")} />
      <Loading on={loading && !data} />
      {loading && !data && <p className="hint">Reading every unpaid invoice from the four companies — about 10–20 seconds.</p>}

      {data && (mode === "count" || mode === "total") && (
        <>
          <div className="summary">
            <div><span className="muted">Total outstanding</span><b>{fmt(siteList.reduce((s, x) => s + x.total, 0))}</b></div>
            <div><span className="muted">Overdue</span><b className="danger">{fmt(siteList.reduce((s, x) => s + x.overdue, 0))}</b></div>
            <div><span className="muted">Unpaid invoices</span><b>{siteList.reduce((s, x) => s + x.count, 0)}</b></div>
            <div><span className="muted">Sites</span><b>{siteList.length}</b></div>
          </div>
          <div className="filters stickybar" style={{ alignItems: "center" }}>
            {/* owner, 12 Oct 2026: open / close every site at once */}
            <button className="btn" onClick={() => setOpen(new Set(siteList.map((s) => `${s.ent}|${s.site}`)))}>Expand all</button>
            <button className="btn" onClick={() => setOpen(new Set())}>Collapse all</button>
          </div>
          {ent === "SOR" && <p className="hint">SOR shows sites with 2 or more unpaid invoices (as on the dashboard). Click a site for its invoices.</p>}
          <div className="table-scroll">
            <table>
              <thead><tr>
                <SortTh label="Site" k="site" sort={siteSort.sort} onSort={siteSort.toggle} />
                <SortTh label="Team" k="team" sort={siteSort.sort} onSort={siteSort.toggle} />
                <SortTh label="Invoices" k="count" sort={siteSort.sort} onSort={siteSort.toggle} className="num" />
                <SortTh label="Oldest" k="oldest" sort={siteSort.sort} onSort={siteSort.toggle} />
                <SortTh label="Overdue" k="overdue" sort={siteSort.sort} onSort={siteSort.toggle} className="num" />
                <SortTh label="Total" k="total" sort={siteSort.sort} onSort={siteSort.toggle} className="num" />
                <SortTh label="Email" k="email" sort={siteSort.sort} onSort={siteSort.toggle} />
                <th>Note</th>
              </tr></thead>
              <tbody>
                {siteRows.map((s) => {
                  const k = `${s.ent}|${s.site}`;
                  return (
                    <Fragment key={k}>
                      <tr className="clickable" onClick={() => toggle(k)}>
                        <td>
                          <span className="muted">{open.has(k) ? "▾" : "▸"}</span> {s.site}
                          {sc && s.cid && <> <a className="small" href={contactUrl(sc, s.cid)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>open in Xero ↗</a></>}
                        </td>
                        <td className="muted">{ent === "SOR" ? teamsOf(s.invoices).join(" · ") : ""}</td>
                        <td className="num"><span className={`cnt ${s.count >= 5 ? "hi" : s.count >= 3 ? "md" : ""}`}>{s.count}</span></td>
                        <td>{s.oldest}</td>
                        <td className="num">{s.overdue ? fmt(s.overdue) : ""}</td>
                        <td className="num strong">{fmt(s.total)}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {s.em && <a href={`mailto:${s.em}`}>{s.em}</a>} <CopyReminder total={s.total} count={s.count} />
                        </td>
                        <td><FollowNoteCell noteKey={noteKey(s.ent, s.cid)} note={noteOf(noteKey(s.ent, s.cid))} onSaved={savedNote} /></td>
                      </tr>
                      {open.has(k) && <tr><td colSpan={8}><InvoiceTable invoices={s.invoices} sc={sc} picked={picked} onPick={pickList} /></td></tr>}
                    </Fragment>
                  );
                })}
                {siteList.length === 0 && <tr><td colSpan={8} className="muted">Nothing outstanding</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {data && mode === "termi" && (
        <>
          <div className="summary">
            <div><span className="muted">Terminated, still owing</span><b className="danger">{termList.length}</b></div>
            <div><span className="muted">Owing (terminated)</span><b>{fmt(termList.reduce((s, t) => s + t.total, 0))}</b></div>
            <div><span className="muted">Urgent sites</span><b className="danger">{workList.length}</b></div>
            <div><span className="muted">Owing (urgent sites)</span><b>{fmt(workList.reduce((s, x) => s + x.total, 0))}</b></div>
          </div>

          <div className="filters stickybar" style={{ alignItems: "center" }}>
            {/* owner, 11 Oct 2026: open / close every site at once (both sections) */}
            <button className="btn" onClick={() => setOpen(new Set([...termList.map((t) => `T|${t.ent}|${t.site}`), ...workList.map((s) => `W|${s.ent}|${s.site}`)]))}>Expand all</button>
            <button className="btn" onClick={() => setOpen(new Set())}>Collapse all</button>
            <button className="btn" onClick={() => setPicked(new Map())}>Clear</button>
            <button className="btn primary" onClick={downloadPdfs}>Download PDFs ({picked.size})</button>
            <span className="hint" style={{ margin: 0 }}>
              Open a site (▸) and tick its invoices (shift-click for a range) — PDFs download in a Xero tab. Needs a Xero login to {ent} and the XERO bar.
            </span>
          </div>

          <h3 className="clickable" style={{ margin: "14px 0 2px" }} onClick={() => flip("term")} title="Click to fold / unfold">
            <span className="muted">{shut.has("term") ? "▸" : "▾"}</span> (Possible) Terminated — still owing ({termList.length})
          </h3>
          <p className="hint">
            Customers with an overdue invoice who are no longer on the Repeating list (no repeating invoice) — the service
            has ended. Every unpaid invoice of the site is shown, not yet due included. One-off ww / www work is listed below.
          </p>
          {!shut.has("term") && (
            <div className="table-scroll">
              <table>
                <thead><tr>
                  <SortTh label="Site" k="site" sort={termSort.sort} onSort={termSort.toggle} />
                  <SortTh label="Last unpaid" k="last" sort={termSort.sort} onSort={termSort.toggle} />
                  <SortTh label="Team" k="team" sort={termSort.sort} onSort={termSort.toggle} />
                  <SortTh label="Invoices" k="count" sort={termSort.sort} onSort={termSort.toggle} className="num" />
                  <SortTh label="Owing" k="total" sort={termSort.sort} onSort={termSort.toggle} className="num" />
                  <th>Note</th>
                </tr></thead>
                <tbody>
                  {termRows.map((t) => {
                    const k = `T|${t.ent}|${t.site}`;
                    return (
                      <Fragment key={k}>
                        <tr className="clickable" onClick={() => toggle(k)}>
                          <td><span className="muted">{open.has(k) ? "▾" : "▸"} </span>{t.site}{sc && t.cid && <> <a className="small" href={contactUrl(sc, t.cid)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>open in Xero ↗</a></>}</td>
                          <td>{t.lastUnpaid}</td>
                          <td className="muted">{ent === "SOR" ? teamsOf(t.invoices).join(" · ") : ""}</td>
                          <td className="num">{t.count}</td>
                          <td className="num strong">{fmt(t.total)}</td>
                          <td><FollowNoteCell noteKey={noteKey(t.ent, t.cid)} note={noteOf(noteKey(t.ent, t.cid))} onSaved={savedNote} /></td>
                        </tr>
                        {open.has(k) && <tr><td colSpan={6}><InvoiceTable invoices={t.invoices} sc={sc} picked={picked} onPick={pickList} /></td></tr>}
                      </Fragment>
                    );
                  })}
                  {termList.length === 0 && <tr><td colSpan={6} className="muted">No terminated site still owing</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          <h3 className="clickable" style={{ margin: "22px 0 2px" }} onClick={() => flip("work")} title="Click to fold / unfold">
            <span className="muted">{shut.has("work") ? "▸" : "▾"}</span> Urgent — one-off work overdue ({workList.length} sites)
          </h3>
          <p className="hint">Sites with an overdue one-off invoice (reference with &quot;ww&quot; / &quot;www&quot;, or not from a repeating invoice — e.g. &quot;Pressure and water fed cleaning&quot;); regular sites (on the Repeating list) only when 3+ months behind. Every unpaid invoice of the site is shown, not yet due included. Most overdue first.</p>
          {!shut.has("work") && (
            <div className="table-scroll">
              <table>
                <thead><tr>
                  <SortTh label="Site" k="site" sort={workSort.sort} onSort={workSort.toggle} />
                  <SortTh label="Team" k="team" sort={workSort.sort} onSort={workSort.toggle} />
                  <SortTh label="Invoices" k="count" sort={workSort.sort} onSort={workSort.toggle} className="num" />
                  <SortTh label="Most overdue" k="od" sort={workSort.sort} onSort={workSort.toggle} className="num" />
                  <SortTh label="Owing" k="total" sort={workSort.sort} onSort={workSort.toggle} className="num" />
                  <SortTh label="Email" k="email" sort={workSort.sort} onSort={workSort.toggle} />
                  <th>Note</th>
                </tr></thead>
                <tbody>
                  {workRows.map((s) => {
                    const k = `W|${s.ent}|${s.site}`;
                    const od = Math.max(0, ...s.invoices.map((v) => v.days ?? 0));
                    return (
                      <Fragment key={k}>
                        <tr className="clickable" onClick={() => toggle(k)}>
                          <td><span className="muted">{open.has(k) ? "▾" : "▸"} </span>{s.site}{sc && s.cid && <> <a className="small" href={contactUrl(sc, s.cid)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>open in Xero ↗</a></>}</td>
                          <td className="muted">{ent === "SOR" ? teamsOf(s.invoices).join(" · ") : ""}</td>
                          <td className="num">{s.count}</td>
                          <td className="num"><span className={od >= 90 ? "od" : od >= 30 ? "od2" : "od1"}>{od} days</span></td>
                          <td className="num strong">{fmt(s.total)}</td>
                          <td onClick={(e) => e.stopPropagation()}>{s.em && <a href={`mailto:${s.em}`}>{s.em}</a>}</td>
                          <td><FollowNoteCell noteKey={noteKey(s.ent, s.cid)} note={noteOf(noteKey(s.ent, s.cid))} onSaved={savedNote} /></td>
                        </tr>
                        {open.has(k) && <tr><td colSpan={7}><InvoiceTable invoices={s.invoices} sc={sc} picked={picked} onPick={pickList} /></td></tr>}
                      </Fragment>
                    );
                  })}
                  {workList.length === 0 && <tr><td colSpan={7} className="muted">No unpaid one-off work</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {data && mode === "pay" && payGroups && (
        <>
          <div className="summary">
            <div><span className="muted">Unpaid invoices</span><b>{payGroups.rows.length}</b></div>
            <div><span className="muted">Total outstanding</span><b>{fmt(payGroups.rows.reduce((s, r) => s + r.amount, 0))}</b></div>
            <div><span className="muted">Skipped payment</span><b className="pr-gap">{payGroups.groups.gap.length}</b></div>
            <div><span className="muted">3+ months</span><b className="pr-late">{payGroups.groups.late.length}</b></div>
            <div><span className="muted">2+ months</span><b className="pr-old">{payGroups.groups.old.length}</b></div>
            <div><span className="muted">Recent</span><b className="pr-ok">{payGroups.groups.ok.length}</b></div>
          </div>
          <div className="filters stickybar" style={{ alignItems: "center" }}>
            {/* owner, 12 Oct 2026: every section and customer folds; these open / close them all */}
            <button className="btn" onClick={() => { setPayFold(new Set()); setShut((m) => new Set([...m].filter((k) => !k.startsWith("pay-")))); }}>Expand all</button>
            <button className="btn" onClick={() => setPayFold(new Set(PAY_SECTIONS.flatMap((sec) => payGroups.groups[sec.cat].map((c) => c.contact))))}>Collapse all</button>
            <button className="btn" onClick={() => setPicked(new Map(payOrder.map((x) => [x.id, x.num])))}>Select all</button>
            <button className="btn" onClick={() => setPicked(new Map())}>Clear</button>
            <button className="btn primary" onClick={downloadPdfs}>Download PDFs ({picked.size})</button>
            <span className="hint" style={{ margin: 0 }}>
              Tick invoices (shift-click for a range) — PDFs download in a Xero tab. Needs a Xero login to {ent} and the XERO bar.
            </span>
          </div>
          {PAY_SECTIONS.map((sec) => {
            const list = payGroups.groups[sec.cat];
            return (
              <div key={sec.cat} style={{ marginBottom: 18 }}>
                <h3 className={`pr-${sec.cat} clickable`} style={{ margin: "14px 0 2px" }} onClick={() => flip(`pay-${sec.cat}`)} title="Click to fold / unfold">
                  <span className="muted">{shut.has(`pay-${sec.cat}`) ? "▸" : "▾"}</span> {sec.title} ({list.length})
                </h3>
                <p className="hint">{sec.sub}</p>
                {!shut.has(`pay-${sec.cat}`) && !list.length && <p className="muted small">None</p>}
                {!shut.has(`pay-${sec.cat}`) && list.length > 0 && (
                  <div className="table-scroll">
                    <table>
                      <thead><tr><th>Month</th><th>Invoice</th><th>Reference</th><th>Date</th><th className="num">Overdue</th><th className="num">Due</th><th>Email</th><th>Repeating</th><th>Note</th></tr></thead>
                      <tbody>{list.map((c) => <PayRows key={c.contact} c={c} tag={sec.tag(c)} sc={sc} ent={ent} picked={picked} onPick={pick}
                        folded={payFold.has(c.contact)} onFold={() => flipPay(c.contact)} rep={reps[noteKey(ent, c.cid) ?? ""]}
                        onRep={(inv, on) => { const k = noteKey(ent, c.cid); if (k) setRep(k, inv, on, c.contact); }}
                        note={<FollowNoteCell noteKey={noteKey(ent, c.cid)} note={noteOf(noteKey(ent, c.cid))} onSaved={savedNote} />} />)}</tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
          {payGroups.rows.length === 0 && <p className="muted">No unpaid invoices{ref.trim() ? " matching the ref filter" : ""}.</p>}
        </>
      )}
    </main>
  );
}

/** One customer on the Payment Review: a header row, then month by month (months with nothing unpaid shown as Paid). */
function PayRows({ c, tag, sc, ent, picked, onPick, note, rep, onRep, folded, onFold }: {
  c: PayCustomer; tag: string; sc: string; ent: string; picked: Map<string, string>; onPick: (id: string, on: boolean, shift: boolean) => void;
  note: React.ReactNode; rep?: RepItem; onRep: (inv: string, on: boolean) => void; folded: boolean; onFold: () => void;
}) {
  const [stmt, setStmt] = useState(false);
  const byMonth = new Map<number, OutRow[]>();
  for (const r of c.rows) {
    const k = monthIndex(r.date);
    byMonth.set(k, [...(byMonth.get(k) ?? []), r]);
  }
  const lines: React.ReactNode[] = [];
  for (let k = c.first; k <= c.last; k++) {
    const rows = byMonth.get(k);
    if (rows) {
      for (const r of [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.inv.localeCompare(b.inv))) {
        lines.push(
          <tr key={r.id || r.inv} className={rep?.invs.includes(r.inv) ? "rep-added" : undefined}
            title={rep?.invs.includes(r.inv) ? `Added into ${rep?.into?.[r.inv] || "a newer repeating invoice"} — no chase-up (Payment Draft / Grok leave it out)` : undefined}>
            <td>
              {r.id && (
                <input
                  type="checkbox"
                  className="pdfck"
                  checked={picked.has(r.id)}
                  onClick={(e) => onPick(r.id, e.currentTarget.checked, e.shiftKey)}
                  onChange={() => {}}
                />
              )}
              {monthText(k)}
            </td>
            <td>{r.id && sc ? <a href={invoiceUrl(sc, r.id)} target="_blank" rel="noopener noreferrer">{r.inv}</a> : r.inv}</td>
            <td>{/^\s*ww/i.test(r.ref) ? <span className="danger">{r.ref}</span> : r.ref}</td>
            <td>{r.date}</td>
            <td className="num">{r.days != null ? <span className={r.days >= 90 ? "od" : r.days >= 30 ? "od2" : "od1"}>{r.days} days</span> : ""}</td>
            <td className="num">{fmt(r.amount)}</td>
            <td></td>
            <td style={{ textAlign: "center" }}>
              {c.cid && (
                <input type="checkbox" checked={!!rep?.invs.includes(r.inv)} onChange={(e) => onRep(r.inv, e.currentTarget.checked)}
                  title={rep?.into?.[r.inv] ? `Added into ${rep.into[r.inv]} — no chase-up` : "Tick if this invoice was added to a newer repeating invoice — no chase-up, listed under Repeating"} />
              )}
              {rep?.into?.[r.inv] && <div className="small muted">→ {rep.into[r.inv]}</div>}
            </td>
            <td></td>
          </tr>,
        );
      }
    } else {
      let k2 = k;
      while (k2 + 1 <= c.last && !byMonth.has(k2 + 1)) k2++;
      lines.push(<tr key={`gap-${k}`} className="paid-gap"><td colSpan={9}>{k2 > k ? `${monthText(k)} – ${monthText(k2)}` : monthText(k)} · Paid</td></tr>);
      k = k2;
    }
  }
  return (
    <>
      <tr className="group-head clickable" title={folded ? "Click to show the invoices" : "Click to hide the invoices"}
        onClick={(e) => { if (!(e.target as HTMLElement).closest("a, input, textarea, button, .stmtbtn, .fnote")) onFold(); }}>
        <td colSpan={5}>
          <span className="muted">{folded ? "▸" : "▾"} </span>{c.contact} <span className="muted small">{tag}</span>
          {sc && c.cid && <> <a className="small" href={contactUrl(sc, c.cid)} target="_blank" rel="noopener noreferrer">open in Xero ↗</a></>}
          {c.rows.length >= 2 && c.cid && (
            <span
              className="stmtbtn"
              title="Download this customer's outstanding statement as one PDF (needs Xero login + the XERO bar)"
              onClick={() => {
                if (openXeroPdf([{ sid: c.cid, num: pdfName(`Statement - ${c.contact}`) }], ent)) {
                  setStmt(true);
                  setTimeout(() => setStmt(false), 5000);
                }
              }}
            >
              {stmt ? "✓ downloading…" : "Statement PDF"}
            </span>
          )}
        </td>
        <td className="num">{fmt(c.total)}</td>
        <td>{c.em && <a href={`mailto:${c.em}`}>{c.em}</a>}</td>
        <td></td>
        <td>{note}</td>
      </tr>
      {!folded && lines}
    </>
  );
}

/**
 * The Repeating list (owner, 31 Oct / 1 Nov 2026): every ticked old invoice, all organisations. "Unpaid now" is from the
 * current Xero read — once the newer repeating invoice is paid, the old one should get a credit note so it shows $0.
 */
function RepList({ reps, rows, shortCodes, onUntick, noteOf, savedNote }: {
  reps: Record<string, RepItem>; rows: OutRow[]; shortCodes: Partial<Record<OutOrg, string>>;
  onUntick: (key: string, inv: string, name: string) => void;
  noteOf: (key: string | null) => FollowNote | null; savedNote: (key: string, note: FollowNote | null) => void;
}) {
  const list = Object.entries(reps).flatMap(([key, it]) => {
    const [org, cid] = key.split("|");
    return it.invs.map((inv) => ({ key, org: org as OutOrg, cid, it, inv, now: rows.find((r) => r.ent === org && r.inv === inv) }));
  }).sort((a, b) => a.org.localeCompare(b.org) || a.it.name.localeCompare(b.it.name) || a.inv.localeCompare(b.inv));
  return (
    <div style={{ margin: "6px 0 18px" }}>
      <h3 style={{ margin: "10px 0 2px" }}>Repeating ({list.length})</h3>
      <p className="hint">Old invoice added to a newer repeating invoice — not chased (Payment Draft / Grok leave it out). A reference ending &quot;+0326&quot; ticks the March 2026 invoice by itself. When the newer one is paid, credit the old invoice to $0, then untick.</p>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Org</th><th>Customer</th><th>Old invoice</th><th>Added into</th><th className="num">Unpaid now</th><th>Ticked</th><th>Repeating</th><th>Note</th></tr></thead>
          <tbody>
            {list.map(({ key, org, cid, it, inv, now }) => {
              const sc = shortCodes[org] ?? "";
              return (
                <tr key={`${key}|${inv}`}>
                  <td>{org}</td>
                  <td>{it.name}{sc && cid && <> <a className="small" href={contactUrl(sc, cid)} target="_blank" rel="noopener noreferrer">open in Xero ↗</a></>}</td>
                  <td>{now?.id && sc ? <a href={invoiceUrl(sc, now.id)} target="_blank" rel="noopener noreferrer">{inv}</a> : inv}</td>
                  <td className="small">{it.into?.[inv] ?? ""}</td>
                  <td className="num">{now ? fmt(now.amount) : <span className="ok">nothing unpaid</span>}</td>
                  <td className="small muted">{it.at.slice(0, 10)} · {it.by.replace(/@.*/, "")}</td>
                  <td style={{ textAlign: "center" }}><input type="checkbox" checked onChange={() => onUntick(key, inv, it.name)} title="Untick to take off the list" /></td>
                  <td><FollowNoteCell noteKey={key} note={noteOf(key)} onSaved={savedNote} /></td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={8} className="muted">Nothing ticked yet — tick &quot;Repeating&quot; on an invoice in Payment Review, or end the newer invoice&apos;s reference with &quot;+0326&quot;.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
