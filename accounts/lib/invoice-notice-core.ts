// Price increase NOTICE on the 30 Nov 2026 invoices (owner, 30 Nov 2026). Pure — unit tested, nothing here talks to Xero.
//
// The repeating invoices that are "Approve" or "Save as Draft" (not Approve for Sending) got a /4, /3 or /43 NOTICE line
// from the XERO bar. The invoice each one already made (Awaiting Payment / Draft, not sent, nothing paid) needs the same
// line on top. Xero opens invoices in its new editor now, so the bar cannot type it in; this goes through the API.
// Approve for Sending ones are left alone (already emailed — owner).

export interface XLine {
  LineItemID?: string;
  Description?: string;
  Quantity?: number;
  UnitAmount?: number;
  ItemCode?: string;
  AccountCode?: string;
  TaxType?: string;
  DiscountRate?: number;
  Tracking?: unknown[];
}
export interface XInvoice {
  InvoiceID: string;
  InvoiceNumber?: string;
  Type?: string;
  Status?: string;
  Contact?: { Name?: string; ContactID?: string };
  RepeatingInvoiceID?: string;
  Reference?: string;
  DateString?: string;
  SentToContact?: boolean;
  SubTotal?: number;
  AmountPaid?: number;
  AmountCredited?: number;
  LineItems?: XLine[];
}
export interface XRepeating {
  RepeatingInvoiceID: string;
  Status?: string;
  Type?: string;
  ApprovedForSending?: boolean;
  Contact?: { Name?: string; ContactID?: string };
  Reference?: string;
  LineItems?: XLine[];
}
export interface Notice { itemCode: string; description: string }
export interface NoticeRow { id: string; before: string; after: string; status: "ok" | "already" | "sent" | "paid"; note: string; notice: Notice }

export const NOTICE_RE = /^\s*(washroom\s+)?price\s+(increase|adjustment)\s+notice/i;
export const NOTICE_CODES = ["/4", "/3", "/43"];

/** The /4 /3 /43 NOTICE line the XERO bar put on a repeating invoice (null when it has none). */
export function noticeOf(rep: XRepeating): Notice | null {
  const l = (rep.LineItems ?? []).find((x) => NOTICE_CODES.includes((x.ItemCode ?? "").trim()) && NOTICE_RE.test(x.Description ?? ""));
  return l ? { itemCode: (l.ItemCode ?? "").trim(), description: l.Description ?? "" } : null;
}

const hasNotice = (inv: XInvoice) => (inv.LineItems ?? []).some((l) => NOTICE_RE.test(l.Description ?? ""));

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
/** The reference a template gives an invoice dated `date` ("S3 [Month Year]" → "S3 November 2026"). */
export function refFor(tpl: string, date: string): string {
  const [y, m] = date.split("-").map(Number);
  return (tpl ?? "").replace(/\[Month Year\]/gi, `${MONTHS[m - 1]} ${y}`).replace(/\[Month\]/gi, MONTHS[m - 1]).replace(/\[Year\]/gi, String(y));
}

/** The repeating invoice an invoice came from: by RepeatingInvoiceID, else the same contact (and the reference when the
 *  contact has more than one). */
export function templateOf(inv: XInvoice, reps: XRepeating[], date: string): XRepeating | undefined {
  if (inv.RepeatingInvoiceID) {
    const r = reps.find((x) => x.RepeatingInvoiceID === inv.RepeatingInvoiceID);
    if (r) return r;
  }
  const cid = inv.Contact?.ContactID;
  if (!cid) return undefined;
  const same = reps.filter((r) => r.Contact?.ContactID === cid && r.Status !== "DELETED");
  if (same.length === 1) return same[0];
  const byRef = same.filter((r) => norm(refFor(r.Reference ?? "", date)) === norm(inv.Reference ?? ""));
  return byRef.length === 1 ? byRef[0] : undefined;
}

