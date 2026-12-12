// "Payment Draft" (owner, 27 Oct 2026; new wording 29 Oct 2026): the XERO bar button on a Xero contact page makes a
// draft email (an unsent .eml with the invoice PDFs and a statement picture) for an older invoice left unpaid while a
// newer one has been paid — the "SP 80980 (3 GLADSTONE ST NEWTOWN) – Outstanding invoice Aug 2026" email. Pure, tested.

import { addressFromName, firstNameOf, matchContacts, type CLRow, type GContact } from "./client-list.ts";

/** date / due = YYYY-MM-DD, amount and owing in cents. */
export interface DraftInvoice { id: string; num: string; ref: string; date: string; due: string; amount: number; owing: number; paid: boolean }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_IN = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/i;

/** The month an invoice is for: from its reference ("C2 July 2026"), else its invoice date. As [year, month 1–12]. */
export function monthOf(i: Pick<DraftInvoice, "ref" | "date">): [number, number] {
  const m = MONTH_IN.exec(i.ref);
  if (m) return [Number(m[2]), MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[1].toLowerCase())) + 1];
  return [Number(i.date.slice(0, 4)), Number(i.date.slice(5, 7))];
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** "March and April 2026", "December 2025 and January 2026"; short = "Mar and Apr 2026". */
export function monthList(ms: [number, number][], short = false): string {
  const u = [...new Map(ms.map((m) => [`${m[0]}-${m[1]}`, m])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const nm = (m: [number, number]) => (short ? MONTHS[m[1] - 1].slice(0, 3) : MONTHS[m[1] - 1]);
  if (u.length && u.every((m) => m[0] === u[0][0])) return `${list(u.map(nm))} ${u[0][0]}`;
  return list(u.map((m) => `${nm(m)} ${m[0]}`));
}

/** "Hi …": the person's first name when there is one, else "there". */
export function greetingName(first: string | undefined): string {
  const f = (first ?? "").trim();
  return /^[A-Za-z][A-Za-z'’-]{1,20}$/.test(f) && !/^(accounts?|admin|info|team|strata|office|reception)$/i.test(f) ? f : "there";
}

/** The site as the subject names it: "SP 80980 (3 GLADSTONE ST NEWTOWN)" from "*SP 80980 (3 GLADSTONE ST NEWTOWN) c/- Mode Management". */
export const siteName = (contact: string) => contact.replace(/^[\s.*=_-]+/, "").split(/\s+c\s*\/\s*-?\s*/i)[0].trim();

export const auDate = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
export const money = (cents: number) => `$${(cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The unpaid invoices older than the latest paid one (all unpaid ones when nothing newer is paid), oldest first. */
export function pickOutstanding(invoices: DraftInvoice[]): { older: DraftInvoice[]; paid: DraftInvoice | null } {
  const unpaid = invoices.filter((i) => !i.paid && i.owing > 0).sort((a, b) => a.date.localeCompare(b.date) || a.num.localeCompare(b.num));
  if (!unpaid.length) return { older: [], paid: null };
  const paid = invoices.filter((i) => i.paid && i.date > unpaid[0].date).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  return { older: paid ? unpaid.filter((i) => i.date < paid.date) : unpaid, paid };
}

/** The team mailbox copied in, by the Xero reference: C1–C4 → info@, S1–S5 → strataN@ (owner, 29 Oct 2026). */
export function teamMailbox(ref: string): string {
  const r = ref.trim();
  if (/^C[1-4]\b/i.test(r)) return "info@timelesscommercial.com.au";
  const s = /^S([1-5])\b/i.exec(r);
  return s ? `strata${s[1]}@timelesscommercial.com.au` : "";
}

/** Each company's accounts mailbox: the draft's From. */
export const ACCOUNTS_MAILBOX: Record<string, string> = {
  SOR: "accounts@timelesscommercial.com.au",
  TCCS: "accounts2@timelesscommercial.com.au",
  TPM: "accounts@timelesscleaning.com.au",
  TF: "accounts@teamforce.net.au",
};

/** "SOR_SP80980_statement.png", "SOR_Salvation_Army_NSW_Property_Trust_statement.png". */
export function statementFile(org: string, contact: string): string {
  const sp = /\bSP\s*(\d{3,6})\b/i.exec(contact)?.[1];
  if (sp) return `${org}_SP${sp}_statement.png`;
  const w = siteName(contact).replace(/^the\s+/i, "").replace(/[^A-Za-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).slice(0, 5);
  return `${org}_${w.join("_") || "client"}_statement.png`;
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Subject, HTML body and plain text. `older` = pickOutstanding().older, `paid` = the newer paid invoice (or null). */
// ---- signature (owner, 8 Nov 2026): the accounts person's full Outlook signature, by organisation —
// SOR Aiden; TCCS, TPM and TF Hanna. The logo goes in the email as an inline picture ("cid:siglogo").
export interface Signature { closing: string; lines: string[]; bold?: string; logo: "property-care" | "commercial-clean" }
export const SIGNATURES: Record<string, Signature> = {
  aiden: { closing: "Regards,", lines: ["Aiden Kim | accounts | 0488 619 595"], bold: "Cleaning | Gardening | Property Care", logo: "property-care" },
  hanna: { closing: "Kind regards,", lines: ["Hanna Jalem | Accounts | 0483 919 545"], logo: "commercial-clean" },
};
const ADDRESS = ["439/311 Castlereagh St Sydney NSW 2000", "Po Box 20305 World Square NSW 2002"];
const REVIEW = "https://g.page/r/Cb1YzEvdGGpKEAI/review";
const SITE = "http://www.timelesscommercial.com.au/";

export function signatureFor(org: string): Signature {
  return org === "SOR" ? SIGNATURES.aiden : SIGNATURES.hanna;
}

/** HTML and plain text of a signature; the logo is <img src="cid:siglogo"> sized width x height. */
export function signatureParts(sig: Signature, logo: { width: number; height: number }): { html: string; text: string } {
  const p = (t: string) => `<p style="margin:0">${t}</p>`;
  const html = [
    p(esc(sig.closing)), ...sig.lines.map((l) => p(esc(l))), ...(sig.bold ? [p(`<b>${esc(sig.bold)}</b>`)] : []), ...ADDRESS.map((l) => p(esc(l))),
    `<p style="margin:8px 0"><a href="${SITE}"><img src="cid:siglogo" width="${logo.width}" height="${logo.height}" alt="Timeless" style="border:0"></a></p>`,
    p(`Please leave us a Google Review <a href="${REVIEW}" style="color:rgb(5,99,193)">HERE</a>`),
  ].join("\n");
  const text = [sig.closing, ...sig.lines, ...(sig.bold ? [sig.bold] : []), ...ADDRESS, "", `Please leave us a Google Review: ${REVIEW}`].join("\n");
  return { html, text };
}

export function draftEmail(contact: string, first: string | undefined, older: DraftInvoice[], paid: DraftInvoice | null, sig: { html: string; text: string } = { html: "<p>Kind regards,<br>Timeless Accounts</p>", text: "Kind regards,\nTimeless Accounts" }): { subject: string; html: string; text: string } {
  const one = older.length === 1;
  const months = monthList(older.map(monthOf));
  const lead = `Please note that the ${one ? "invoice" : "invoices"} for ${months} ${one ? "remains" : "remain"} unpaid`;
  const first1 = paid ? `${lead}, while the ${monthList([monthOf(paid)])} invoice has recently been paid.` : `${lead}.`;
  const ask = `Could you please arrange payment for the older outstanding ${one ? "invoice" : "invoices"}, or would you prefer us to include ${one ? "this amount" : "these amounts"} in the next invoice?`;
  const hi = `Hi ${greetingName(first)},`;
  const total = older.reduce((t, i) => t + i.owing, 0);
  const rows = older.map((i) => [i.num, monthList([monthOf(i)]), auDate(i.due), money(i.owing)]);
  const th = "background:#1F3864;color:#fff;font-weight:bold;padding:4px 8px;border:1px solid #1F3864;text-align:left";
  const td = "padding:4px 8px;border:1px solid #BFBFBF";
  const html = [
    `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#000">`,
    `<p>${esc(hi)}</p>`,
    `<p>${esc(first1)}</p>`,
    `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt">`,
    `<tr><th style="${th}">Invoice No</th><th style="${th}">Month</th><th style="${th}">Due Date</th><th style="${th};text-align:right">Amount Due</th></tr>`,
    ...rows.map((r) => `<tr><td style="${td}">${esc(r[0])}</td><td style="${td}">${esc(r[1])}</td><td style="${td}">${esc(r[2])}</td><td style="${td};text-align:right">${esc(r[3])}</td></tr>`),
    `<tr><td style="${td};text-align:right" colspan="3"><b>Total</b></td><td style="${td};text-align:right"><b>${esc(money(total))}</b></td></tr>`,
    `</table>`,
    `<p>${esc(ask)}</p>`,
    sig.html,
    `</div>`,
  ].join("\n");
  const text = [hi, "", first1, "", "Invoice No | Month | Due Date | Amount Due", ...rows.map((r) => r.join(" | ")), `Total: ${money(total)}`, "", ask, "", sig.text, ""].join("\n");
  return { subject: `${siteName(contact)} – Outstanding invoice ${monthList(older.map(monthOf), true)}`, html, text };
}

// ---- who the email goes to (owner, 28 Oct 2026) ----
// TCCS and TPM: the Xero contact's emails. SOR "*" (commercial) and TF "*" / "_" (commercial / retail): Xero too.
// Every other SOR / TF contact (strata and the like): the manager's email from Google Contacts; Xero when none matches.
// Any contact whose Xero email is only ours (or empty): Google.

/** Our own addresses are never a client's (Salvation Army's Xero email was info@timelesscommercial.com.au). */
export const OWN_DOMAIN = /@(?:[a-z0-9-]+\.)*(?:timelesscommercial|timelesscleaning|timelessclean|teamforce|sorservices)\.(?:com\.au|net\.au|com)$/i;

export const recipientsFromXero = (org: string, name: string) =>
  !(org === "SOR" || org === "TF") || (org === "SOR" ? /^\s*\*/ : /^\s*[*_]/).test(name);

const planNo = (s: string) => /\b(?:s\s*\/?\s*p|strata\s+plan|sp\s*no\.?)\s*(\d{3,6})\b/i.exec(s)?.[1] ?? "";

/** The Google contact(s) for a Xero contact: same strata plan number first, else the client-list name / address match. */
export function googleFor(name: string, contacts: GContact[]): GContact[] {
  const ok = contacts.filter((c) => c.email && !OWN_DOMAIN.test(c.email));
  const sp = planNo(name);
  if (sp) {
    const hits = ok.filter((c) => planNo(`${c.name} ${c.org}`) === sp);
    if (hits.length) return hits.slice(0, 3);
  }
  const row: CLRow = { name, contactIds: [], addresses: [addressFromName(name)].filter(Boolean), scope: "", notes: [], email: "", first: "", matched: false, kept: false, doubts: [] };
  matchContacts([row], ok);
  return row.matched ? ok.filter((c) => c.email === row.email).slice(0, 1) : [];
}

const clean = (xs: (string | undefined)[]) =>
  [...new Set(xs.map((e) => (e ?? "").trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && !OWN_DOMAIN.test(e)))];

/** To + greeting name. `xero` = the contact's email and its "Include in emails" people. */
export function recipients(org: string, name: string, xero: (string | undefined)[], xeroFirst: string, contacts: GContact[]): { to: string[]; first: string; from: "Xero" | "Google"; xero: string[] } {
  const x = clean(xero);
  if (!recipientsFromXero(org, name) || !x.length) { // Google also when Xero has no client email (only ours, or none)
    const g = googleFor(name, contacts);
    const to = clean(g.map((c) => c.email));
    if (to.length) return { to, first: firstNameOf(g[0].label || g[0].name, g[0].email), from: "Google", xero: x };
  }
  // Xero: the greeting from the Google contact with the same email, else Xero's first name
  const same = contacts.find((c) => x.includes(c.email.toLowerCase()));
  return { to: x, first: same ? firstNameOf(same.label || same.name, same.email) || same.name.split(/\s+/)[0] : xeroFirst, from: "Xero", xero: x };
}
