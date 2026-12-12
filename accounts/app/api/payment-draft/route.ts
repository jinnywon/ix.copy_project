import { NextResponse, type NextRequest } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { errorResponse, xeroGet } from "@/lib/xero";
import { ORG_CODES, ORG_NAMES, READ_ONLY_ORGS, type ReadOrg } from "@/lib/orgs";
import { sydneyToday } from "@/lib/invoices";
import { contactsFor, googleStatus } from "@/lib/google-contacts";
import type { GContact } from "@/lib/client-list";
import { repeatingInvs } from "@/lib/outstanding-repeating";
import { addedInto } from "@/lib/outstanding";
import { LOGO_COMMERCIAL_CLEAN, LOGO_PROPERTY_CARE } from "@/lib/signature-logos";
import { ACCOUNTS_MAILBOX, signatureFor, signatureParts, auDate, draftEmail, money, pickOutstanding, recipients, statementFile, teamMailbox, type DraftInvoice } from "@/lib/payment-draft";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/payment-draft?org=<organisation name>&contact=<ContactID> — the XERO bar's "Payment Draft" button (owner,
// 27 Oct 2026; new email 29 Oct 2026). Read only: the contact and its sales invoices (unpaid and paid) from Xero, the
// manager from Google Contacts. Returns To / CC / From, the subject, the HTML body and the statement rows; the bar adds
// the invoice PDFs and a statement picture and saves it all as an unsent .eml (opens in Outlook as a draft). Never sends.

interface XContact { Name?: string; FirstName?: string; EmailAddress?: string; ContactPersons?: { FirstName?: string; EmailAddress?: string; IncludeInEmails?: boolean }[] }
interface XInvoice { InvoiceID: string; InvoiceNumber?: string; Reference?: string; Type?: string; Status?: string; Total?: number; AmountDue?: number; DateString?: string; Date?: string; DueDateString?: string; DueDate?: string }

function orgOf(name: string): ReadOrg | null {
  const n = name.trim().toLowerCase();
  for (const c of ORG_CODES) if (ORG_NAMES[c].toLowerCase() === n || n.startsWith(ORG_NAMES[c].toLowerCase().slice(0, 18))) return c;
  for (const [c, o] of Object.entries(READ_ONLY_ORGS)) if (o.match.test(name)) return c as ReadOrg;
  return null;
}

const googleCache = new Map<string, { at: number; contacts: GContact[] }>();
async function googleContacts(org: string): Promise<GContact[]> {
  const hit = googleCache.get(org);
  if (hit && Date.now() - hit.at < 3600_000) return hit.contacts;
  const contacts = (await googleStatus()).connected ? (await contactsFor(org)).contacts : [];
  googleCache.set(org, { at: Date.now(), contacts });
  return contacts;
}

