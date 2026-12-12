import { NextResponse } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireStaff } from "@/lib/guard";
import { errorResponse } from "@/lib/xero";
import { validateRule } from "@/lib/rename";
import { applyRenames, planRename, withOrgLock, type RenameScope } from "@/lib/contacts-bulk";
import { appendAudit, newBatchId } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_APPLY = 500;

// POST /api/[org]/actions/rename-contacts   (all signed-in staff — owner, 29 Sep 2026)
// { step: "preview", rule, scope }                  -> plan (no changes)
// { step: "execute", rule, scope, contactIds: [] }  -> recompute plan, apply the chosen "ok" rows, log
export async function POST(request: Request, ctx: RouteContext<"/api/[org]/actions/rename-contacts">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;

  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as {
    step?: string; rule?: unknown; scope?: string; contactIds?: unknown;
  };
  const parsed = validateRule(body.rule);
  if ("error" in parsed) return NextResponse.json(parsed, { status: 400 });
  const scope: RenameScope = body.scope === "all" ? "all" : "repeating";
  const { rule } = parsed;

  try {
    if (body.step === "preview") {
      const plan = await planRename(org, rule, scope);
      return NextResponse.json({ org, scope, rule, plan });
    }

    if (body.step !== "execute") return NextResponse.json({ error: "step must be preview or execute" }, { status: 400 });

    const ids = Array.isArray(body.contactIds) ? new Set(body.contactIds.filter((x): x is string => typeof x === "string")) : new Set<string>();
    if (ids.size === 0) return NextResponse.json({ error: "Nothing selected" }, { status: 400 });
    if (ids.size > MAX_APPLY) return NextResponse.json({ error: `Max ${MAX_APPLY} contacts per run` }, { status: 400 });
    return await withOrgLock(org, async () => {
      // Fresh plan: names may have changed since the preview; only rows still valid are applied.
      const plan = await planRename(org, rule, scope);
      const changes = plan.filter((p) => p.status === "ok" && ids.has(p.contactId));
      const skipped = ids.size - changes.length;

      const batchId = newBatchId();
      const results = await applyRenames(org, changes, batchId);
      await appendAudit({
        batchId,
        at: new Date().toISOString(),
        user: guard.user.email,
        org,
        action: "rename-contacts",
        detail: `${scope === "repeating" ? "repeating contacts" : "all contacts"}: ${rule.match} "${rule.find}" → "${rule.replace}"`,
        results,
      });
      return NextResponse.json({
        org,
        batchId,
        updated: results.filter((r) => r.ok).length,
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
