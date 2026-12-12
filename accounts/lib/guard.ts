import "server-only";
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { currentUser, type User } from "./identity";

/** For Accounts-only routes (payroll, Xero writes). Returns the user, or a 403 response to send back. */
export async function requireAccounts(): Promise<{ user: User } | { response: NextResponse }> {
  const user = currentUser(await headers());
  if (!user) return { response: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (!user.isAccounts) {
    return { response: NextResponse.json({ error: "Accounts staff only" }, { status: 403 }) };
  }
  return { user };
}

/**
 * Bulk actions (owner, 29 Sep 2026: open to all staff, like the other tabs). Needs a personal sign-in so every write
 * is logged under a name — the shared staff password can't write.
 */
export async function requireStaff(): Promise<{ user: User } | { response: NextResponse }> {
  const user = currentUser(await headers());
  if (!user) return { response: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (user.email.startsWith("staff (shared")) return { response: NextResponse.json({ error: "Sign in with your own Microsoft account" }, { status: 403 }) };
  return { user };
}

/** For Timeless Clean one-off draft invoices: the owner's list in lib/identity.ts (not the Accounts list). */
export async function requireOneOff(): Promise<{ user: User } | { response: NextResponse }> {
  const user = currentUser(await headers());
  if (!user) return { response: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (!user.canOneOff) return { response: NextResponse.json({ error: "Not allowed" }, { status: 403 }) };
  return { user };
}

/** For Monthly sales (tab data + Excel download): the owner's list in lib/identity.ts. */
export async function requireSales(): Promise<{ user: User } | { response: NextResponse }> {
  const user = currentUser(await headers());
  if (!user) return { response: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (!user.canSeeSales) {
    return { response: NextResponse.json({ error: "Monthly sales is restricted" }, { status: 403 }) };
  }
  return { user };
}
