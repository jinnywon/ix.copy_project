// New sites from pasted text → one contact + one repeating invoice each (pure, unit tested).
// Owner's format (28 Sep 2026), blocks separated by a blank line:
//
//   *- APRIL GROUP (606/50 Holt St Surry Hills)     ← contact name (exactly as it should appear in Xero)
//   5 days a week                                    ← schedule / notes (any number of lines)
//   150/650                                          ← per week / per month → the monthly amount is charged
//   Sanitary bin x1 - 19.00                          ← optional extra line: "<text> - <amount>"
//
// "Monthly 40.00" (or just "40.00") is also accepted as the monthly amount.
// Line items: main line = item Cleaning (account 200); extras mentioning sanitary / bin / hygiene = Washroom (215),
// other extras = Cleaning. Every line gets the same discount (owner: 100% for these complimentary sites).

export interface SiteLine {
  description: string;
  unitAmount: number; // monthly, excl. GST
  itemCode: string;
  accountCode: string;
}

export interface SiteDraft {
  name: string;
  lines: SiteLine[];
  problems: string[]; // anything that stops this block from being created
}

export interface NewSiteOptions {
  email: string;
  startDate: string; // YYYY-MM-DD, first invoice date
  dueDays: number; // due N days after the invoice date
  discountRate: number; // 0–100, on every line
  reference: string; // e.g. "[Month Year]"
  approveForSending: boolean; // false = approve only; ignored (approve only) when the invoice comes to $0
  draft: boolean; // Save as draft (the owner approves it in Xero); overrides the approve options
}

export const ITEMS = {
  cleaning: { itemCode: "Cleaning", accountCode: "200" },
  washroom: { itemCode: "Washroom", accountCode: "215" },
} as const;

const NUM = String.raw`\$?\s*(\d[\d,]*(?:\.\d+)?)`;
const WEEK_MONTH = new RegExp(String.raw`^${NUM}\s*/\s*${NUM}$`);
const MONTHLY = new RegExp(String.raw`^(?:monthly|per month|month)\s*:?\s*${NUM}$`, "i");
const PLAIN = new RegExp(String.raw`^${NUM}$`);
const EXTRA = new RegExp(String.raw`^(.*\S)\s*[-–:]\s*${NUM}$`);

const num = (s: string) => Number(s.replace(/,/g, ""));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** "*- APRIL GROUP (606/50 Holt St Surry Hills)" → ["APRIL GROUP", "606/50 Holt St Surry Hills"]. */
export function siteHeading(name: string): string[] {
  const bare = name.replace(/^[\s*_.-]+/, "").trim();
  const m = /^(.*?)\s*\((.+)\)\s*$/.exec(bare);
  return m ? [m[1].trim(), m[2].trim()].filter(Boolean) : [bare];
}

export function parseSites(text: string): SiteDraft[] {
  const blocks = text
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length);

  return blocks.map(([name, ...rest]) => {
    const problems: string[] = [];
    const notes: string[] = [];
    let price: { text: string; monthly: number } | null = null;
    const extras: SiteLine[] = [];

    for (const line of rest) {
      const wm = WEEK_MONTH.exec(line);
      const mo = MONTHLY.exec(line) ?? PLAIN.exec(line);
      const ex = EXTRA.exec(line);
      if (wm || mo) {
        if (price) problems.push(`Two amounts ("${price.text}" and "${line}") — keep one per site`);
        else price = { text: line, monthly: num(wm ? wm[2] : mo![1]) };
      } else if (ex && price) {
        const item = /sanit|hygien|\bbins?\b/i.test(ex[1]) ? ITEMS.washroom : ITEMS.cleaning;
        extras.push({ description: ex[1], unitAmount: num(ex[2]), ...item });
      } else {
        notes.push(line);
      }
    }

    if (!name) problems.push("No contact name");
    if (name && name.length > 255) problems.push("Contact name is longer than Xero allows (255)");
    if (!price) problems.push('No amount found — add a line like "150/650" (week/month) or "Monthly 40.00"');
    else if (!(price.monthly > 0)) problems.push(`Amount "${price.text}" is not above 0`);

    const main: SiteLine[] = price
      ? [{
          description: [...siteHeading(name), ...notes, "", price.text].join("\n"),
          unitAmount: round2(price.monthly),
          ...ITEMS.cleaning,
        }]
      : [];
    return { name: name ?? "", lines: [...main, ...extras], problems };
  });
}

