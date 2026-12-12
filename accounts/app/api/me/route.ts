import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { authMode, currentUser } from "@/lib/identity";

export const dynamic = "force-dynamic";

// GET /api/me — who is signed in and which screens they may see.
export async function GET() {
  const user = currentUser(await headers());
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ ...user, authMode: authMode() });
}
