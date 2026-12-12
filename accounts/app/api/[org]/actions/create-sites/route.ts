import { NextResponse } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireStaff } from "@/lib/guard";
import { errorResponse } from "@/lib/xero";
import { withOrgLock } from "@/lib/contacts-bulk";
import { validateOptions } from "@/lib/new-sites";
import { createSites, planSites } from "@/lib/sites-bulk";
import { appendAudit, newBatchId } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_SITES = 50;
const MAX_TEXT = 50_000;

// POST /api/[org]/actions/create-sites   (all signed-in staff — owner, 29 Sep 2026)
// { step: "preview", text, options }            -> parsed sites + checks (no changes)
// { step: "execute", text, options, names: [] } -> re-check, create the chosen "ok" sites (contact + repeating invoice), log
export async function POST(request: Request, ctx: RouteContext<"/api/[org]/actions/create-sites">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;

  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as { step?: string; text?: unknown; options?: unknown; names?: unknown };
  const text = typeof body.text === "string" ? body.text : "";
  if (!text.trim()) return NextResponse.json({ error: "Paste the sites first" }, { status: 400 });
  if (text.length > MAX_TEXT) return NextResponse.json({ error: "Text is too long" }, { status: 400 });
  const opts = validateOptions(body.options);
  if ("error" in opts) return NextResponse.json(opts, { status: 400 });
  const { options } = opts;

  try {
    if (body.step === "preview") {
      return NextResponse.json({ org, options, sites: await planSites(org, text) });
    }
    if (body.step !== "execute") return NextResponse.json({ error: "step must be preview or execute" }, { status: 400 });

    const names = new Set(Array.isArray(body.names) ? body.names.filter((x): x is string => typeof x === "string") : []);
    if (names.size === 0) return NextResponse.json({ error: "Nothing selected" }, { status: 400 });
    if (names.size > MAX_SITES) return NextResponse.json({ error: `Max ${MAX_SITES} sites per run` }, { status: 400 });

    return await withOrgLock(org, async () => {
      // Fresh check: a contact may have been added in Xero since the preview.
      const plan = await planSites(org, text);
      const sites = plan.filter((s) => s.status === "ok" && names.has(s.name));
      const skipped = names.size - sites.length;
      const batchId = newBatchId();
      const results = await createSites(org, sites, options, batchId);
      await appendAudit({
        batchId,
        at: new Date().toISOString(),
        user: guard.user.email,
        org,
        action: "create-sites",
        detail:
          `new contacts + repeating invoices: ${sites.map((s) => s.name).join(", ")} · first ${options.startDate}, ` +
          `due +${options.dueDays} days, discount ${options.discountRate}%, ref "${options.reference}", ` +
          `${options.draft ? "draft" : options.approveForSending ? "approved for sending" : "approved"}, email ${options.email}`,
        results,
      });
      return NextResponse.json({
        org,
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
