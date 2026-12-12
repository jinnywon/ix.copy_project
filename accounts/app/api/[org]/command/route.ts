import { NextResponse } from "next/server";
import { requireOneOff } from "@/lib/guard";
import { errorResponse, readOnlyAuth, xeroPostAs } from "@/lib/xero";
import { withOrgLock } from "@/lib/contacts-bulk";
import { previewOp, restorePayload, xeroPayload, type CurrentInvoice, type PlanOp } from "@/lib/invoice-plan";
import { dropProposal, loadInvoices, runCommand, takeProposal } from "@/lib/tc-command";
import { appendAudit, newBatchId, readAudit, type AuditResult } from "@/lib/audit";
import type { ChatTurn } from "@/lib/assistant";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Timeless Clean → Bulk actions → command box (owner, 29 Sep 2026). claire / miae / jenny.j / brian (requireOneOff).
//   POST { step: "ask", text, history }  → Claude reads Xero and proposes changes (nothing written) → { answer, proposal }
//   POST { step: "apply", proposalId }   → re-checks every invoice against Xero now, applies what is still valid, logs
//   POST { step: "undo", batchId }       → new invoices removed (draft deleted / $0 voided), edits put back where Xero allows
//   GET                                  → recent command batches
const ORG = "TC";
const LIMIT = 20; // requests per person per 10 minutes
const recent = new Map<string, number[]>();

interface Saved { InvoiceID?: string; InvoiceNumber?: string; Status?: string; Total?: number; ValidationErrors?: { Message?: string }[] }
const errsOf = (s?: Saved) => s?.ValidationErrors?.map((v) => v.Message).filter(Boolean).join("; ");
const totalMismatch = (e: string) => /line total|Total for this document/i.test(e);

