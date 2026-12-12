"use client";

import { useState } from "react";
import { ErrorBox, Loading, fmt, useApi } from "./shared";
import { BASE_PATH } from "@/lib/base";
import { CommandBox } from "./CommandBox";

interface Job {
  line: number; date: string; source: string; address: string; amount: number; payment: string; description: string;
  status: "ok" | "invalid" | "duplicate"; note: string;
}
interface Result { before: string; after: string; ok: boolean; error?: string }
interface LogEntry {
  batchId: string; at: string; user: string; action: string; detail: string; undone: boolean;
  okCount: number; failCount: number; results: Result[];
}
type Kind = "regular" | "foc";


// Owner, 29 Sep 2026: two boxes side by side, each going to its own contact (lib/one-off.ts ONE_OFF_CONTACTS).
const KINDS: Record<Kind, { contact: string; what: string; button: string; hint: string }> = {
  regular: {
    contact: "- One off jobs",
    what: "APPROVED invoices with 100% discount ($0, shown as Paid)",
    button: "$0 paid invoices",
    hint: "Approved with 100% discount → $0, shown as Paid; due +7 days; reference = \"address - price\".",
  },
  foc: {
    contact: "- One off jobs (FOC)",
    what: "APPROVED invoices with 100% discount ($0, shown as Paid)",
    button: "$0 paid invoices",
    hint: "Approved with 100% discount → $0, shown as Paid; due +7 days; reference = \"address - price\".",
  },
};

