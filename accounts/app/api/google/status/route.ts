import { NextResponse, type NextRequest } from "next/server";
import { googleStatus, labels, labelsFor } from "@/lib/google-contacts";

export const dynamic = "force-dynamic";

// GET /api/google/status[?org=TCCS] — is Google Contacts connected, as whom, and which labels a company would use.
export async function GET(request: NextRequest) {
  const st = await googleStatus();
  const org = request.nextUrl.searchParams.get("org");
  if (!st.connected || !org) return NextResponse.json(st);
  try {
    const l = labelsFor(await labels(), org).map((g) => `${g.formattedName ?? g.name} (${g.memberCount ?? 0})`);
    return NextResponse.json({ ...st, labels: l });
  } catch (err) {
    return NextResponse.json({ ...st, error: err instanceof Error ? err.message : String(err) });
  }
}
