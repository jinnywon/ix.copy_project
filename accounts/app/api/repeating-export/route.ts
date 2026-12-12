import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/xero";
import { isReadOnlyOrg, orgCredentials } from "@/lib/orgs";
import { REVIEW_ORGS, repeatingForReview } from "@/lib/repeating-raw";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/repeating-export — the repeating invoices of all five organisations (SOR, TCCS, TPM, TF and TC, owner
// 17 Nov 2026) for Invoice Review (/compare), which
// runs in the same container and calls 127.0.0.1:3100 with the signed-in user's Azure header (owner, 19 Oct 2026:
// "no download — use the Xero connection, and all four entities always"). Read only, same saved copy as Repeating
// check. A copy older than 2 hours is read again before answering (kept fresh Mon–Fri 08:00–14:00 by
// lib/repeating-raw.ts warmRepeating, so in working hours there is no wait). ?fresh=1 reads Xero now. An organisation that fails is listed in `errors`.
export async function GET(request: Request) {
  try {
    const force = new URL(request.url).searchParams.get("fresh") === "1";
    const orgs: Record<string, unknown[]> = {};
    const at: Record<string, string> = {};
    const errors: string[] = [];
    await Promise.all(REVIEW_ORGS.map(async (org) => {
      if (!isReadOnlyOrg(org) && !orgCredentials(org)) { errors.push(`${org}: not connected`); return; }
      try {
        const r = await repeatingForReview(org, force);
        orgs[org] = r.list;
        at[org] = new Date(r.at).toISOString();
      } catch (err) {
        errors.push(`${org}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }));
    return NextResponse.json({ orgs, at, errors });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
