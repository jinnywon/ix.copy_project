import { NextResponse } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireAccounts } from "@/lib/guard";
import { errorResponse, payrollGet } from "@/lib/xero";
import { toPayRun, type XeroPayRun } from "@/lib/payroll";

export const dynamic = "force-dynamic";

// GET /api/[org]/payroll/payruns — pay runs, newest payment first (Accounts only).
export async function GET(_request: Request, ctx: RouteContext<"/api/[org]/payroll/payruns">) {
  const guard = await requireAccounts();
  if ("response" in guard) return guard.response;

  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });

  try {
    const cals = await payrollGet<{ PayrollCalendars?: { PayrollCalendarID: string; Name?: string }[] }>(org, "/PayrollCalendars");
    const calendars = new Map((cals.PayrollCalendars ?? []).map((c) => [c.PayrollCalendarID, c.Name ?? ""]));

    // Payroll AU pages pay runs 100 at a time.
    const runs: XeroPayRun[] = [];
    for (let page = 1; page <= 10; page++) {
      const data = await payrollGet<{ PayRuns?: XeroPayRun[] }>(org, "/PayRuns", { page: String(page) });
      const batch = data.PayRuns ?? [];
      runs.push(...batch);
      if (batch.length < 100) break;
    }
    const payRuns = runs.map((r) => toPayRun(r, calendars));
    payRuns.sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
    return NextResponse.json({ org, payRuns });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
