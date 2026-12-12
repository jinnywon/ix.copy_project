import { NextResponse, type NextRequest } from "next/server";
import { parseReadOrg } from "@/lib/orgs";
import { errorResponse, xeroGet } from "@/lib/xero";

export const dynamic = "force-dynamic";

interface XeroContact {
  ContactID: string;
  Name?: string;
  EmailAddress?: string;
  ContactStatus?: string;
  IsCustomer?: boolean;
  IsSupplier?: boolean;
}

// GET /api/[org]/contacts?q=<name, email or account number>
// Uses Xero's searchTerm (case-insensitive match on name, email, contact number...). First 100 matches.
export async function GET(request: NextRequest, ctx: RouteContext<"/api/[org]/contacts">) {
  const org = parseReadOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org. Use SOR, TCCS, TPM or TF." }, { status: 404 });

  const q = (request.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ error: "Type at least 2 characters" }, { status: 400 });

  try {
    const data = await xeroGet<{ Contacts: XeroContact[] }>(org, "/Contacts", {
      searchTerm: q.slice(0, 100),
      summaryOnly: "true",
      page: "1",
      pageSize: "100",
      order: "Name ASC",
    });
    const contacts = (data.Contacts ?? []).map((c) => ({
      id: c.ContactID,
      name: c.Name ?? "",
      email: c.EmailAddress ?? "",
      status: c.ContactStatus ?? "",
      isCustomer: c.IsCustomer ?? false,
      isSupplier: c.IsSupplier ?? false,
    }));
    return NextResponse.json({ org, count: contacts.length, contacts });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
