import { NextResponse, type NextRequest } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { XeroError, errorResponse, xeroGet } from "@/lib/xero";
import { DATE_RE } from "@/lib/invoices";
import { flattenPnl, monthCompare, type XeroReport } from "@/lib/reports";
import { cached, wantsFresh } from "@/lib/read-cache";

export const dynamic = "force-dynamic";

// GET /api/[org]/pnl?from=YYYY-MM-DD&to=YYYY-MM-DD — Profit & Loss for one period (accrual, as Xero shows it).
// &compare=month — whole months from..to side by side (2–12 months, one Xero call); columns oldest first.
export async function GET(request: NextRequest, ctx: RouteContext<"/api/[org]/pnl">) {
  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org. Use SOR, TCCS, TPM or TF." }, { status: 404 });

  const from = request.nextUrl.searchParams.get("from") ?? "";
  const to = request.nextUrl.searchParams.get("to") ?? "";
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to)
    return NextResponse.json({ error: "from/to must be YYYY-MM-DD and from ≤ to" }, { status: 400 });

  const cmp = request.nextUrl.searchParams.get("compare") === "month" ? monthCompare(from, to) : null;
  if (request.nextUrl.searchParams.get("compare") === "month" && !cmp)
    return NextResponse.json({ error: "Month compare needs whole months (1st to month end), 2 to 12 months" }, { status: 400 });

  try {
    if (cmp) {
      const body = await cached(`${org}:pnl:${from}:${to}:months`, async () => {
        const data = await xeroGet<{ Reports: XeroReport[] }>(org, "/Reports/ProfitAndLoss", {
          fromDate: cmp.fromDate, toDate: cmp.toDate, periods: String(cmp.periods), timeframe: "MONTH",
        });
        const report = data.Reports?.[0] ?? {};
        const lines = flattenPnl(report).map((l) => {
          const amounts = [...l.amounts].reverse(); // Xero: newest first
          return { ...l, amounts, amount: amounts.length ? amounts.reduce<number | null>((s, a) => (a === null ? s : (s ?? 0) + a), null) : null };
        });
        return { org, from, to, titles: report.ReportTitles ?? [], columns: cmp.labels, lines };
      }, { fresh: 30 * 60_000, force: wantsFresh(request) });
      return NextResponse.json(body);
    }
    const body = await cached(`${org}:pnl:${from}:${to}`, async () => {
      const data = await xeroGet<{ Reports: XeroReport[] }>(org, "/Reports/ProfitAndLoss", { fromDate: from, toDate: to });
      const report = data.Reports?.[0] ?? {};
      return { org, from, to, titles: report.ReportTitles ?? [], lines: flattenPnl(report) };
    }, { fresh: 30 * 60_000, force: wantsFresh(request) });
    return NextResponse.json(body);
  } catch (err) {
    if (err instanceof XeroError && (err.status === 401 || err.status === 403)) {
      return NextResponse.json(
        { error: `${org}: this Custom Connection has no report access. Add the reports read scope in the Xero developer portal.` },
        { status: 403 },
      );
    }
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