/** POST a batch; items rejected over the line total are retried once with the discounted LineAmount sent. */
async function postBatch(
  items: { payload: (withLineAmount: boolean) => Record<string, unknown> }[],
  key: string,
): Promise<{ saved?: Saved; error?: string }[]> {
  const auth = await readOnlyAuth(ORG);
  const out: { saved?: Saved; error?: string }[] = items.map(() => ({ error: "Not sent" }));
  let todo = items.map((it, i) => ({ it, i }));
  for (const withLineAmount of [false, true]) {
    if (!todo.length) break;
    const retry: typeof todo = [];
    try {
      const { json } = await xeroPostAs<{ Invoices?: Saved[] }>(
        auth, "/Invoices", { Invoices: todo.map(({ it }) => it.payload(withLineAmount)) },
        { params: { summarizeErrors: "false" }, idempotencyKey: `${key}-${withLineAmount ? 2 : 1}` },
      );
      todo.forEach(({ i, it }, j) => {
        const s = json.Invoices?.[j];
        const e = errsOf(s);
        if (s?.InvoiceID && !e) out[i] = { saved: s };
        else {
          out[i] = { error: e || "Xero did not confirm" };
          if (e && totalMismatch(e)) retry.push({ it, i });
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      todo.forEach(({ i }) => (out[i] = { error: msg }));
    }
    todo = retry;
  }
  return out;
}

const describe = (op: PlanOp, cur?: CurrentInvoice) =>
  op.kind === "create" ? `new invoice for ${op.contactName} (${op.date})` : `${op.kind} ${cur?.number ?? op.invoiceId}`;

export async function GET(_request: Request, ctx: RouteContext<"/api/[org]/command">) {
  const guard = await requireOneOff();
  if ("response" in guard) return guard.response;
  if ((await ctx.params).org.toUpperCase() !== ORG) return NextResponse.json({ error: "Only for Timeless Clean" }, { status: 404 });
  const entries = (await readAudit(ORG, 300)).filter((e) => e.action === "command" || e.action === "undo-command").slice(0, 30);
  const undone = new Set(entries.map((e) => e.undoOf).filter(Boolean));
  return NextResponse.json({
    entries: entries.map((e) => ({
      batchId: e.batchId, at: e.at, user: e.user, action: e.action, detail: e.detail, undone: undone.has(e.batchId),
      okCount: e.results.filter((r) => r.ok).length, failCount: e.results.filter((r) => !r.ok).length,
      results: e.results.map((r) => ({ before: r.before, after: r.after, ok: r.ok, error: r.error })),
    })),
  });
}

export async function POST(request: Request, ctx: RouteContext<"/api/[org]/command">) {
  const guard = await requireOneOff();
  if ("response" in guard) return guard.response;
  if ((await ctx.params).org.toUpperCase() !== ORG) return NextResponse.json({ error: "Only for Timeless Clean" }, { status: 404 });
  const user = guard.user.email;
  const body = (await request.json().catch(() => ({}))) as { step?: string; text?: unknown; history?: unknown; proposalId?: unknown; batchId?: unknown };

  try {
    if (body.step === "ask") {
      if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "AI is not set up (ANTHROPIC_API_KEY missing)" }, { status: 503 });
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) return NextResponse.json({ error: "Write what you want done" }, { status: 400 });
      if (text.length > 20_000) return NextResponse.json({ error: "Too long" }, { status: 400 });
      const now = Date.now();
      const times = (recent.get(user) ?? []).filter((t) => now - t < 600_000);
      times.push(now);
      recent.set(user, times);
      if (times.length > LIMIT) return NextResponse.json({ error: "Too many requests — wait a few minutes" }, { status: 429 });
      const history = (Array.isArray(body.history) ? body.history : [])
        .filter((t): t is ChatTurn => !!t && typeof t === "object" && (t.role === "user" || t.role === "assistant") && typeof t.text === "string" && !!t.text)
        .slice(-10);
      while (history.length && history[0].role !== "user") history.shift();
      return NextResponse.json(await runCommand(user, history, text));
    }

    if (body.step === "apply") {
      const p = takeProposal(String(body.proposalId ?? ""), user);
      if (!p) return NextResponse.json({ error: "This proposal expired — ask again" }, { status: 410 });
      return await withOrgLock(ORG, async () => {
        // Re-check against Xero now: skip anything changed since the preview or no longer valid.
        const ids = [...new Set(p.ops.filter((o) => o.kind !== "create").map((o) => (o as { invoiceId: string }).invoiceId))];
        const now = await loadInvoices(ids);
        const batchId = newBatchId();
        const results: AuditResult[] = [];
        const send: { op: PlanOp; cur?: CurrentInvoice; r: AuditResult }[] = [];
        for (const op of p.ops) {
          const cur = op.kind === "create" ? undefined : now[op.invoiceId];
          const before = op.kind === "create" ? undefined : p.current[op.invoiceId];
          const r: AuditResult = { contactId: "", before: describe(op, cur), after: "", ok: false, op, prev: cur };
          results.push(r);
          const problems = previewOp(op, cur).problems;
          if (op.kind !== "create" && (!cur || !before || cur.updatedAt !== before.updatedAt)) r.error = "Changed in Xero since the preview — skipped";
          else if (problems.length) r.error = problems.join("; ");
          else send.push({ op, cur, r });
        }
        const saved = await postBatch(send.map(({ op, cur }) => ({ payload: (w: boolean) => xeroPayload(op, cur, w) })), batchId);
        send.forEach(({ r }, i) => {
          const s = saved[i];
          if (s.saved) {
            r.ok = true;
            r.invoiceId = s.saved.InvoiceID;
            r.after = `${s.saved.InvoiceNumber ?? ""} ${s.saved.Status ?? ""} total ${s.saved.Total ?? "?"}`.trim();
          } else r.error = s.error;
        });
        await appendAudit({ batchId, at: new Date().toISOString(), user, org: ORG, action: "command", detail: p.request.slice(0, 300), results });
        dropProposal(p.id);
        return NextResponse.json({
          applied: results.filter((r) => r.ok).length,
          failed: results.filter((r) => !r.ok).length,
          results: results.map((r) => ({ before: r.before, after: r.after, ok: r.ok, error: r.error })),
        });
      });
    }

    if (body.step === "undo") {
      const all = await readAudit(ORG, 10_000);
      const entry = all.find((e) => e.batchId === body.batchId && e.action === "command");
      if (!entry) return NextResponse.json({ error: "Batch not found" }, { status: 404 });
      if (all.some((e) => e.undoOf === entry.batchId)) return NextResponse.json({ error: "This batch was already undone" }, { status: 409 });
      return await withOrgLock(ORG, async () => {
        const done = entry.results.filter((r) => r.ok && r.invoiceId);
        const now = await loadInvoices(done.map((r) => r.invoiceId!));
        const undoId = newBatchId();
        const results: AuditResult[] = [];
        const send: { payload: Record<string, unknown>; r: AuditResult }[] = [];
        for (const r of done) {
          const op = r.op as PlanOp;
          const cur = now[r.invoiceId!];
          const prev = r.prev as CurrentInvoice | undefined;
          const u: AuditResult = { contactId: "", before: `${cur?.number ?? r.invoiceId} (${cur?.status ?? "?"})`, after: "", ok: false, invoiceId: r.invoiceId };
          results.push(u);
          if (!cur) { u.error = "Not found"; continue; }
          if (op.kind === "void" || op.kind === "delete") { u.error = "Xero can't bring back a voided or deleted invoice"; continue; }
          const approvedNow = op.kind === "create" ? op.status === "AUTHORISED" : !!op.approve && prev?.status !== "AUTHORISED";
          if (cur.status === "DRAFT" || cur.status === "SUBMITTED") {
            if (op.kind === "create") { u.after = "deleted"; send.push({ payload: { InvoiceID: cur.id, Status: "DELETED" }, r: u }); }
            else if (prev) { u.after = "restored"; send.push({ payload: restorePayload(prev, op), r: u }); }
          } else if (approvedNow && cur.amountPaid === 0) {
            // Xero can't turn an approved invoice back into a draft — voided instead.
            u.after = "voided";
            send.push({ payload: { InvoiceID: cur.id, Status: "VOIDED" }, r: u });
          } else if (op.kind === "update" && prev && cur.amountPaid === 0) {
            u.after = "restored";
            send.push({ payload: restorePayload(prev, op), r: u });
          } else u.error = `${cur.status}${cur.amountPaid ? " with payments" : ""} — left alone`;
        }
        const saved = await postBatch(send.map(({ payload }) => ({ payload: () => payload })), undoId);
        send.forEach(({ r }, i) => { if (saved[i].saved) r.ok = true; else r.error = saved[i].error; });
        await appendAudit({ batchId: undoId, at: new Date().toISOString(), user, org: ORG, action: "undo-command", detail: `undo of: ${entry.detail}`, undoOf: entry.batchId, results });
        return NextResponse.json({ undone: results.filter((r) => r.ok).length, kept: results.filter((r) => !r.ok).length });
      });
    }

    return NextResponse.json({ error: "step must be ask, apply or undo" }, { status: 400 });
  } catch (err) {
    const { body: errBody, status } = errorResponse(err);
    return NextResponse.json(errBody, { status });
  }
}