const isoOf = (s?: string, d?: string) => {
  if (s) return s.slice(0, 10);
  const ms = /\/Date\((\d+)/.exec(d ?? "")?.[1];
  return ms ? new Date(Number(ms)).toISOString().slice(0, 10) : "";
};

export async function GET(request: NextRequest) {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const q = request.nextUrl.searchParams;
  const org = orgOf(q.get("org") ?? ""), id = q.get("contact") ?? "";
  if (!org) return NextResponse.json({ error: `Unknown organisation: ${q.get("org") ?? ""}` }, { status: 400 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Open a contact in Xero first" }, { status: 400 });
  try {
    const c = (await xeroGet<{ Contacts?: XContact[] }>(org, `/Contacts/${id}`)).Contacts?.[0];
    if (!c) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    // the latest 200 (unpaid and paid): enough to see whether a newer invoice has been paid
    const inv = (await xeroGet<{ Invoices?: XInvoice[] }>(org, "/Invoices", { ContactIDs: id, Statuses: "AUTHORISED,PAID", summaryOnly: "true", order: "Date DESC", page: "1", pageSize: "200" })).Invoices ?? [];
    const all: DraftInvoice[] = inv.filter((i) => i.Type === "ACCREC").map((i) => ({
      id: i.InvoiceID, num: i.InvoiceNumber ?? "", ref: i.Reference ?? "", date: isoOf(i.DateString, i.Date), due: isoOf(i.DueDateString, i.DueDate),
      amount: Math.round((i.Total ?? 0) * 100), owing: Math.round((i.AmountDue ?? 0) * 100), paid: i.Status === "PAID",
    }));
    // an old invoice added to a newer repeating invoice is not chased (owner, 1 Nov 2026): ticked under Repeating on
    // Outstanding payments, or named by a "+0326" reference — left out of the email and the statement (Grok bot too)
    const added: Record<string, string> = await repeatingInvs(org, id);
    for (const { old, into } of addedInto(all.map((i) => ({ ...i, inv: i.num })), (i) => !i.paid && i.owing > 0)) added[old.num] ??= into.num;
    const left = all.filter((i) => !(i.num in added));
    const skipped = Object.entries(added).filter(([n]) => all.some((i) => i.num === n && !i.paid)).map(([num, into]) => ({ num, into }));
    const { older, paid } = pickOutstanding(left);
    if (!older.length) {
      const why = skipped.length ? ` (${skipped.map((x) => `${x.num} added into ${x.into || "a newer invoice"}`).join(", ")})` : "";
      return NextResponse.json({ error: `${c.Name ?? "This contact"} has no unpaid invoices to chase${why}`, skipped }, { status: 404 });
    }

    // To: the strata manager (Google Contacts) or else the Xero billing email; CC: the Xero billing email + the team mailbox
    let contacts: GContact[] = [];
    if (org !== "TC") { try { contacts = await googleContacts(org); } catch { /* Google not reachable: Xero only */ } }
    const xero = [c.EmailAddress, ...(c.ContactPersons ?? []).filter((p) => p.IncludeInEmails).map((p) => p.EmailAddress)];
    const r = recipients(org, c.Name ?? "", xero, c.FirstName ?? "", contacts);
    const team = older.map((i) => teamMailbox(i.ref)).find(Boolean) ?? "";
    const cc = [...new Set([...(r.from === "Google" ? r.xero : []), team].filter((e) => e && !r.to.includes(e)))];
    // the accounts person's signature for this organisation (SOR Aiden, else Hanna), logo as an inline picture
    const sig = signatureFor(org);
    const logo = sig.logo === "property-care" ? LOGO_PROPERTY_CARE : LOGO_COMMERCIAL_CLEAN;
    const { subject, html, text } = draftEmail(c.Name ?? "", r.first, older, paid, signatureParts(sig, logo));
    const inline = [{ cid: "siglogo", name: `logo.${logo.ext}`, type: logo.type, data: logo.data }];
    // the statement picture: every unpaid invoice, as on Xero's outstanding statement
    const unpaid = left.filter((i) => !i.paid && i.owing > 0).sort((a, b) => a.date.localeCompare(b.date));
    const statement = {
      file: statementFile(org, c.Name ?? ""), company: org === "TC" ? READ_ONLY_ORGS.TC.name : ORG_NAMES[org], contact: c.Name ?? "", date: auDate(sydneyToday()),
      rows: unpaid.map((i) => ({ date: auDate(i.date), num: i.num, ref: i.ref, due: auDate(i.due), amount: money(i.amount), owing: money(i.owing) })),
      total: money(unpaid.reduce((t, i) => t + i.owing, 0)),
    };
    return NextResponse.json({
      org, contact: c.Name ?? "", from: ACCOUNTS_MAILBOX[org] ?? "", to: r.to, cc, toFrom: r.from, subject, html, text,
      invoices: older.map((i) => ({ id: i.id, num: i.num })), statement, skipped, inline,
    });
  } catch (err) {
    const { body, status } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
