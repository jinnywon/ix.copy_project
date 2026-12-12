import { NextResponse } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireStaff } from "@/lib/guard";
import { errorResponse } from "@/lib/xero";
import { applyRenames, loadAllContacts, withOrgLock } from "@/lib/contacts-bulk";
import { appendAudit, newBatchId, readAudit } from "@/lib/audit";
import { undoSites } from "@/lib/sites-bulk";
import { undoInvoiceNotices } from "@/lib/invoice-notice";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// POST /api/[org]/actions/undo { batchId }   (all signed-in staff — owner, 29 Sep 2026)
// rename-contacts: puts back the old names — only for contacts still carrying the name that batch set.
// create-sites:    deletes the repeating invoices it made and archives the contacts it created.
export async function POST(request: Request, ctx: RouteContext<"/api/[org]/actions/undo">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;

  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });

  const { batchId } = (await request.json().catch(() => ({}))) as { batchId?: string };
  const all = await readAudit(org, 10_000);
  const entry = all.find((e) => e.batchId === batchId && (e.action === "rename-contacts" || e.action === "create-sites" || e.action === "invoice-notice"));
  if (!entry) return NextResponse.json({ error: "Batch not found" }, { status: 404 });
  if (all.some((e) => e.undoOf === entry.batchId)) return NextResponse.json({ error: "This batch was already undone" }, { status: 409 });

  if (entry.action === "invoice-notice") {
    try {
      return await withOrgLock(org, async () => {
        const undoId = newBatchId();
        const results = await undoInvoiceNotices(org, entry.results.filter((r) => r.ok), undoId);
        await appendAudit({
          batchId: undoId, at: new Date().toISOString(), user: guard.user.email, org, action: "undo-invoice-notice",
          detail: `undo of ${entry.batchId}: NOTICE line taken off the invoices again`, undoOf: entry.batchId, results,
        });
        return NextResponse.json({ org, batchId: undoId, restored: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, skipped: 0, results });
      });
    } catch (err) {
      const { body, status } = errorResponse(err);
      return NextResponse.json(body, { status });
    }
  }

  if (entry.action === "create-sites") {
    try {
      return await withOrgLock(org, async () => {
        const undoId = newBatchId();
        const results = await undoSites(org, entry.results.filter((r) => r.ok || r.contactCreated), undoId);
        await appendAudit({
          batchId: undoId,
          at: new Date().toISOString(),
          user: guard.user.email,
          org,
          action: "undo-create-sites",
          detail: `undo of ${entry.batchId}: repeating invoices deleted, new contacts archived`,
          undoOf: entry.batchId,
          results,
        });
        return NextResponse.json({
          org,
          batchId: undoId,
          restored: results.filter((r) => r.ok).length,
          failed: results.filter((r) => !r.ok).length,
          skipped: 0,
          results,
        });
      });
    } catch (err) {
      const { body, status } = errorResponse(err);
      return NextResponse.json(body, { status });
    }
  }

  try {
    return await withOrgLock(org, async () => {
      const current = new Map((await loadAllContacts(org)).map((c) => [c.id, c.name]));
      const done = entry.results.filter((r) => r.ok);
      const changes = done
        .filter((r) => current.get(r.contactId) === r.after)
        .map((r) => ({ contactId: r.contactId, before: r.after, after: r.before }));
      const skipped = done.length - changes.length;

      const undoId = newBatchId();
      const results = await applyRenames(org, changes, undoId);
      await appendAudit({
        batchId: undoId,
        at: new Date().toISOString(),
        user: guard.user.email,
        org,
        action: "undo-rename-contacts",
        detail: `undo of ${entry.batchId} (${entry.detail})`,
        undoOf: entry.batchId,
        results,
      });
      return NextResponse.json({
        org,
        batchId: undoId,
        restored: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
        skipped, // renamed again since — left alone
        results,
      });
    });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
