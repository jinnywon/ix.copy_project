import { NextResponse, type NextRequest } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireStaff } from "@/lib/guard";
import { errorResponse, xeroGetAll } from "@/lib/xero";
import { missingNotices, type XInvoice } from "@/lib/invoice-notice-core";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/[org]/notice-missing?date=2026-11-30&from=SP%2011297   (owner, 30 Nov 2026) — read only, plain text.
// Unsent invoices (Awaiting Payment / Draft) dated `date` with no PRICE INCREASE NOTICE line, contact name from `from` on,
// each with the code to put on (/4, /3, /43). The no-increase sites are left out.
export async function GET(request: NextRequest, ctx: RouteContext<"/api/[org]/notice-missing">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });
  const date = request.nextUrl.searchParams.get("date") || "2026-11-30";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
  const from = (request.nextUrl.searchParams.get("from") || "SP 11297").toLowerCase();
  const [y, m, d] = date.split("-").map(Number);
  try {
    const { items } = await xeroGetAll<XInvoice>(org, "/Invoices", "Invoices", {
      where: `Type=="ACCREC"&&Date==DateTime(${y},${m},${d})`,
      Statuses: "AUTHORISED,DRAFT",
    });
    const rows = missingNotices(items, from);
    const text =
      `${org} - unsent invoices dated ${date} with no PRICE INCREASE NOTICE, from "${from}" on: ${rows.length}\n` +
      `(read ${items.length} invoices; sent ones, ones with a NOTICE and the no-increase sites are left out)\n\n` +
      rows.map((r, i) => `${i + 1}. ${r.code} - ${r.number} - ${r.contact} - $${r.subTotal.toFixed(2)}${r.status === "Draft" ? " (Draft)" : ""}`).join("\n") + "\n";
    return new NextResponse(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
