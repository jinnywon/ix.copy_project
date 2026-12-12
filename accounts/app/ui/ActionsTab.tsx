"use client";

import { useState } from "react";
import { ErrorBox, useApi } from "./shared";
import { BASE_PATH } from "@/lib/base";
import { BulkCommand } from "./BulkCommand";

type Match = "startsWith" | "contains" | "endsWith";
interface Rule { match: Match; find: string; replace: string }
interface Result { contactId: string; before: string; after: string; ok: boolean; error?: string }
interface LogEntry {
  batchId: string; at: string; user: string; action: string; detail: string; undoOf?: string;
  undone: boolean; okCount: number; failCount: number; results: Result[];
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(BASE_PATH + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json as T;
}

/** A rule handed over from Ask AI. `nonce` changes each time so the same rule can be re-opened. */
export interface ActionPreset { scope: "repeating" | "all"; rule: Rule; nonce: number }

const MATCH_WORDS: Record<Match, string> = { startsWith: "starts with", contains: "contains", endsWith: "ends with" };

// Bulk actions (owner, 14 Oct 2026): one command box (BulkCommand) in place of the New sites and Bulk rename forms,
// then the History of every batch with Undo.
export function ActionsTab({ org, preset }: { org: string; preset?: ActionPreset | null }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [logKey, setLogKey] = useState(0);
  const log = useApi<{ entries: LogEntry[] }>(`/api/${org}/actions/log?k=${logKey}`);

  // Ask AI handed over a rename: put it into the box as words (the person still presses Send, then Apply).
  const presetText = preset
    ? `${preset.scope === "repeating" ? "Repeating invoice" : "All"} contacts: names that ${MATCH_WORDS[preset.rule.match]} "${preset.rule.find}" → ` +
      `${preset.rule.replace ? `"${preset.rule.replace}"` : "remove it"}`
    : undefined;

  const undo = async (entry: LogEntry) => {
    const what = entry.action === "create-sites"
      ? `delete the ${entry.okCount} repeating invoices and archive the new contacts`
      : entry.action === "invoice-notice" ? `take the NOTICE line off ${entry.okCount} invoices` : `${entry.okCount} contacts`;
    if (!window.confirm(`Undo this batch (${what})?`)) return;
    setBusy("undo");
    setError("");
    try {
      const res = await post<{ restored: number; failed: number; skipped: number }>(`/api/${org}/actions/undo`, { batchId: entry.batchId });
      window.alert(`Restored ${res.restored} · Failed ${res.failed} · Skipped (renamed again since) ${res.skipped}`);
      setLogKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <BulkCommand org={org} preset={presetText} presetKey={preset?.nonce} onDone={() => setLogKey((k) => k + 1)} />
      <ErrorBox error={error} />

      <details style={{ marginTop: 28 }}>
      <summary className="strong" style={{ cursor: "pointer" }}>History</summary>
      <ErrorBox error={log.error} />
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
                    {(e.action === "rename-contacts" || e.action === "create-sites" || e.action === "invoice-notice") && e.okCount > 0 && (
                      e.undone ? <span className="muted">Undone</span> : (
                        <button className="btn" onClick={() => undo(e)} disabled={!!busy}>Undo</button>
                      )
                    )}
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
