// Site counts from repeating invoices (owner's rules, 27 Sep 2026) — pure, unit tested. Repeating invoices are the
// most accurate count of sites; every sales template Xero still lists (not deleted) is counted.
//   SOR   contact "*" → commercial, others → strata; except
//         "*- FOC (Commercial)"  → one commercial site per cleaning line on it (lines "C1".."C5 |", add-ons like sanitary bins not counted)
//         "- FOC (Residential)"  → not counted here (the same FOC sites are counted once, from Timeless Clean's FOC)
//   TF    contact "_" → retail, "*" → commercial, others → strata
//   TPM / TCCS   contact ".." (also "- ..") → residential, "...." → one commercial AND one residential, others → commercial

export type TemplateCounts = { templates: number } & Partial<Record<"commercial" | "residential" | "strata" | "retail", number>>;

interface Template {
  Type?: string;
  Status?: string;
  Contact?: { Name?: string };
  LineItems?: { Description?: string }[];
}

/** Cleaning sites listed on a FOC (Commercial) template: lines coded C1–C5, add-on services (sanitary bins…) excluded. */
export function focCommercialSites(t: Template): number {
  return (t.LineItems ?? []).filter((l) => {
    const d = (l.Description ?? "").trim();
    return /^c[1-5]\b/i.test(d) && !/sanitary|\bbins?\b|hygiene/i.test(d);
  }).length;
}

/** Number of leading dots, ignoring leading spaces and a "- " marker. */
export function leadingDots(name: string): number {
  const m = /^[\s-]*(\.+)/.exec(name);
  return m ? m[1].length : 0;
}

export function templateCounts(org: string, rows: Template[]): TemplateCounts {
  const live = rows.filter((r) => (r.Type ?? "ACCREC") === "ACCREC" && r.Status !== "DELETED");
  const name = (r: Template) => (r.Contact?.Name ?? "").trim();
  const out: TemplateCounts = { templates: live.length };
  const add = (k: keyof Omit<TemplateCounts, "templates">) => (out[k] = (out[k] ?? 0) + 1);

  if (org === "SOR") {
    out.commercial = 0;
    out.strata = 0;
    for (const r of live) {
      if (/foc\s*\(commercial\)/i.test(name(r))) out.commercial! += focCommercialSites(r);
      else if (/foc\s*\(residential\)/i.test(name(r))) continue;
      else add(name(r).startsWith("*") ? "commercial" : "strata");
    }
  } else if (org === "TF") {
    out.retail = 0;
    out.commercial = 0;
    out.strata = 0;
    for (const r of live) add(name(r).startsWith("_") ? "retail" : name(r).startsWith("*") ? "commercial" : "strata");
  } else {
    out.commercial = 0;
    out.residential = 0;
    for (const r of live) {
      const dots = leadingDots(name(r));
      if (dots >= 4) {
        add("commercial");
        add("residential");
      } else if (dots >= 2) {
        add("residential");
      } else {
        add("commercial");
      }
    }
  }
  return out;
}

/**
 * Strata "regular" count from a month's invoices (owner, 28 Sep 2026 — used for Jun–Aug 2026, before the repeating
 * list was recorded): live sales invoices (awaiting payment or paid) that are not commercial ("*"), not TF retail
 * ("_") and not work (reference containing "ww", which covers "www"). SOR's "- FOC (Residential)" is left out, as in
 * templateCounts (those sites are the FOC line).
 */
export function strataInvoiceCount(
  org: "SOR" | "TF",
  invoices: { Status?: string; Contact?: { Name?: string }; Reference?: string }[],
): number {
  return invoices.filter((d) => {
    if (d.Status !== "AUTHORISED" && d.Status !== "PAID") return false;
    const name = (d.Contact?.Name ?? "").trim();
    if (name.startsWith("*") || (org === "TF" && name.startsWith("_"))) return false;
    if (org === "SOR" && /foc\s*\(residential\)/i.test(name)) return false;
    return !/ww/i.test(d.Reference ?? "");
  }).length;
}

interface GeneratedInvoice {
  RepeatingInvoiceID?: string;
  Contact?: { Name?: string };
  LineItems?: { Description?: string }[];
}

/**
 * Past months (repeating invoices only show "now"): one entry per repeating template that generated an invoice that
 * month, shaped like a template so templateCounts() applies the same rules. Invoices not from a template are ignored.
 */
export function templatesFromInvoices(invoices: GeneratedInvoice[]): Template[] {
  const seen = new Map<string, Template>();
  for (const d of invoices) {
    if (!d.RepeatingInvoiceID || seen.has(d.RepeatingInvoiceID)) continue;
    seen.set(d.RepeatingInvoiceID, { Type: "ACCREC", Status: "AUTHORISED", Contact: d.Contact, LineItems: d.LineItems });
  }
  return [...seen.values()];
}