/** One row per invoice made by an Approve / Draft repeating invoice that carries a /4 /3 /43 NOTICE. */
export function planNotices(reps: XRepeating[], invoices: XInvoice[], date = "2026-11-30"): NoticeRow[] {
  const rows: NoticeRow[] = [];
  for (const inv of invoices) {
    if ((inv.Type ?? "ACCREC") !== "ACCREC") continue;
    if (inv.Status !== "AUTHORISED" && inv.Status !== "DRAFT") continue;
    const rep = templateOf(inv, reps, date);
    if (!rep || rep.ApprovedForSending) continue;
    const n = noticeOf(rep);
    if (!n) continue;
    const before = `${inv.Contact?.Name ?? ""} · ${inv.InvoiceNumber ?? "(draft)"}`;
    const after = `+ ${n.itemCode} NOTICE on top`;
    let status: NoticeRow["status"] = "ok";
    let note = "";
    if (hasNotice(inv)) { status = "already"; note = "already has a NOTICE"; }
    else if (inv.SentToContact) { status = "sent"; note = "already sent to the client"; }
    else if ((inv.AmountPaid ?? 0) > 0 || (inv.AmountCredited ?? 0) > 0) { status = "paid"; note = "has a payment or credit"; }
    rows.push({ id: inv.InvoiceID, before, after, status, note, notice: n });
  }
  return rows.sort((a, b) => a.before.localeCompare(b.before));
}

const keep = (l: XLine): XLine => {
  const o: XLine = { LineItemID: l.LineItemID, Description: l.Description ?? "" };
  if (l.Quantity != null) o.Quantity = l.Quantity;
  if (l.UnitAmount != null) o.UnitAmount = l.UnitAmount;
  if (l.ItemCode) o.ItemCode = l.ItemCode;
  if (l.AccountCode) o.AccountCode = l.AccountCode;
  if (l.TaxType) o.TaxType = l.TaxType;
  if (l.DiscountRate) o.DiscountRate = l.DiscountRate;
  if (l.Tracking && l.Tracking.length) o.Tracking = l.Tracking;
  return o;
};

/** The invoice with the NOTICE as its first line; every existing line is sent back unchanged (with its LineItemID). */
export function addPayload(inv: XInvoice, n: Notice) {
  return { InvoiceID: inv.InvoiceID, LineItems: [{ ItemCode: n.itemCode, Description: n.description }, ...(inv.LineItems ?? []).map(keep)] };
}

/** Undo: the invoice without the NOTICE line that was added (the first line with the same item and text). */
export function removePayload(inv: XInvoice, n: Notice) {
  const lines = inv.LineItems ?? [];
  const i = lines.findIndex((l) => (l.ItemCode ?? "").trim() === n.itemCode && (l.Description ?? "").trim() === n.description.trim());
  if (i < 0) return null;
  return { InvoiceID: inv.InvoiceID, LineItems: lines.filter((_, j) => j !== i).map(keep) };
}

