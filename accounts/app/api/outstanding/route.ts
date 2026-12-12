import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/xero";
import { getOutstanding } from "@/lib/outstanding-data";
import { sites, terminatedSites } from "@/lib/outstanding";
import { autoTick } from "@/lib/outstanding-repeating";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET /api/outstanding[?refresh=1] — Outstanding payments page (owner, 1 Oct 2026; ported from the Payment-review
// dashboard). Every awaiting-payment sales invoice of SOR / TCCS / TPM / TF with the contacts' emails and each
// organisation's Xero short code (for links). Read-only; all signed-in staff (proxy.ts). Answers from the server's
// latest copy at once (lib/outstanding-data.ts); refresh=1 reads Xero now.
export async function GET(request: NextRequest) {
  try {
    const data = await getOutstanding(request.nextUrl.searchParams.get("refresh") === "1");
    // "+0326" on a newer invoice's reference: tick the March invoice under Repeating + note it (owner, 1 Nov 2026)
    await autoTick(data.rows).catch((e) => console.error("[repeating] auto tick failed:", e));
    const { invoiced: _old, repeating, ...rest } = data; // the contact-ID lists stay on the server
    // A site is Terminated only by its regular invoices (one-off-only sites are Urgent), but it shows every invoice
    // it owes, ww / www included (owner, 12 Oct 2026) — lib/outstanding.ts terminatedSites.
    // Only sites with an overdue invoice are listed; a listed site shows every unpaid invoice, not yet due included,
    // so the whole picture is there (owner, 12 Oct 2026).
    const overdue = new Set(data.rows.filter((r) => (r.days ?? 0) > 0).map((r) => `${r.ent}|${r.cid}`));
    const terminated = terminatedSites(sites(data.rows), new Set(Object.values(repeating ?? {}).flat()))
      .filter((s) => overdue.has(`${s.ent}|${s.cid}`));
    // Regular sites (on the Repeating list), "<org>|<ContactID>" — Urgent leaves them out unless 3+ months behind.
    const regular = Object.entries(repeating ?? {}).flatMap(([org, ids]) => (ids ?? []).map((id) => `${org}|${id}`));
    return NextResponse.json({ ...rest, terminated, regular });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
