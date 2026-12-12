import { NextResponse } from "next/server";
import { parseOrg } from "@/lib/orgs";
import { requireAccounts } from "@/lib/guard";
import { errorResponse, payrollGet } from "@/lib/xero";
import { GUID_RE } from "@/lib/invoices";
import { toPayslip, type XeroPayRun } from "@/lib/payroll";

export const dynamic = "force-dynamic";

// GET /api/[org]/payroll/payruns/[id] — payslip totals per employee for one pay run (Accounts only).
export async function GET(_request: Request, ctx: RouteContext<"/api/[org]/payroll/payruns/[id]">) {
  const guard = await requireAccounts();
  if ("response" in guard) return guard.response;

  const { org: orgParam, id } = await ctx.params;
  const org = parseOrg(orgParam);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });
  if (!GUID_RE.test(id)) return NextResponse.json({ error: "id must be a PayRunID (GUID)" }, { status: 400 });

  try {
    const data = await payrollGet<{ PayRuns?: XeroPayRun[] }>(org, `/PayRuns/${id}`);
    const payslips = (data.PayRuns?.[0]?.Payslips ?? []).map(toPayslip);
    payslips.sort((a, b) => a.employee.localeCompare(b.employee));
    return NextResponse.json({ org, payslips });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
