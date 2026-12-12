import { NextResponse } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireStaff } from "@/lib/guard";
import { errorResponse } from "@/lib/xero";
import { applyRenames, planRename, withOrgLock } from "@/lib/contacts-bulk";
import { createSites, planSites } from "@/lib/sites-bulk";
import { appendAudit, newBatchId } from "@/lib/audit";
import { dropBulkProposal, runBulkCommand, takeBulkProposal } from "@/lib/bulk-command";
import { applyInvoiceNotices, planInvoiceNotices } from "@/lib/invoice-notice";
import type { ChatTurn } from "@/lib/assistant";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Bulk actions → command box (owner, 14 Oct 2026), SOR / TCCS / TPM / TF. All signed-in staff (requireStaff), as before.
//   POST { step: "ask", text, history }       → Claude reads Xero and proposes ONE change set (nothing written)
//   POST { step: "apply", proposalId, ids? }  → the plan is worked out again from Xero now; the chosen rows that are still
//                                                "ok" are written, logged as rename-contacts / create-sites (History → Undo)
const LIMIT = 20; // asks per person per 10 minutes
const recent = new Map<string, number[]>();

export async function POST(request: Request, ctx: RouteContext<"/api/[org]/bulk-command">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });
  const user = guard.user.email;
  const body = (await request.json().catch(() => ({}))) as { step?: string; text?: unknown; history?: unknown; proposalId?: unknown; ids?: unknown };

  try {
    if (body.step === "ask") {
      if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "AI is not set up (ANTHROPIC_API_KEY missing)" }, { status: 503 });
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) return NextResponse.json({ error: "Write what you want done" }, { status: 400 });
      if (text.length > 50_000) return NextResponse.json({ error: "Too long" }, { status: 400 });
      const now = Date.now();
      const times = (recent.get(user) ?? []).filter((t) => now - t < 600_000);
      times.push(now);
      recent.set(user, times);
      if (times.length > LIMIT) return NextResponse.json({ error: "Too many requests — wait a few minutes" }, { status: 429 });
      const history = (Array.isArray(body.history) ? body.history : [])
        .filter((t): t is ChatTurn => !!t && typeof t === "object" && (t.role === "user" || t.role === "assistant") && typeof t.text === "string" && !!t.text)
        .slice(-10);
      while (history.length && history[0].role !== "user") history.shift();
      return NextResponse.json(await runBulkCommand(org, user, history, text));
    }

    if (body.step === "apply") {
      const p = takeBulkProposal(String(body.proposalId ?? ""), user, org);
      if (!p) return NextResponse.json({ error: "This proposal expired — ask again" }, { status: 410 });
      const chosen = new Set(Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === "string") : p.rows.filter((r) => r.status === "ok").map((r) => r.id));
      if (!chosen.size) return NextResponse.json({ error: "Nothing selected" }, { status: 400 });
      return await withOrgLock(org, async () => {
        const batchId = newBatchId();
        if (p.kind === "rename") {
          if (chosen.size > 500) return NextResponse.json({ error: "Max 500 contacts per run" }, { status: 400 });
          // Fresh plan: names may have changed since the preview; only rows still valid are applied.
          const plan = await planRename(org, p.rule, p.scope);
          const changes = plan.filter((x) => x.status === "ok" && chosen.has(x.contactId));
          const results = await applyRenames(org, changes, batchId);
          await appendAudit({
            batchId, at: new Date().toISOString(), user, org, action: "rename-contacts",
            detail: `${p.scope === "repeating" ? "repeating contacts" : "all contacts"}: ${p.rule.match} "${p.rule.find}" → "${p.rule.replace}" (command box)`,
            results,
          });
          dropBulkProposal(p.id);
          return NextResponse.json({ applied: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, skipped: chosen.size - changes.length, results: results.map((r) => ({ before: r.before, after: r.after, ok: r.ok, error: r.error })) });
        }
        if (p.kind === "notice") {
          if (chosen.size > 1000) return NextResponse.json({ error: "Max 1000 invoices per run" }, { status: 400 });
          // Fresh plan: an invoice may have been sent, paid or given a NOTICE since the preview; only rows still "ok" are written.
          const plan = await planInvoiceNotices(org, p.date);
          const rows = plan.filter((x) => x.status === "ok" && chosen.has(x.id));
          const results = await applyInvoiceNotices(org, rows, batchId);
          await appendAudit({
            batchId, at: new Date().toISOString(), user, org, action: "invoice-notice",
            detail: `price increase NOTICE (/4 /3 /43 from the repeating invoice) put on top of ${p.date} invoices (Approve / Draft, not sent) (command box)`,
            results,
          });
          dropBulkProposal(p.id);
          return NextResponse.json({ applied: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, skipped: chosen.size - rows.length, results: results.map((r) => ({ before: r.before, after: r.after, ok: r.ok, error: r.error })) });
        }
        if (chosen.size > 50) return NextResponse.json({ error: "Max 50 sites per run" }, { status: 400 });
        // Fresh check: a contact may have been added in Xero since the preview.
        const plan = await planSites(org, p.text);
        const sites = plan.filter((s) => s.status === "ok" && chosen.has(s.name));
        const results = await createSites(org, sites, p.options, batchId);
        const o = p.options;
        await appendAudit({
          batchId, at: new Date().toISOString(), user, org, action: "create-sites",
          detail:
            `new contacts + repeating invoices: ${sites.map((s) => s.name).join(", ")} · first ${o.startDate}, due +${o.dueDays} days, ` +
            `discount ${o.discountRate}%, ref "${o.reference}", ${o.draft ? "draft" : o.approveForSending ? "approved for sending" : "approved"}, email ${o.email} (command box)`,
          results,
        });
        dropBulkProposal(p.id);
        return NextResponse.json({ applied: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, skipped: chosen.size - sites.length, results: results.map((r) => ({ before: r.before, after: r.after, ok: r.ok, error: r.error })) });
      });
    }

    return NextResponse.json({ error: "step must be ask or apply" }, { status: 400 });
  } catch (err) {
    const { body: errBody, status } = errorResponse(err);
    return NextResponse.json(errBody, { status });
  }
}
