// Sales breakdown per organisation (pure, unit tested). Definitions agreed with the owner (2026-09-27):
//
//   SOR   all · commercial · work · strata (neither commercial nor work) · gardening (lines on 212, 2002, 2022)
//         to Jun 2026:   commercial = reference starts C1–C5, work = reference contains "ww" (the coding used then)
//         Jul 2026:      commercial = contact starts "*",   work = reference contains "ww" ("www" not used yet)
//         from Aug 2026: commercial = contact starts "*",   work = reference contains "www"
//   TPM   all · home only (lines on accounts 202 + 2021) · commercial (all − home)
//   TCCS  same as TPM
//   TF    all · retail (contact starts "_") · commercial (contact starts "*")
//         · strata (neither retail nor commercial) · gardening (lines on 212, 2002, 2022)
//   Account groups: owner's review, 28 Sep 2026 (was 212 / 202 only).
//
// Contact/reference categories take whole documents; account categories take only the matching lines.
// Every amount follows the monthly-sales rule: invoices add, credit notes / overpayments / prepayments subtract.

export interface SegLine { account: string; gross: number; net: number; description?: string }

/** Gardening = these account codes (owner, 28 Sep 2026). */
export const GARDENING_CODES = ["212", "2002", "2022"];
/** TPM / TCCS home = these account codes (owner, 28 Sep 2026). */
export const HOME_CODES = ["202", "2021"];
export interface SegDoc {
  sign: 1 | -1; // invoice +1, credit note / overpayment / prepayment −1
  number?: string; // invoice / credit note number (for lists)
  date?: string; // YYYY-MM-DD
  invoice?: boolean; // a live sales invoice (not voided) — what the invoice counts count
  contact: string;
  reference: string;
  gross: number;
  net: number;
  lines: SegLine[];
}

type Rule =
  | { key: string; label: string; kind: "doc"; test: (d: SegDoc) => boolean }
  | { key: string; label: string; kind: "account"; codes: string[] }
  | { key: string; label: string; kind: "allExcept"; codes: string[] };

const GARDENING: Rule = { key: "gardening", label: "Gardening (212+2002+2022)", kind: "account", codes: GARDENING_CODES };

const startsWith = (p: string) => (d: SegDoc) => d.contact.trimStart().startsWith(p);
const refHas = (t: string) => (d: SegDoc) => d.reference.toLowerCase().includes(t);

const SOR_COMMERCIAL = startsWith("*");
const SOR_WORK = refHas("www");
const SOR_OLD_COMMERCIAL = (d: SegDoc) => /^c[1-5]/i.test(d.reference.trim());
const SOR_OLD_WORK = refHas("ww");
/** First month of the "*" / "www" coding for SOR. */
export const SOR_NEW_CODING_FROM = "2026-07";
/** First month SOR work is "www" only (July 2026 still used "ww" — owner, 27 Sep 2026). */
export const SOR_WWW_FROM = "2026-08";
const TF_RETAIL = startsWith("_");
const TF_COMMERCIAL = startsWith("*");

// Jul 2026: "*" commercial, but work still coded "ww".
const SOR_JUL_2026_RULES: Rule[] = [
  { key: "commercial", label: "Commercial (*)", kind: "doc", test: SOR_COMMERCIAL },
  { key: "strata", label: "Strata", kind: "doc", test: (d) => !SOR_COMMERCIAL(d) && !SOR_OLD_WORK(d) },
  { key: "work", label: "Work (ref ww)", kind: "doc", test: SOR_OLD_WORK },
  GARDENING,
];

const SOR_OLD_RULES: Rule[] = [
  { key: "commercial", label: "Commercial (C1–C5 ref)", kind: "doc", test: SOR_OLD_COMMERCIAL },
  { key: "strata", label: "Strata", kind: "doc", test: (d) => !SOR_OLD_COMMERCIAL(d) && !SOR_OLD_WORK(d) },
  { key: "work", label: "Work (ref ww)", kind: "doc", test: SOR_OLD_WORK },
  GARDENING,
];