/**
 * How a discounted line is sent. Xero's RepeatingInvoices API mis-totals discounted lines (28 Sep 2026, 100% disc):
 *   UnitAmount + DiscountRate                → "line total 650.00 does not match the expected line total 0.00"
 *   + LineAmount 0 (the documented formula)  → "line total -650.00 does not match … 0.00"
 * so the create step tries these in order and keeps the first Xero accepts (a rejected call creates nothing):
 *   "gross"  — LineAmount = Quantity × UnitAmount (before discount) + DiscountRate
 *   "amount" — DiscountAmount instead of DiscountRate
 *   "plain"  — DiscountRate only, no account / tax code (how the FOC template's lines are stored; the item supplies them)
 */
export const DISCOUNT_STYLES = ["gross", "amount", "plain"] as const;
export type DiscountStyle = (typeof DISCOUNT_STYLES)[number];

/** The Xero RepeatingInvoice for one site (contact already created). */
export function repeatingPayload(contactId: string, site: SiteDraft, o: NewSiteOptions, style: DiscountStyle = "gross") {
  // A $0 invoice is "Approve" only — never "Approve for sending" (owner, 28 Sep 2026).
  const total = site.lines.reduce((s, l) => s + round2(l.unitAmount * (1 - o.discountRate / 100)), 0);
  const forSending = !o.draft && o.approveForSending && round2(total) !== 0;
  const disc = o.discountRate > 0;
  return {
    Type: "ACCREC",
    Contact: { ContactID: contactId },
    Schedule: { Period: 1, Unit: "MONTHLY", DueDate: o.dueDays, DueDateType: "DAYSAFTERBILLDATE", StartDate: o.startDate },
    LineAmountTypes: "Exclusive",
    Reference: o.reference,
    Status: o.draft ? "DRAFT" : "AUTHORISED",
    ApprovedForSending: forSending,
    SendCopy: false,
    MarkAsSent: forSending,
    IncludePDF: true,
    LineItems: site.lines.map((l) => ({
      Description: l.description,
      Quantity: 1,
      UnitAmount: l.unitAmount,
      ItemCode: l.itemCode,
      ...(style === "plain" && disc ? {} : { AccountCode: l.accountCode, TaxType: "OUTPUT" }),
      ...(!disc
        ? {}
        : style === "gross"
          ? { LineAmount: l.unitAmount, DiscountRate: o.discountRate }
          : style === "amount"
            ? { DiscountAmount: round2(l.unitAmount * (o.discountRate / 100)) }
            : { DiscountRate: o.discountRate }),
    })),
  };
}

/** Xero's "line total … does not match" / "Total … greater than or equal to zero" — try the next discount style. */
export const isDiscountTotalError = (msg: string) => /line total|Total for this document/i.test(msg);

/** Check the options sent from the browser. */
export function validateOptions(raw: unknown): { options: NewSiteOptions } | { error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const email = String(o.email ?? "").trim();
  const startDate = String(o.startDate ?? "");
  const dueDays = Number(o.dueDays);
  const discountRate = Number(o.discountRate);
  const reference = String(o.reference ?? "").slice(0, 255);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Email address is not valid" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || Number.isNaN(Date.parse(startDate))) return { error: "First invoice date is not valid" };
  if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 90) return { error: "Due days must be 0–90" };
  if (!(discountRate >= 0 && discountRate <= 100)) return { error: "Discount must be 0–100%" };
  return { options: { email, startDate, dueDays, discountRate, reference, approveForSending: o.approveForSending === true, draft: o.draft === true } };
}
