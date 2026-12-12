import { NextResponse, type NextRequest } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireStaff } from "@/lib/guard";
import { errorResponse, xeroGet, xeroGetAll } from "@/lib/xero";
import { noticeConflicts, type XInvoice, type XRepeating } from "@/lib/invoice-notice-core";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/[org]/notice-conflicts?date=2026-11-30   (owner, 30 Nov 2026) — read only, plain text.
// Unsent invoices dated `date` and repeating invoices that have a PRICE INCREASE NOTICE line AND an RQ / LR / month code
// line (0526-1226, R0726 ...): the NOTICE should not be there. A list to take them off by hand.
export async function GET(request: NextRequest, ctx: RouteContext<"/api/[org]/notice-conflicts">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });
  const date = request.nextUrl.searchParams.get("date") || "2026-11-30";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
  const [y, m, d] = date.split("-").map(Number);
  try {
    const { items } = await xeroGetAll<XInvoice>(org, "/Invoices", "Invoices", { where: `Type=="ACCREC"&&Date==DateTime(${y},${m},${d})`, Statuses: "AUTHORISED,DRAFT" });
    const reps = (await xeroGet<{ RepeatingInvoices?: XRepeating[] }>(org, "/RepeatingInvoices")).RepeatingInvoices ?? [];
    const rows = noticeConflicts(items, reps);
    const inv = rows.filter((r) => r.where === "invoice"), rep = rows.filter((r) => r.where === "repeating");
    const line = (r: (typeof rows)[number], i: number) => `${i + 1}. ${r.where === "invoice" ? r.number + " - " : ""}${r.contact}${r.where === "repeating" ? " [" + r.number + "]" : ""} - NOTICE ${r.notice} - has "${r.pass}"`;
    const text =
      `${org} - NOTICE where an RQ / LR / month code line says pass (take the NOTICE off)\n` +
      `(read ${items.length} invoices dated ${date}, unsent only, and ${reps.length} repeating invoices)\n\n` +
      `INVOICES (${inv.length}):\n` + inv.map(line).join("\n") + `\n\nREPEATING INVOICES (${rep.length}):\n` + rep.map(line).join("\n") + "\n";
    return new NextResponse(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