export const SEGMENT_RULES: Record<string, Rule[]> = {
  SOR: [
    { key: "commercial", label: "Commercial (*)", kind: "doc", test: SOR_COMMERCIAL },
    { key: "strata", label: "Strata", kind: "doc", test: (d) => !SOR_COMMERCIAL(d) && !SOR_WORK(d) },
    { key: "work", label: "Work (ref www)", kind: "doc", test: SOR_WORK },
    GARDENING,
  ],
  TPM: [
    { key: "home", label: "Home only (202+2021)", kind: "account", codes: HOME_CODES },
    { key: "commercial", label: "Commercial", kind: "allExcept", codes: HOME_CODES },
  ],
  TCCS: [
    { key: "home", label: "Home only (202+2021)", kind: "account", codes: HOME_CODES },
    { key: "commercial", label: "Commercial", kind: "allExcept", codes: HOME_CODES },
  ],
  TF: [
    { key: "retail", label: "Retail (_)", kind: "doc", test: TF_RETAIL },
    { key: "commercial", label: "Commercial (*)", kind: "doc", test: TF_COMMERCIAL },
    { key: "strata", label: "Strata", kind: "doc", test: (d) => !TF_RETAIL(d) && !TF_COMMERCIAL(d) },
    GARDENING,
  ],
};

export interface Segment {
  key: string;
  label: string;
  gross: number;
  net: number;
  count: number; // documents that contributed (invoices, credit notes, overpayments)
  invoices: number; // live sales invoices only (not credit notes, not voided) — the monthly "count"
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** `month` (YYYY-MM) picks the coding in use then; omit for the current rules. */
export function computeSegments(org: string, docs: SegDoc[], month?: string): Segment[] {
  const rules =
    org === "SOR" && month && month < SOR_NEW_CODING_FROM
      ? SOR_OLD_RULES
      : org === "SOR" && month && month < SOR_WWW_FROM
        ? SOR_JUL_2026_RULES
        : SEGMENT_RULES[org] ?? [];
  return rules.map((r) => {
    let gross = 0, net = 0, count = 0, invoices = 0;
    for (const d of docs) {
      if (r.kind === "doc") {
        if (!r.test(d)) continue;
        gross += d.sign * d.gross;
        net += d.sign * d.net;
        count++;
        if (d.invoice) invoices++;
        continue;
      }
      // Account rules: sum matching lines ("allExcept" = the document total minus the matching lines).
      const hit = d.lines.filter((l) => r.codes.includes(l.account));
      const g = hit.reduce((s, l) => s + l.gross, 0);
      const n = hit.reduce((s, l) => s + l.net, 0);
      if (r.kind === "account") {
        if (!hit.length) continue;
        gross += d.sign * g;
        net += d.sign * n;
        count++;
        if (d.invoice) invoices++;
      } else {
        if (hit.length && Math.abs(d.gross - g) < 0.005) continue; // whole document is on the excluded account
        gross += d.sign * (d.gross - g);
        net += d.sign * (d.net - n);
        count++;
        if (d.invoice) invoices++;
      }
    }
    return { key: r.key, label: r.label, gross: round2(gross), net: round2(net), count, invoices };
  });
}

/** Xero line → gross/net, whatever the document's LineAmountTypes (Exclusive / Inclusive / NoTax). */
export function lineAmounts(lineAmount: number, taxAmount: number, amountTypes?: string): { gross: number; net: number } {
  if (amountTypes === "Inclusive") return { gross: lineAmount, net: lineAmount - taxAmount };
  return { gross: lineAmount + taxAmount, net: lineAmount }; // Exclusive or NoTax (tax 0)
}

/**
 * Total of documents by work code in the reference — invoices add, credits subtract (owner, 28 Sep 2026: separately):
 *   "ww"  = reference contains "ww" but not "www"
 *   "www" = reference contains "www"
 *   "wwNoR" = "ww" without the references starting "wwr" (TF retail work — Andy's; owner, 6 Oct 2026)
 */
export function wwTotal(docs: SegDoc[], code: "ww" | "www" | "wwNoR"): { gross: number; net: number; invoices: number } {
  let gross = 0, net = 0, invoices = 0;
  for (const d of docs) {
    const www = /www/i.test(d.reference);
    if (code === "www" ? !www : www || !/ww/i.test(d.reference)) continue;
    if (code === "wwNoR" && /^\s*wwr/i.test(d.reference)) continue;
    gross += d.sign * d.gross;
    net += d.sign * d.net;
    if (d.invoice) invoices++;
  }
  return { gross: round2(gross), net: round2(net), invoices };
}
