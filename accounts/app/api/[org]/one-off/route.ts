import { NextResponse } from "next/server";
import { requireOneOff } from "@/lib/guard";
import { errorResponse, readOnlyAuth, xeroGet, xeroGetAll, xeroPostAs, XeroError } from "@/lib/xero";
import { sydneyToday } from "@/lib/invoices";
import { withOrgLock } from "@/lib/contacts-bulk";
import { ONE_OFF_CONTACTS, oneOffInvoice, parseOneOff, type OneOffJob, type OneOffKind } from "@/lib/one-off";
import { appendAudit, newBatchId, readAudit, type AuditResult } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Timeless Clean card → Bulk actions (owner, 29 Sep 2026): pasted one-off jobs → approved sales invoices, two boxes:
//   kind "regular" → "- One off jobs" · kind "foc" → "- One off jobs (FOC)"; both approved with 100% disc ($0, Paid).
// claire / miae / jenny.j / brian only (requireOneOff). Only the TC card has this.
//   GET                                   → recent batches (history)
//   POST { step: "preview", text, kind }        → parsed jobs + checks (no changes)
//   POST { step: "execute", text, lines, kind } → re-parse on the server, create the chosen "ok" lines, log
//   POST { step: "undo", batchId }              → drafts deleted, approved invoices without payments voided
const ORG = "TC";
const MAX_JOBS = 100;
const MAX_TEXT = 50_000;

interface Plan extends OneOffJob { status: "ok" | "invalid" | "duplicate"; note: string }
interface Summary { InvoiceID: string; InvoiceNumber?: string; Reference?: string; Status?: string; DateString?: string; SubTotal?: number; Total?: number; AmountPaid?: number; Contact?: { ContactID?: string } }
interface Saved { InvoiceID?: string; InvoiceNumber?: string; Status?: string; Total?: number; ValidationErrors?: { Message?: string }[] }

async function oneOffContactId(kind: OneOffKind): Promise<string> {
  const name = ONE_OFF_CONTACTS[kind];
  const data = await xeroGet<{ Contacts?: { ContactID: string; Name?: string }[] }>(ORG, "/Contacts", {
    where: `Name=="${name}"`,
    summaryOnly: "true",
  });
  const c = (data.Contacts ?? []).find((x) => x.Name === name);
  if (!c) throw new XeroError(`Timeless Clean: contact "${name}" not found`, 400);
  return c.ContactID;
}

/** Parse + flag lines already invoiced (same contact, date and amount excl. GST). */
async function plan(text: string, kind: OneOffKind): Promise<{ contactId: string; jobs: Plan[] }> {
  const jobs = parseOneOff(text, sydneyToday());
  const contactId = await oneOffContactId(kind);
  const dates = jobs.map((j) => j.date).filter(Boolean).sort();
  let existing: Summary[] = [];
  if (dates.length) {
    const [a, b] = [dates[0], dates[dates.length - 1]].map((d) => d.split("-").map(Number));
    existing = (await xeroGetAll<Summary>(ORG, "/Invoices", "Invoices", {
      ContactIDs: contactId,
      where: `Type=="ACCREC" AND Date>=DateTime(${a[0]},${a[1]},${a[2]}) AND Date<=DateTime(${b[0]},${b[1]},${b[2]})`,
      Statuses: "DRAFT,SUBMITTED,AUTHORISED,PAID",
      summaryOnly: "true",
    }, 5)).items;
  }
  const seen = new Set<string>();
  return {
    contactId,
    jobs: jobs.map((j): Plan => {
      if (j.problems.length) return { ...j, status: "invalid", note: j.problems.join(" · ") };
      const dup = existing.find((e) => (e.DateString ?? "").slice(0, 10) === j.date &&
        (Math.abs((e.SubTotal ?? 0) - j.amount) < 0.005 || (e.Reference ?? "").toLowerCase().startsWith(j.address.toLowerCase())));
      if (dup) return { ...j, status: "duplicate", note: `Already in Xero: ${dup.InvoiceNumber ?? "invoice"} (${dup.Status}) — same date and amount or address` };
      const k = `${j.date}|${j.amount}|${j.address.toLowerCase()}`;
      if (seen.has(k)) return { ...j, status: "duplicate", note: "Same job pasted twice" };
      seen.add(k);
      return { ...j, status: "ok", note: "" };
    }),
  };
}