async function post<T>(body: unknown): Promise<T> {
  const res = await fetch(`${BASE_PATH}/api/TC/one-off`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json as T;
}

/** One paste box → invoices on one contact. */
function OneOffSection({ kind, onDone }: { kind: Kind; onDone: () => void }) {
  const k = KINDS[kind];
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<{ jobs: Job[]; text: string } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ created: number; failed: number; skipped: number; results: Result[] } | null>(null);

  const preview = async () => {
    setBusy("preview");
    setError("");
    setDone(null);
    try {
      const res = await post<{ jobs: Job[] }>({ step: "preview", text, kind });
      setPlan({ jobs: res.jobs, text });
      setSelected(new Set(res.jobs.filter((j) => j.status === "ok").map((j) => j.line)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const execute = async () => {
    if (!plan) return;
    const total = plan.jobs.filter((j) => selected.has(j.line)).reduce((s, j) => s + j.amount, 0);
    if (!window.confirm(`Timeless Clean: create ${selected.size} ${k.what} on "${k.contact}" (prices total ${fmt(total)} excl. GST)?`)) return;
    setBusy("execute");
    setError("");
    try {
      const res = await post<{ created: number; failed: number; skipped: number; results: Result[] }>({ step: "execute", text: plan.text, lines: [...selected], kind });
      setDone(res);
      setPlan(null);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const toggle = (n: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  const ok = plan?.jobs.filter((j) => j.status === "ok") ?? [];
  const blocked = plan?.jobs.filter((j) => j.status !== "ok") ?? [];

  return (
    <div className="oneoff-section">
      <h2 style={{ margin: "0 0 4px", fontSize: 18 }}>{k.contact}</h2>
      <p className="hint">{k.hint} Description = address + the detail lines under the job.</p>
      <textarea className="paste" rows={7} value={text} onChange={(e) => { setText(e.target.value); setPlan(null); setDone(null); }} />
      <div className="filters">
        <button className="btn primary" onClick={preview} disabled={!text.trim() || !!busy}>{busy === "preview" ? "Checking…" : "Preview"}</button>
        {plan && (
          <button className="btn danger-btn" onClick={execute} disabled={selected.size === 0 || !!busy}>
            {busy === "execute" ? "Saving to Xero…" : `Create ${selected.size} ${k.button}`}
          </button>
        )}
      </div>

      <ErrorBox error={error} />
      <Loading on={busy === "preview"} />

      {plan && (
        <>
          <div className="summary">
            <div><span className="muted">Ready</span><b>{ok.length}</b></div>
            <div><span className="muted">Blocked</span><b className={blocked.length ? "danger" : ""}>{blocked.length}</b></div>
            <div><span className="muted">Selected excl. GST</span><b>{fmt(plan.jobs.filter((j) => selected.has(j.line)).reduce((s, j) => s + j.amount, 0))}</b></div>
          </div>
          <div className="table-scroll" style={{ maxHeight: 480 }}>
            <table>
              <thead>
                <tr><th></th><th>Date</th><th>Description</th><th className="num">Excl. GST</th><th>Note</th></tr>
              </thead>
              <tbody>
                {plan.jobs.map((j) => (
                  <tr key={j.line} className={j.status === "ok" ? "" : "blocked"}>
                    <td><input type="checkbox" disabled={j.status !== "ok"} checked={selected.has(j.line)} onChange={() => toggle(j.line)} /></td>
                    <td>{j.date}</td>
                    <td style={{ whiteSpace: "pre-line" }}>{j.description}</td>
                    <td className="num">{fmt(j.amount)}</td>
                    <td className="danger">{j.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {done && (
        <div className={done.failed ? "error" : "okbox"}>
          Done — created {done.created} · failed {done.failed} · skipped {done.skipped}
          {done.results.map((r) => (
            <div key={r.before}>{r.ok && !r.error ? "✔" : "✖"} {r.after}{r.error ? `: ${r.error}` : ""}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Timeless Clean → Bulk actions: two paste boxes on top, the command box below, history folded away. */
export function OneOffTab() {
  const [logKey, setLogKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const log = useApi<{ entries: LogEntry[] }>(`/api/TC/one-off?k=${logKey}`);
  const refresh = () => setLogKey((k) => k + 1);

  const undo = async (e: LogEntry) => {
    if (!window.confirm(`Undo this batch (${e.okCount} invoices)? Drafts are deleted, approved invoices without payments are voided; anything else is left alone.`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await post<{ deleted: number; kept: number }>({ step: "undo", batchId: e.batchId });
      window.alert(`Removed ${res.deleted} · Left alone ${res.kept}`);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="filters">
        <span className="lock">🔒 Writes to Xero (Timeless Clean)</span>
        <span className="hint" style={{ margin: 0 }}>
          Paste the job-sheet line (date · weekday · who referred it · address), then under it: the price on its own line
          (e.g. 250) and any details on the next lines — they go into the description. Who referred it is left out. Preview
          changes nothing.
        </span>
      </div>
      <div className="oneoff-grid">
        <OneOffSection kind="regular" onDone={refresh} />
        <OneOffSection kind="foc" onDone={refresh} />
      </div>

      <div style={{ marginTop: 36 }}>
        <CommandBox />
      </div>

      <details style={{ marginTop: 28 }}>
        <summary className="strong" style={{ cursor: "pointer" }}>History (pasted jobs)</summary>
        <ErrorBox error={error || log.error} />
        {log.data && (
          <div className="table-scroll">
            <table>
              <thead><tr><th>When</th><th>Who</th><th>What</th><th className="num">OK</th><th className="num">Fail</th><th></th></tr></thead>
              <tbody>
                {log.data.entries.map((e) => (
                  <tr key={e.batchId}>
                    <td>{new Date(e.at).toLocaleString("en-AU", { timeZone: "Australia/Sydney" })}</td>
                    <td>{e.user}</td>
                    <td className="wrap-text">{e.action.startsWith("undo-") ? "↩ " : ""}{e.detail}</td>
                    <td className="num">{e.okCount}</td>
                    <td className="num">{e.failCount || ""}</td>
                    <td>
                      {(e.action === "create-one-off" || e.action === "convert-one-off") && e.okCount > 0 && (e.undone
                        ? <span className="muted">Undone</span>
                        : <button className="btn" onClick={() => undo(e)} disabled={busy}>Undo</button>)}
                    </td>
                  </tr>
                ))}
                {log.data.entries.length === 0 && <tr><td colSpan={6} className="muted">No history yet</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </>
  );
}
