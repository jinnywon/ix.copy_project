import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { errorResponse, xeroGet } from "@/lib/xero";
import { cached } from "@/lib/read-cache";
import { repeatingRaw } from "@/lib/repeating-raw";
import { isLive } from "@/lib/rep-check";
import { CUSTOM_OPEN_LIMIT, matchLines, parseBarOrg } from "@/lib/custom-open";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// POST /api/custom-open  { org, lines } — the XERO bar's Custom button (owner, 18 Nov 2026).
// Read only. Matches each pasted contact name to a live repeating invoice in that organisation
// (lib/custom-open.ts) and returns the invoice id. The bar builds the edit URL.

export async function POST(request: NextRequest) {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: { org?: unknown; lines?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const org = parseBarOrg(String(body.org ?? ""));
  if (!org) return NextResponse.json({ error: "Pick an organisation (SOR, TCCS, TPM, TF or TC)." }, { status: 400 });
  const lines = Array.isArray(body.lines) ? body.lines.map((x) => String(x ?? "")).slice(0, CUSTOM_OPEN_LIMIT + 50) : [];
  if (!lines.some((l) => l.trim())) return NextResponse.json({ error: "Paste at least one line." }, { status: 400 });

  try {
    const [raw, shortCode] = await Promise.all([
      repeatingRaw(org),
      cached(`${org}:shortcode`, async () => {
        const d = await xeroGet<{ Organisations?: { ShortCode?: string }[] }>(org, "/Organisation");
        const c = d.Organisations?.[0]?.ShortCode ?? "";
        return c && !c.startsWith("!") ? `!${c}` : c;
      }, { fresh: 24 * 3600_000 }),
    ]);
    const targets = raw.list
      .filter((inv) => isLive(inv) && inv.RepeatingInvoiceID && inv.Contact?.Name)
      .map((inv) => ({ id: inv.RepeatingInvoiceID, name: inv.Contact?.Name ?? "" }));
    const matched = matchLines(lines, targets);
    if (matched.tooMany) {
      return NextResponse.json({ error: `Too many lines (max ${CUSTOM_OPEN_LIMIT} after removing duplicates).` }, { status: 400 });
    }
    return NextResponse.json({ org, shortCode: shortCode || "", ...matched });
  } catch (err) {
    const { body: b, status } = errorResponse(err);
    return NextResponse.json(b, { status });
  }
}
