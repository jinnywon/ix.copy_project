"use client";

import { useRef, useState } from "react";
import { BASE_PATH } from "@/lib/base";
import type { RenameProposal } from "@/lib/assistant";

interface Turn {
  role: "user" | "assistant";
  text: string;
  proposals?: RenameProposal[];
  error?: boolean;
}

const EXAMPLES = [
  "Who owes us the most money that is over 60 days?",
  "Show unpaid invoices for Knight Frank",
  "What is the status of INV-35168?",
  "Profit and loss for last month",
  "지난달 네 회사 총 인보이스 금액",
];

export function AskBar({
  org,
  isAccounts,
  onReviewProposal,
}: {
  org: string;
  isAccounts: boolean;
  onReviewProposal: (p: RenameProposal) => void;
}) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const send = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    // Only successful exchanges go back to the model as history.
    const history = turns.filter((t) => !t.error).map(({ role, text }) => ({ role, text }));
    setTurns((t) => [...t, { role: "user", text }]);
    setQuestion("");
    setBusy(true);
    try {
      const res = await fetch(`${BASE_PATH}/api/${org}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, history }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      setTurns((t) => [...t, { role: "assistant", text: json.answer, proposals: json.proposals }]);
    } catch (e) {
      // Drop the failed question from history so the next attempt starts clean.
      setTurns((t) => [
        ...t.slice(0, -1).concat({ ...t[t.length - 1], error: true }),
        { role: "assistant", text: e instanceof Error ? e.message : String(e), error: true },
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  return (
    <section className="ask">
      <div className="ask-row">
        <span className="ask-label">✨ Ask AI</span>
        <textarea
          ref={inputRef}
          rows={1}
          value={question}
          placeholder={`Ask about ${org} in plain words — e.g. "${EXAMPLES[0]}"`}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(question);
            }
          }}
        />
        <button className="btn primary" onClick={() => send(question)} disabled={busy || !question.trim()}>
          {busy ? "Thinking…" : "Ask"}
        </button>
        {turns.length > 0 && (
          <button className="btn" onClick={() => setTurns([])} disabled={busy}>Clear</button>
        )}
      </div>

      {turns.length === 0 ? (
        <div className="ask-examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} className="chip" onClick={() => send(ex)} disabled={busy}>{ex}</button>
          ))}
          {isAccounts && (
            <button className="chip" onClick={() => send('Prepare removing "- " from the start of contact names on repeating invoices')} disabled={busy}>
              🔒 Prepare a bulk rename
            </button>
          )}
        </div>
      ) : (
        <div className="ask-log">
          {turns.map((t, i) => (
            <div key={i} className={`turn ${t.role} ${t.error ? "err" : ""}`}>
              <div className="bubble">{t.text}</div>
              {t.proposals?.map((p, j) => (
                <div key={j} className="proposal">
                  <span>
                    {p.org}: rename <b>{p.ready}</b> contacts ({p.rule.match} &quot;{p.rule.find}&quot; → &quot;{p.rule.replace}&quot;)
                    {p.blocked > 0 && <>, {p.blocked} blocked</>}. Nothing has changed yet.
                  </span>
                  <button className="btn" onClick={() => onReviewProposal(p)}>Review in Bulk actions →</button>
                </div>
              ))}
            </div>
          ))}
          {busy && <div className="turn assistant"><div className="bubble muted">Looking it up in Xero…</div></div>}
        </div>
      )}
      <p className="hint">Answers come from live Xero data. The AI can only read — it never changes anything in Xero.</p>
    </section>
  );
}
