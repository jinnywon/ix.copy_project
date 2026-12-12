"use client";

import { useEffect, useState } from "react";
import { BASE_PATH } from "@/lib/base";

// Follow-up note cell (Outstanding payments, owner 8 Oct 2026): the box is always there — type and click away (or
// Ctrl+Enter) to save, clear it to delete. One note per customer, no history. Kept on the ix server, never in Xero.

export interface FollowNote { text: string; by: string; at: string }

export function FollowNoteCell({ noteKey, note, onSaved }: {
  noteKey: string | null; note: FollowNote | null; onSaved: (key: string, note: FollowNote | null) => void;
}) {
  const saved = note?.text ?? "";
  const [text, setText] = useState(saved);
  const [state, setState] = useState<"" | "saving" | "saved" | "error">("");
  const [error, setError] = useState("");
  useEffect(() => setText(saved), [saved]);
  // The box grows with the note so all of it shows at once (owner, 12 Oct 2026) — by CSS (field-sizing: content in
  // globals.css), not by measuring: one box per customer measuring itself re-laid out the whole page each time and
  // froze Outstanding payments with ~1,000 boxes (4 Nov 2026). `rows` is the fallback for browsers without it.
  const rows = Math.max(2, text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 40)), 0));
  if (!noteKey) return null;

  const save = async () => {
    if (text.trim() === saved.trim()) return;
    setState("saving");
    try {
      const res = await fetch(`${BASE_PATH}/api/outstanding/notes`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: noteKey, text }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      onSaved(noteKey, json.note ?? null);
      setState("saved");
      setTimeout(() => setState((s) => (s === "saved" ? "" : s)), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  };

  return (
    <div className="fnote" onClick={(e) => e.stopPropagation()}>
      <textarea
        className="fnote-input"
        rows={rows}
        maxLength={1000}
        value={text}
        onChange={(e) => { setText(e.target.value); setState(""); }}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) (e.target as HTMLTextAreaElement).blur(); }}
      />
      {state === "saving" && <div className="muted small">Saving…</div>}
      {state === "saved" && <div className="muted small">Saved</div>}
      {state === "error" && <div className="danger small">Not saved — {error}</div>}
    </div>
  );
}
