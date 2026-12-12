"use client";

import { useEffect, useState } from "react";
import { ErrorBox } from "./shared";
import { BASE_PATH } from "@/lib/base";

// Bulk actions → command box for SOR / TCCS / TPM / TF (owner, 14 Oct 2026): write the request → the AI finds things in
// Xero and prepares the change → tick / untick → Apply (app/api/[org]/bulk-command). Undo is in History below.

interface Row { id: string; before: string; after: string; status: string; note: string }
interface Turn { role: "user" | "assistant"; text: string }
interface Result { before: string; after: string; ok: boolean; error?: string }

const EXAMPLES = [
  "Repeating 인보이스 description 에서 Twice a week / Three times a week 같은 주 단위 표현을 전부 찾아줘",
  "Repeating 고객 이름 앞의 \"- \" 를 지워줘",
  "새 사이트 추가: (붙여넣기) — 첫 인보이스 30/10, 이메일 info@…",
];

export function BulkCommand({ org, preset, presetKey, onDone }: { org: string; preset?: string; presetKey?: number; onDone: () => void }) {
  const [text, setText] = useState("");
  const [history, setHistory] = useState<Turn[]>([]);
  const [proposal, setProposal] = useState<{ id: string; kind: string; rows: Row[] } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ applied: number; failed: number; skipped: number; results: Result[] } | null>(null);

  useEffect(() => { if (preset) setText(preset); }, [preset, presetKey]);
  useEffect(() => { setHistory([]); setProposal(null); setDone(null); }, [org]);

  const post = async <T,>(body: unknown): Promise<T> => {
    const res = await fetch(`${BASE_PATH}/api/${org}/bulk-command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? res.statusText);
    return json as T;
  };

  const ask = async () => {
    const q = text.trim();
    if (!q) return;
    setBusy("ask"); setError(""); setDone(null);
    try {
      const res = await post<{ answer: string; proposal: { id: string; kind: string; rows: Row[] } | null }>({ step: "ask", text: q, history });
      setHistory((h) => [...h, { role: "user" as const, text: q }, { role: "assistant" as const, text: res.answer }].slice(-10));
      setProposal(res.proposal);
      setPicked(new Set((res.proposal?.rows ?? []).filter((r) => r.status === "ok").map((r) => r.id)));
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const apply = async () => {
    if (!proposal || !picked.size) return;
    const what = proposal.kind === "rename" ? "contact renames" : proposal.kind === "notice" ? "invoice NOTICE lines" : "new sites (contact + repeating invoice)";
    if (!window.confirm(`Apply ${picked.size} ${what} to ${org} in Xero?\nEverything is checked against Xero again first; Undo is in History.`)) return;
    setBusy("apply"); setError("");
    try {
      const res = await post<{ applied: number; failed: number; skipped: number; results: Result[] }>({ step: "apply", proposalId: proposal.id, ids: [...picked] });
      setDone(res);
      setProposal(null);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const okRows = proposal?.rows.filter((r) => r.status === "ok") ?? [];
  const tick = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  return (
    <>
      <div className="filters">
        <h2 style={{ margin: 0, fontSize: 18 }}>Bulk actions — tell me what to do</h2>
        <span className="lock">🔒 Writes to Xero ({org}) only after Apply</span>
      </div>
      <p className="hint">
        Write the request in Korean or English. The AI looks things up in {org}&apos;s Xero (repeating invoices, contacts), shows what it found
        and prepares the change; nothing is written until you tick the rows and press Apply. Can change now: contact names, new sites
        (contact + repeating invoice). Finding text in repeating invoices works; changing repeating-invoice lines comes later.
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
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) ask(); }}
      />
      <div className="filters">
        <button className="btn primary" onClick={ask} disabled={!text.trim() || !!busy}>{busy === "ask" ? "Looking in Xero…" : "Send"}</button>
        {history.length > 0 && <button className="btn" onClick={() => { setHistory([]); setProposal(null); setDone(null); }} disabled={!!busy}>New conversation</button>}
        <span className="muted">Ctrl+Enter to send</span>
      </div>
      <ErrorBox error={error} />

      {proposal && (
        <>
          <h3 style={{ marginTop: 16 }}>{proposal.kind === "rename" ? "Contact renames" : proposal.kind === "notice" ? "Invoice NOTICE lines" : "New sites"} — {okRows.length} ready{proposal.rows.length > okRows.length ? `, ${proposal.rows.length - okRows.length} skipped` : ""}</h3>
          <div className="filters stickybar" style={{ alignItems: "center" }}>
            <button className="btn" onClick={() => setPicked(new Set(okRows.map((r) => r.id)))}>Select all</button>
            <button className="btn" onClick={() => setPicked(new Set())}>Clear</button>
            <button className="btn danger-btn" onClick={apply} disabled={!picked.size || !!busy}>
              {busy === "apply" ? "Saving to Xero…" : `Apply ${picked.size}`}
            </button>
          </div>
          <div className="table-scroll" style={{ maxHeight: 620 }}>
            <table>
              <thead><tr><th className="ckcol"></th><th>Before</th><th>After</th><th>Status</th></tr></thead>
              <tbody>
                {proposal.rows.map((r) => (
                  <tr key={r.id} className={r.status === "ok" ? "" : "blocked"}>
                    <td className="ckcol">{r.status === "ok" && <input type="checkbox" className="pdfck" checked={picked.has(r.id)} onChange={(e) => tick(r.id, e.target.checked)} />}</td>
                    <td className="wrap-text">{r.before}</td>
                    <td className="wrap-text strong">{r.after}</td>
                    <td className={r.status === "ok" ? "muted" : "danger"}>{r.status}{r.note ? ` — ${r.note}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {done && (
        <div className={done.failed ? "error" : "okbox"}>
          Done — applied {done.applied} · failed {done.failed}{done.skipped ? ` · skipped ${done.skipped} (changed in Xero since the preview)` : ""}
          {done.results.filter((r) => !r.ok).map((r, i) => <div key={i}>✖ {r.before}: {r.error}</div>)}
        </div>
      )}
    </>
  );
}
