import { NextResponse } from "next/server";
import { errorResponse, xeroGet } from "@/lib/xero";
import { ORG_CODES, orgCredentials } from "@/lib/orgs";
import { sydneyHour, sydneyToday } from "@/lib/invoices";
import { cached, wantsFresh } from "@/lib/read-cache";
import { dueRows, isLive, refCodes, starFixes, taxNotExclusive, type Ym } from "@/lib/rep-check";
import { repeatingRaw } from "@/lib/repeating-raw";
import { reviewIssue } from "@/lib/rep-check-review";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
const TAX_FROM = "2026-10-19";

// GET /api/rep-check — Repeating check page (owner, 14 Oct 2026; all signed-in staff). Read only: the repeating
// invoices of each organisation (one call each, saved copy fresh for 10 minutes), checked by lib/rep-check.ts:
// star-line fixes on S1–S5 templates invoicing this month, and every line saying when periodic work is due.
export async function GET(request: Request) {
  try {
    const force = wantsFresh(request);
    const today = sydneyToday();
    const inv: Ym = { y: +today.slice(0, 4), m: +today.slice(5, 7) };
    const errors: string[] = [];
    const shortCodes: Record<string, string> = {};
    const per = await Promise.all(
      ORG_CODES.filter((o) => orgCredentials(o)).map(async (org) => {
        try {
          const [list, sc] = await Promise.all([
            repeatingRaw(org, { force }).then((r) => r.list),
            cached(`${org}:shortcode`, async () => {
              const d = await xeroGet<{ Organisations?: { ShortCode?: string }[] }>(org, "/Organisation");
              const c = d.Organisations?.[0]?.ShortCode ?? "";
              return c && !c.startsWith("!") ? `!${c}` : c;
            }, { fresh: 24 * 3600_000 }),
          ]);
          if (sc) shortCodes[org] = sc;
          // every reference code in use, for the team buttons' "which codes" line (owner, 15 Oct 2026)
          return { fixes: starFixes(org, list, inv, { check: reviewIssue }), dues: dueRows(org, list, inv), codes: list.filter(isLive).flatMap((t) => refCodes(t.Reference ?? "")), tax: taxNotExclusive(org, list) };
        } catch (err) {
          errors.push(`${org}: ${err instanceof Error ? err.message : String(err)}`);
          return { fixes: [], dues: [], codes: [] as string[], tax: [] };
        }
      }),
    );
    return NextResponse.json({
      month: inv,
      today,
      shortCodes,
      errors,
      fixes: per.flatMap((p) => p.fixes),
      dues: per.flatMap((p) => p.dues),
      // Review's Tax Exclusive box starts Monday 19 Oct 2026, 10:00 Sydney (owner, 15 Oct 2026)
      tax: today > TAX_FROM || (today === TAX_FROM && sydneyHour() >= 10) ? per.flatMap((p) => p.tax) : [],
      codes: [...new Set(per.flatMap((p) => p.codes))].sort(),
    });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
