"use client";

import { useState } from "react";
import { ErrorBox, fmt, useApi } from "./shared";
import { BASE_PATH } from "@/lib/base";

interface Row {
  action: string; invoice: string; contact: string; changes: { field: string; before: string; after: string }[];
  totalBefore: number | null; totalAfter: number | null; problems: string[];
}
interface Turn { role: "user" | "assistant"; text: string }
interface Result { before: string; after: string; ok: boolean; error?: string }
interface LogEntry { batchId: string; at: string; user: string; action: string; detail: string; undone: boolean; okCount: number; failCount: number }

async function post<T>(body: unknown): Promise<T> {
  const res = await fetch(`${BASE_PATH}/api/TC/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json as T;
}

const EXAMPLES = [
  "Approve all drafts on - One off jobs with 100% disc, reference = address - price",
  "Change the date of INV-13027 to 23 Sep",
  "Delete draft INV-13030",
];

/** Timeless Clean: write what you want done → the AI proposes invoice changes → review → Apply (app/api/[org]/command). */
export function CommandBox() {
  const [text, setText] = useState("");
  const [history, setHistory] = useState<Turn[]>([]);
  const [proposal, setProposal] = useState<{ id: string; rows: Row[] } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ applied: number; failed: number; results: Result[] } | null>(null);
  const [logKey, setLogKey] = useState(0);
  const log = useApi<{ entries: LogEntry[] }>(`/api/TC/command?k=${logKey}`);

  const ask = async () => {
    const q = text.trim();
    if (!q) return;
    setBusy("ask");
    setError("");
    setDone(null);
    try {
      const res = await post<{ answer: string; proposal: { id: string; rows: Row[] } | null }>({ step: "ask", text: q, history });
      setHistory((h) => [...h, { role: "user" as const, text: q }, { role: "assistant" as const, text: res.answer }].slice(-10));
      setProposal(res.proposal);
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const apply = async () => {
    if (!proposal) return;
    const ok = proposal.rows.filter((r) => !r.problems.length).length;
    if (!window.confirm(`Apply ${ok} change${ok === 1 ? "" : "s"} to Timeless Clean in Xero?`)) return;
    setBusy("apply");
    setError("");
    try {
      const res = await post<{ applied: number; failed: number; results: Result[] }>({ step: "apply", proposalId: proposal.id });
      setDone(res);
      setProposal(null);
      setLogKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const undo = async (e: LogEntry) => {
    if (!window.confirm("Undo this batch? New invoices are removed (drafts deleted, approved ones voided) and edits put back where Xero allows.")) return;
    setBusy("undo");
    try {
      const res = await post<{ undone: number; kept: number }>({ step: "undo", batchId: e.batchId });
      window.alert(`Undone ${res.undone} · Left alone ${res.kept}`);
      setLogKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  };

  const valid = proposal?.rows.filter((r) => !r.problems.length).length ?? 0;
  const last = history.filter((t) => t.role === "assistant").at(-1);

  return (
    <>
      <div className="filters">
        <h2 style={{ margin: 0, fontSize: 18 }}>Tell me what to do</h2>
        <span className="lock">🔒 Writes to Xero (Timeless Clean) only after Apply</span>
      </div>
      <p className="hint">
        Write the request in Korean or English. The AI looks up Timeless Clean&apos;s invoices and prepares the changes; nothing is
        written until you check the list below and press Apply. Sales invoices only: create, edit, approve, void, delete drafts.
        E.g. {EXAMPLES.map((x) => `“${x}”`).join(" · ")}
      </p>
      {history.length > 0 && (
        <div className="chat">
          {history.slice(-6).map((t, i) => (
            <div key={i} className={t.role === "user" ? "muted" : ""} style={{ whiteSpace: "pre-line", marginBottom: 8 }}>
              {t.role === "user" ? "You: " : ""}{t.text}
            </div>
          ))}
        </div>
      )}
      <textarea
        className="paste"
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) ask(); }}
      />
      <div className="filters">
        <button className="btn primary" onClick={ask} disabled={!text.trim() || !!busy}>{busy === "ask" ? "Working…" : "Send"}</button>
        {history.length > 0 && <button className="btn" onClick={() => { setHistory([]); setProposal(null); }} disabled={!!busy}>New conversation</button>}
        <span className="muted">Ctrl+Enter to send</span>
      </div>
      <ErrorBox error={error} />

      {proposal && (
        <>
          <h3 style={{ marginTop: 16 }}>Proposed changes {last ? "" : ""}</h3>
          <div className="table-scroll" style={{ maxHeight: 620 }}>
            <table>
              <thead><tr><th>Invoice</th><th>Action</th><th>What changes</th><th className="num">Total excl. GST</th><th>Problem</th></tr></thead>
              <tbody>
                {proposal.rows.map((r, i) => (
                  <tr key={i} className={r.problems.length ? "blocked" : ""}>
                    <td className="strong">{r.invoice}<div className="muted">{r.contact}</div></td>
                    <td>{r.action}</td>
                    <td className="wrap-text">
                      {r.changes.map((c) => (
                        <div key={c.field} style={{ marginBottom: 4 }}>
                          <span className="muted">{c.field}: </span>
                          {c.before && <span style={{ whiteSpace: "pre-line", textDecoration: "line-through", color: "var(--muted)" }}>{c.before}</span>}
                          {c.before && " → "}
                          <span style={{ whiteSpace: "pre-line" }}>{c.after}</span>
                        </div>
                      ))}
                    </td>
                    <td className="num">{r.totalBefore !== null ? `${fmt(r.totalBefore)} → ` : ""}{fmt(r.totalAfter)}</td>
                    <td className="danger">{r.problems.join("; ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="filters">
            <button className="btn danger-btn" onClick={apply} disabled={valid === 0 || !!busy}>
              {busy === "apply" ? "Saving to Xero…" : `Apply ${valid} change${valid === 1 ? "" : "s"}`}
            </button>
            {proposal.rows.length > valid && <span className="muted">{proposal.rows.length - valid} with problems will be skipped</span>}
          </div>
        </>
      )}

      {done && (
        <div className={done.failed ? "error" : "okbox"}>
          Done — applied {done.applied} · failed {done.failed}
          {done.results.map((r, i) => (
            <div key={i}>{r.ok ? "✔" : "✖"} {r.before}{r.after ? ` → ${r.after}` : ""}{r.error ? `: ${r.error}` : ""}</div>
          ))}
        </div>
      )}

      {log.data && log.data.entries.length > 0 && (
        <details style={{ marginTop: 20 }}>
          <summary className="strong" style={{ cursor: "pointer" }}>Command history</summary>
          <div className="table-scroll">
            <table>
              <thead><tr><th>When</th><th>Who</th><th>Request</th><th className="num">OK</th><th className="num">Fail</th><th></th></tr></thead>
              <tbody>
                {log.data.entries.map((e) => (
                  <tr key={e.batchId}>
                    <td>{new Date(e.at).toLocaleString("en-AU", { timeZone: "Australia/Sydney" })}</td>
                    <td>{e.user}</td>
                    <td className="wrap-text">{e.action === "undo-command" ? "↩ " : ""}{e.detail}</td>
                    <td className="num">{e.okCount}</td>
                    <td className="num">{e.failCount || ""}</td>
                    <td>{e.action === "command" && e.okCount > 0 && (e.undone ? <span className="muted">Undone</span> : <button className="btn" onClick={() => undo(e)} disabled={!!busy}>Undo</button>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}