export async function GET(_request: Request, ctx: RouteContext<"/api/[org]/one-off">) {
  const guard = await requireOneOff();
  if ("response" in guard) return guard.response;
  if ((await ctx.params).org.toUpperCase() !== ORG) return NextResponse.json({ error: "Only for Timeless Clean" }, { status: 404 });
  const entries = (await readAudit(ORG, 200))
    .filter((e) => e.action === "create-one-off" || e.action === "convert-one-off" || e.action === "undo-create-one-off")
    .slice(0, 30);
  const undone = new Set(entries.map((e) => e.undoOf).filter(Boolean));
  return NextResponse.json({
    entries: entries.map((e) => ({
      ...e,
      undone: undone.has(e.batchId),
      okCount: e.results.filter((r) => r.ok).length,
      failCount: e.results.filter((r) => !r.ok).length,
    })),
  });
}

export async function POST(request: Request, ctx: RouteContext<"/api/[org]/one-off">) {
  const guard = await requireOneOff();
  if ("response" in guard) return guard.response;
  if ((await ctx.params).org.toUpperCase() !== ORG) return NextResponse.json({ error: "Only for Timeless Clean" }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as {
    step?: string; text?: unknown; lines?: unknown; batchId?: unknown; kind?: unknown; invoiceIds?: unknown;
  };
  const kind: OneOffKind = body.kind === "regular" ? "regular" : "foc";
  try {
    if (body.step === "undo") {
      const all = await readAudit(ORG, 10_000);
      const entry = all.find((e) => e.batchId === body.batchId && (e.action === "create-one-off" || e.action === "convert-one-off"));
      if (!entry) return NextResponse.json({ error: "Batch not found" }, { status: 404 });
      if (all.some((e) => e.undoOf === entry.batchId)) return NextResponse.json({ error: "This batch was already undone" }, { status: 409 });
      return await withOrgLock(ORG, async () => {
        const ids = entry.results.filter((r) => r.ok && r.invoiceId).map((r) => r.invoiceId!);
        // Drafts are deleted; approved invoices without payments are voided; anything else is left alone.
        const now = ids.length
          ? (await xeroGet<{ Invoices?: Summary[] }>(ORG, "/Invoices", { IDs: ids.join(","), summaryOnly: "true" })).Invoices ?? []
          : [];
        const byId = new Map(now.map((i) => [i.InvoiceID, i]));
        const action = (id: string) => {
          const inv = byId.get(id);
          if (inv?.Status === "DRAFT") return "DELETED";
          if (inv?.Status === "AUTHORISED" && (inv.AmountPaid ?? 0) === 0) return "VOIDED";
          if (inv?.Status === "PAID" && Math.abs(inv.Total ?? 1) < 0.005) return "VOIDED"; // $0 FOC
          return null;
        };
        const undoId = newBatchId();
        const results: AuditResult[] = entry.results
          .filter((r) => r.ok && r.invoiceId)
          .map((r) => {
            const inv = byId.get(r.invoiceId!);
            return { ...r, before: r.after, after: action(r.invoiceId!) === "VOIDED" ? "(voided)" : "(deleted)", ok: false,
              error: `${inv ? `${inv.Status}, total ${inv.Total}` : "not found"} — left alone` };
          });
        const todo = ids.filter((id) => action(id));
        if (todo.length) {
          const { json } = await xeroPostAs<{ Invoices?: Saved[] }>(
            await readOnlyAuth(ORG),
            "/Invoices",
            { Invoices: todo.map((id) => ({ InvoiceID: id, Status: action(id) })) },
            { params: { summarizeErrors: "false" }, idempotencyKey: `${undoId}-undo` },
          );
          todo.forEach((id, j) => {
            const r = results.find((x) => x.invoiceId === id)!;
            const e = json.Invoices?.[j]?.ValidationErrors?.map((v) => v.Message).join("; ");
            r.ok = !e && !!json.Invoices?.[j];
            r.error = r.ok ? undefined : e || "Xero did not confirm";
          });
        }
        await appendAudit({
          batchId: undoId, at: new Date().toISOString(), user: guard.user.email, org: ORG,
          action: "undo-create-one-off", detail: `undo of ${entry.batchId}: drafts deleted, $0 invoices voided`, undoOf: entry.batchId, results,
        });
        return NextResponse.json({ deleted: results.filter((r) => r.ok).length, kept: results.filter((r) => !r.ok).length, results });
      });
    }

    const text = typeof body.text === "string" ? body.text : "";
    if (!text.trim()) return NextResponse.json({ error: "Paste the jobs first" }, { status: 400 });
    if (text.length > MAX_TEXT) return NextResponse.json({ error: "Text is too long" }, { status: 400 });

    if (body.step === "preview") return NextResponse.json(await plan(text, kind).then((p) => ({ jobs: p.jobs })));
    if (body.step !== "execute") return NextResponse.json({ error: "step must be preview, execute or undo" }, { status: 400 });

    const lines = new Set(Array.isArray(body.lines) ? body.lines.filter((x): x is number => Number.isInteger(x)) : []);
    if (lines.size === 0) return NextResponse.json({ error: "Nothing selected" }, { status: 400 });
    if (lines.size > MAX_JOBS) return NextResponse.json({ error: `Max ${MAX_JOBS} jobs per run` }, { status: 400 });

    return await withOrgLock(ORG, async () => {
      // Fresh plan: a job may have been invoiced since the preview.
      const { contactId, jobs } = await plan(text, kind);
      const todo = jobs.filter((j) => j.status === "ok" && lines.has(j.line));
      const skipped = lines.size - todo.length;
      const batchId = newBatchId();
      const results: AuditResult[] = todo.map((j) => ({
        contactId, before: `line ${j.line}`, after: `${j.date} · ${j.address} · ${j.amount.toFixed(2)}${j.source ? ` · ${j.source}` : ""}`, ok: false,
      }));
      if (todo.length) {
        try {
          const { json } = await xeroPostAs<{ Invoices?: Saved[] }>(
            await readOnlyAuth(ORG),
            "/Invoices",
            { Invoices: todo.map((j) => oneOffInvoice(contactId, j, kind)) },
            { params: { summarizeErrors: "false" }, idempotencyKey: `${batchId}-create` },
          );
          todo.forEach((_, i) => {
            const s = json.Invoices?.[i];
            const e = s?.ValidationErrors?.map((v) => v.Message).filter(Boolean).join("; ");
            if (s?.InvoiceID && !e) {
              results[i].ok = true;
              results[i].invoiceId = s.InvoiceID;
              results[i].after += ` → ${s.InvoiceNumber ?? "invoice"} (${s.Status ?? "?"})`;
              // Must come out at $0; say so if Xero kept an amount (the discount was not applied).
              if (typeof s.Total === "number" && Math.abs(s.Total) >= 0.005) {
                results[i].error = `Created but NOT $0 (total ${s.Total}) — check ${s.InvoiceNumber} in Xero`;
              }
            } else {
              results[i].error = e || "Xero did not confirm";
            }
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          results.forEach((r) => (r.error = msg));
        }
      }
      await appendAudit({
        batchId, at: new Date().toISOString(), user: guard.user.email, org: ORG, action: "create-one-off",
        detail: `${todo.length} approved $0 (100% disc, paid) invoices on "${ONE_OFF_CONTACTS[kind]}"`, results,
      });
      return NextResponse.json({
        batchId,
        created: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
        skipped,
        results,
      });
    });
  } catch (err) {
    const { body: errBody, status } = errorResponse(err);
    return NextResponse.json(errBody, { status });
  }
}