// ---- 30 Nov 2026 evening (owner): list of unsent invoices still without a NOTICE, from "SP 11297" on (pages 1-4 of the
// Repeating list are left alone). Read only; the list is handed to a person / Aside to do by hand.
const NO_INCREASE = ["sp 12303 (", "sp 12357 (", "sp 30182 (", "sp 30260 (", "sp 3502 (", "sp 53701 (", "sp 6376 (", "the owners, sp 12178", "sp 58952 (", "sp 63278 (", "sp 67048 (", "sp 92790 ("];
const CODE43 = ["sp 50845 (", "sp 62842 ("];
/** RQ / LR / month code lines (0526-1226, also with letters in front like R0726) = this site is passed (owner rule). */
const PASS_RE = [/(^|\n)\s*RQ\b/i, /(^|\n)\s*LR\b/i];
// month code only on a line of its own with no item and no amount (owner, 30 Nov 2026 night): 0626-1226, R0726 ...;
// a code inside a priced service line, and 0526, do not count
const MONTH_RE = /^\s*\*?\s*[A-Za-z]{0,3}\s*(0[6-9]|1[0-2])26\s*$/;
const monthLine = (l: XLine) => !(l.ItemCode ?? "").trim() && !((l.UnitAmount ?? 0) > 0) && MONTH_RE.test(l.Description ?? "");
export const passMatch = (l: XLine): string => {
  if (monthLine(l)) return (l.Description ?? "").trim();
  for (const re of PASS_RE) { const m = (l.Description ?? "").match(re); if (m) return m[0].trim(); }
  return "";
};
export const hasPassLine = (inv: XInvoice) => (inv.LineItems ?? []).some((l) => !!passMatch(l));
export interface MissingRow { number: string; contact: string; code: string; subTotal: number; status: string }
export function missingNotices(invoices: XInvoice[], from = "sp 11297"): MissingRow[] {
  const out: MissingRow[] = [];
  for (const inv of invoices) {
    if ((inv.Type ?? "ACCREC") !== "ACCREC" || (inv.Status !== "AUTHORISED" && inv.Status !== "DRAFT")) continue;
    if (inv.SentToContact) continue;
    if (hasNotice(inv)) continue;
    if (hasPassLine(inv)) continue;
    const name = (inv.Contact?.Name ?? "").trim();
    const low = name.toLowerCase().replace(/\s+/g, " ");
    if (low < from) continue;
    if (NO_INCREASE.some((p) => low.startsWith(p))) continue;
    const lines = inv.LineItems ?? [];
    const sub = inv.SubTotal ?? lines.reduce((t, l) => t + (l.Quantity ?? 0) * (l.UnitAmount ?? 0) * (1 - (l.DiscountRate ?? 0) / 100), 0);
    const bars = lines.some((l) => (l.Description ?? "").includes("||"));
    const code = CODE43.some((p) => low.startsWith(p)) ? "/43" : bars || sub >= 2000 ? "/3" : "/4";
    out.push({ number: inv.InvoiceNumber ?? "(draft)", contact: name, code, subTotal: Math.round(sub * 100) / 100, status: inv.Status === "DRAFT" ? "Draft" : "Awaiting" });
  }
  return out.sort((a, b) => a.contact.toLowerCase().localeCompare(b.contact.toLowerCase()));
}

// ---- 30 Nov 2026 night (owner): NOTICE lines put on by mistake where an RQ / LR / month code line says "pass".
// Read only: invoices (unsent, on a date) and repeating invoices that have BOTH a NOTICE line and a pass line.
export interface ConflictRow { where: "invoice" | "repeating"; number: string; contact: string; notice: string; pass: string }
const passOf = (lines: XLine[]) => {
  for (const l of lines) { const m = passMatch(l); if (m) return m; }
  return "";
};
const noticeCode = (lines: XLine[]) => lines.filter((l) => NOTICE_RE.test(l.Description ?? "")).map((l) => (l.ItemCode ?? "").trim() || "(no item)").join(" + ");
export function noticeConflicts(invoices: XInvoice[], reps: XRepeating[]): ConflictRow[] {
  const out: ConflictRow[] = [];
  for (const inv of invoices) {
    if ((inv.Type ?? "ACCREC") !== "ACCREC" || (inv.Status !== "AUTHORISED" && inv.Status !== "DRAFT") || inv.SentToContact) continue;
    const lines = inv.LineItems ?? [];
    const pass = passOf(lines);
    if (pass && hasNotice(inv)) out.push({ where: "invoice", number: inv.InvoiceNumber ?? "(draft)", contact: inv.Contact?.Name ?? "", notice: noticeCode(lines), pass });
  }
  for (const r of reps) {
    if (r.Status === "DELETED" || (r.Type ?? "ACCREC") !== "ACCREC") continue;
    const lines = r.LineItems ?? [];
    const pass = passOf(lines);
    if (pass && lines.some((l) => NOTICE_RE.test(l.Description ?? ""))) out.push({ where: "repeating", number: r.Reference ?? "", contact: r.Contact?.Name ?? "", notice: noticeCode(lines), pass });
  }
  return out.sort((a, b) => a.where.localeCompare(b.where) || a.contact.toLowerCase().localeCompare(b.contact.toLowerCase()));
}
