import { NextResponse } from "next/server";
import { ORG_CODES, ORG_NAMES, READ_ONLY_ORGS, orgCredentials } from "@/lib/orgs";
import { listTenants } from "@/lib/oauth";

export const dynamic = "force-dynamic";

// GET /api/orgs — the four orgs (configured = credentials set) plus read-only orgs (configured = connected by OAuth).
export async function GET() {
  const tenants = await listTenants().catch(() => []);
  return NextResponse.json({
    orgs: [
      ...ORG_CODES.map((code) => ({ code, name: ORG_NAMES[code], configured: orgCredentials(code) !== null, readOnly: false })),
      ...Object.entries(READ_ONLY_ORGS).map(([code, o]) => ({
        code,
        name: o.name,
        configured: tenants.some((t) => o.match.test(t.name)),
        readOnly: true,
      })),
    ],
  });
}
