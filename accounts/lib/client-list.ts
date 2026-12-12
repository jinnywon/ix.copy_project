// Commercial Client List (owner, 14 Oct 2026 — "Extract repeating"): one Excel row per commercial client of a company,
// built from its live repeating invoices (Xero, read only) and the Google Contacts label exported as CSV.
//   A Name     = Xero contact name ("...." names first, then A–Z)
//   B Address  = site address(es) from the invoice lines, else the Xero contact's address; several sites → "; "
//   C Scope    = frequency only ("Daily Mon-Fri", "3 days a week (Mon, Wed, Fri)", "Weekly (Fri)", "Weekly weekend",
//                "Fortnightly", "Monthly"); washroom-only clients → "Washroom service only"; none found → blank
//   E Contact  = first email of the matching Google contact; F = that person's first name (blank for generic inboxes)
//   G / I      = left empty (staff fill them in)
// SOR / TF: commercial only = contact names starting with "*" (not strata SP / DP / BMC).
// Pure — unit tested (tests/client-list.test.ts).

export interface CLLine { Description?: string; ItemCode?: string; AccountCode?: string; UnitAmount?: number; Quantity?: number; LineAmount?: number }
export interface CLTemplate {
  Status?: string; Type?: string;
  Contact?: { ContactID?: string; Name?: string };
  LineItems?: CLLine[];
}
export interface CLRow {
  name: string; contactIds: string[]; addresses: string[]; scope: string; notes: string[];
  email: string; first: string; matched: boolean; kept: boolean; doubts: string[];
}

/** Less often than weekly: Fortnightly, Every N weeks, Monthly, Quarterly, 6 monthly, Yearly, N visits a year (all parts). */
export const isInfrequent = (scope: string) =>
  !!scope && scope.split(/\s*;\s*/).every((s) => /^(fortnightly|every \d+ weeks|monthly|quarterly|6 monthly|yearly|\d+ visits a year)\b/i.test(s));

/**
 * Contact (E) / Name (F) are not needed (owner, 14 Oct 2026): washroom-only clients, and clients cleaned less often than
 * weekly (their Scope is shown in red).
 */
export const needsContact = (r: Pick<CLRow, "scope">) => r.scope !== "Washroom service only" && !isInfrequent(r.scope);

const STREET = "(?:st|street|rd|road|ave|avenue|av|pde|parade|pl|place|dr|drive|hwy|highway|cres|crescent|ln|lane|way|cct|circuit|blvd|bvd|boulevarde?|tce|terrace|cl|close|gr|grove|sq|square|esp|esplanade|ct|court|mall|row|walk|broadway)";
// a street number (or range) + street name + street type anywhere in the line; "L1 ", "Level 7 ", "Suite 312/ " may come first
const ADDR_IN = new RegExp(`\\d+[a-z]?(?:\\s*[-–&]\\s*\\d+[a-z]?)?\\s+[a-z' .]+?\\b${STREET}\\b`, "i");
const TASKY = /clean|service|per\s|\$|visits?\b|towel|\bbins?\b|month|week|daily|fortnight|\d\.\d\d/i;
const NOT_SUBURB = /\d|daily|week|fortnight|month|days?\b|clean|service|office|client|towel|fridge|\bw[12]\b|\b(mon|tue|wed|thu|fri|sat|sun)/i;

const isExtra = (desc: string) => /^\s*\*/.test(desc);
const amountOf = (l: CLLine) => l.LineAmount ?? (l.UnitAmount ?? 0) * (l.Quantity ?? 1);

/** Site addresses written in the invoice lines (extras "*…" skipped); a next line that is just a suburb is joined on. */
export function addressesFromLines(lines: CLLine[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const desc = l.Description ?? "";
    if (isExtra(desc) || /^(rx|ex)/i.test(l.ItemCode ?? "")) continue;
    const parts = desc.split("\n").map((s) => s.trim());
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i].replace(/^d\)\s*/i, "");
      if (!ADDR_IN.test(p) || TASKY.test(p) || p.length > 110) continue;
      let a = p.replace(/^(?:site\s*)?address\s*:\s*/i, "").replace(/\s+/g, " ").replace(/[\s,|-]+$/, "");
      const next = parts[i + 1] ?? "";
      const streetEnds = new RegExp(`\\b${STREET}\\.?$`, "i").test(a);
      if (streetEnds && next && next.split(/\s+/).length <= 3 && !NOT_SUBURB.test(next)) a = `${a} ${next.trim()}`;
      const key = a.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!seen.has(key)) { seen.add(key); out.push(a); }
    }
  }
  return out;
}

const DAY_RE = /\b(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?:day)?(?:\s*\/\s*(weekend|sat|sun))?\b|\b(weekends?)\b/gi;
const DAY_NAME: Record<string, string> = { mon: "Mon", tue: "Tue", tues: "Tue", wed: "Wed", thu: "Thu", thur: "Thu", thurs: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const DAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Weekend"];
/** Days named in one line, in week order: "Tue Thu Fri/weekend" → Tue, Thu, Fri/Weekend; "weekend" → Weekend. */
function days(text: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  DAY_RE.lastIndex = 0;
  while ((m = DAY_RE.exec(text))) {
    const d = m[3] ? "Weekend" : DAY_NAME[m[1].toLowerCase()] + (m[2] ? `/${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : "");
    if (!out.includes(d) && !(d === "Weekend" && out.some((x) => x.endsWith("/Weekend")))) out.push(d);
  }
  return out.sort((a, b) => DAY_ORDER.indexOf(a.split("/")[0]) - DAY_ORDER.indexOf(b.split("/")[0]));
}
const withDays = (base: string, d: string[]) => (d.length ? `${base} (${d.join(", ")})` : base);

/** Frequency stated in one line of text; "" when it states none. Days come from that line (or `extraDays`). */
export function frequencyOf(line: string, extraDays: string[] = []): string {
  const t = line.replace(/\s+/g, " ");
  const d = days([t, ...extraDays].join(" "));
  const nw = /(?:every\s*)?(\d)\s*(?:-\s*)?weekl?y?s?\b|every\s*(\d)\s*weeks/i.exec(t);
  if (nw && +(nw[1] ?? nw[2]) >= 3 && /weekl?y|weeks/i.test(nw[0])) return withDays(`Every ${nw[1] ?? nw[2]} weeks`, d);
  const words: Record<string, number> = { twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6 };
  const n = /(\d|twice|two|three|four|five|six)\s*(?:days?|times?|clean(?:s|ing)?)?\s*(?:a|per)\s*week/i.exec(t) ?? /(\d)\s*days\b/i.exec(t);
  if (n) {
    const k = /^\d$/.test(n[1]) ? +n[1] : words[n[1].toLowerCase()];
    if (k >= 5) return "Daily Mon-Fri";
    if (k >= 2) return withDays(`${k} days a week`, d);
  }
  if (/\bonce\s*a\s*week\b/i.test(t)) return withDays("Weekly", d);
  if (/\bdaily\b|mon\s*-\s*fri\b|monday\s*to\s*friday/i.test(t)) return /7 days|mon\s*-\s*sun|every day/i.test(t) ? "Daily (7 days)" : "Daily Mon-Fri";
  if (/\bweekly\b/i.test(t)) {
    if (d.length && d.every((x) => /^(Sat|Sun|Weekend)$/.test(x)) && d.includes("Weekend")) return "Weekly weekend";
    if (d.length >= 2) return withDays(`${d.length} days a week`, d); // "Weekly Fri & weekend" = twice a week
    return withDays("Weekly", d);
  }
  if (/fortnight/i.test(t)) return withDays("Fortnightly", d);
  if (/\b(?:6|six)[\s-]*monthly\b|half[\s-]*yearly|bi-?annual/i.test(t)) return "6 monthly";
  if (/\bquarterly\b/i.test(t)) return "Quarterly";
  if (/\bmonthly\b/i.test(t)) return "Monthly";
  if (/\b(?:annual(?:ly)?|yearly)\b/i.test(t)) return "Yearly";
  const vpa = /(\d+)\s*visits?\s*(?:per|a)\s*(?:annum|year)/i.exec(t);
  if (vpa) { const v = +vpa[1]; return v >= 50 ? "Weekly" : v >= 24 ? "Fortnightly" : v === 12 ? "Monthly" : v === 4 ? "Quarterly" : `${v} visits a year`; }
  return "";
}

/** The first frequency stated in a description, line by line; days may be on the next short line ("Tue Thu Fri/weekend"). */
const descFrequency = (desc: string) => {
  const lines = desc.split("\n");
  for (let i = 0; i < lines.length; i++) {
    // days written on the following short lines belong to this frequency ("(Tue, Thu," / "Fri/weekend)")
    const nd: string[] = [];
    for (let j = i + 1; j <= i + 3 && j < lines.length; j++) {
      const s = lines[j].trim();
      if (!s || s.length > 80 || /\d{2,}|\/\s*\d/.test(s) || !days(s).length || frequencyOf(s)) break;
      nd.push(s);
    }
    const f = frequencyOf(lines[i], nd);
    if (f) return f;
  }
  // no frequency word: a short line that only names the days ("Mon & Thu", "Tue & Weekend", "Wed Fri Sat Sun")
  for (const line of lines) {
    const s = line.trim();
    if (!s || s.length > 60 || /\d{2,}|\/\s*\d/.test(s)) continue;
    const d = days(s);
    if (!d.length) continue;
    if (d.length >= 5) return "Daily Mon-Fri";
    return d.length === 1 ? `Weekly (${d[0]})` : withDays(`${d.length} days a week`, d);
  }
  return "";
};

const isWashroom = (l: CLLine) => /^washroom$/i.test(l.ItemCode ?? "") || l.AccountCode === "215";
const isCleaning = (l: CLLine) => {
  const desc = l.Description ?? "";
  if (isExtra(desc) || isWashroom(l) || /^consumable/i.test(l.ItemCode ?? "") || l.AccountCode === "211") return false;
  if (/^(r|rx|ex)/i.test(l.ItemCode ?? "")) return false; // extra / recurring-extra / one-off lines
  return amountOf(l) > 0;
};

/**
 * Scope (C): the frequency of the first regular cleaning line that states one; a client with several sites whose
 * cleaning lines (each with its own address) have other frequencies gets them all, "; " between.
 */
export function scopeOf(lines: CLLine[]): string {
  const clean = lines.filter(isCleaning);
  const out: string[] = [];
  for (const l of clean) {
    const desc = l.Description ?? "";
    const f = descFrequency(desc);
    if (!f || out.includes(f)) continue;
    if (!out.length || addressesFromLines([l]).length) out.push(f); // later lines only when they are another site
  }
  if (out.length) return out.join("; ");
  const billed = lines.filter((l) => amountOf(l) > 0 && !isExtra(l.Description ?? ""));
  if (!clean.length && billed.length && billed.every(isWashroom)) return "Washroom service only";
  return "";
}

/** The site address written in a contact name: "(10 Phiney Place Ingleburn) c/- …", "*122A Belmore Rd Randwick c/- …". */
export function addressFromName(name: string): string {
  const cands = [...name.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
  cands.push(name.replace(/^[\s.*=_-]+/, "").split(/\s+c\s*\/\s*-?\s*/i)[0]);
  for (const c of cands) {
    const s = c.trim();
    if (ADDR_IN.test(s) && s.length <= 110) return s.replace(/\s+/g, " ");
  }
  return "";
}

/** Residential ("..name", exactly two dots) — not on the commercial list; "...." names are. */
export const isResidentialName = (name: string) => /^\s*\.\.(?!\.)/.test(name);

/** SOR / TF: commercial = "*" names that are not strata plans. */
export const isCommercialName = (name: string) => /^\s*\*/.test(name) && !/^\s*\*+\s*(?:sp|dp|bmc|cp|sp\s*\d)/i.test(name);

/** "...." names first, then A–Z (case and leading marks ignored). */
export function sortNames(a: string, b: string): number {
  const da = /^\s*\./.test(a), db = /^\s*\./.test(b);
  if (da !== db) return da ? -1 : 1;
  const k = (s: string) => s.replace(/^[\s.*=_-]+/, "").toLowerCase();
  return k(a).localeCompare(k(b));
}

/** One row per client (contact name); several repeating invoices of one client are merged. */
export function clientRows(org: string, templates: CLTemplate[]): CLRow[] {
  const by = new Map<string, CLRow & { lines: CLLine[] }>();
  for (const t of templates) {
    if (t.Status === "DELETED" || (t.Type ?? "ACCREC") !== "ACCREC") continue;
    const name = (t.Contact?.Name ?? "").trim();
    if (!name) continue;
    if ((org === "SOR" || org === "TF") && !isCommercialName(name)) continue;
    if (isResidentialName(name)) continue;
    const r = by.get(name) ?? { name, contactIds: [], addresses: [], scope: "", notes: [], email: "", first: "", matched: false, kept: false, doubts: [], lines: [] };
    if (t.Contact?.ContactID && !r.contactIds.includes(t.Contact.ContactID)) r.contactIds.push(t.Contact.ContactID);
    r.lines.push(...(t.LineItems ?? []));
    by.set(name, r);
  }
  return [...by.values()].map(({ lines, ...r }) => {
    const notes = lines.map((l) => l.Description ?? "").filter((d) => /terminat|cancel/i.test(d)).map((d) => d.split("\n")[0].replace(/^\s*\*+\s*/, "").trim());
    const fromLines = addressesFromLines(lines);
    const fromName = fromLines.length ? "" : addressFromName(r.name);
    return { ...r, addresses: fromLines.length ? fromLines : fromName ? [fromName] : [], scope: scopeOf(lines), notes };
  }).sort((a, b) => sortNames(a.name, b.name));
}

// ---- Google Contacts CSV ----

export interface GContact { name: string; org: string; email: string; label: string }

/** RFC 4180 CSV → rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Google Contacts export: First Name = client, Organization Name = site address, e-mail label = the person. */
export function parseGoogleCsv(text: string): GContact[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const h = rows[0].map((x) => x.trim().toLowerCase());
  const col = (...names: string[]) => h.findIndex((x) => names.includes(x));
  const first = col("first name", "given name"), last = col("last name", "family name"), orgc = col("organization name", "organization 1 - name");
  const emailCols: [number, number][] = [];
  for (let i = 1; i <= 6; i++) {
    const v = col(`e-mail ${i} - value`), l = col(`e-mail ${i} - label`);
    if (v >= 0) emailCols.push([v, l]);
  }
  const out: GContact[] = [];
  for (const r of rows.slice(1)) {
    const name = [r[first] ?? "", last >= 0 ? r[last] ?? "" : ""].join(" ").trim();
    for (const [v, l] of emailCols) {
      const email = (r[v] ?? "").split(":::")[0].trim();
      if (!email) continue;
      out.push({ name, org: orgc >= 0 ? (r[orgc] ?? "").trim() : "", email, label: l >= 0 ? (r[l] ?? "").replace(/^\*\s*/, "").trim() : "" });
      break; // first email only
    }
  }
  return out;
}

const GENERIC_INBOX = /^(accounts?|info|admin|reception|office|enquir(?:y|ies)|hello|contact|sales|support|billing|finance|ap|accountspayable|payables|invoices?|mail|team|operations|ops|facilities|manager|property|strata|service|help|bookings)$/i;
const cap = (w: string) => w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : "";

/** F: first name from the e-mail label ("Nina Khan (Office Manager)"), else from "first.last@"; blank for inboxes. */
export function firstNameOf(label: string, email: string): string {
  const l = label.replace(/\(.*?\)/g, " ").replace(/\b(home|work|other|mobile|main)\b/gi, " ").trim();
  const w = /^\p{L}[\p{L}'-]+/u.exec(l);
  if (w && !GENERIC_INBOX.test(w[0])) return cap(w[0]);
  const local = email.split("@")[0] ?? "";
  if (GENERIC_INBOX.test(local)) return "";
  const m = /^([a-z][a-z'-]+)[._]([a-z][a-z'-]+)$/i.exec(local);
  return m && !GENERIC_INBOX.test(m[1]) ? cap(m[1]) : ""; // never guess from a single-word address
}

export const normName = (s: string) => s.toLowerCase()
  .replace(/^[\s.*=_-]+/, "")
  .replace(/\b(pty|ltd|limited|p\/l|inc|co|the|group|australia|aust|corporation|corp)\b/g, " ")
  .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const tokens = (s: string) => new Set(normName(s).split(" ").filter((w) => w.length >= 2));
const addrKey = (s: string) => s.toLowerCase().replace(/^d\)\s*/, "").replace(/[^a-z0-9]/g, "");

/** Match each row to a Google contact: same normalised name, else a close name; the address breaks ties. */
export function matchContacts(rows: CLRow[], contacts: GContact[]): void {
  for (const r of rows) {
    if (!needsContact(r)) continue;
    const n = normName(r.name), rt = tokens(r.name);
    const addr = r.addresses.map(addrKey);
    const score = (c: GContact) => {
      const cn = normName(c.name);
      let s = 0;
      if (cn && cn === n) s = 100;
      else if (cn && n && (cn.startsWith(n) || n.startsWith(cn)) && Math.min(cn.length, n.length) >= 4) s = 80;
      else {
        const ct = tokens(c.name);
        const inter = [...rt].filter((w) => ct.has(w)).length;
        const j = inter / Math.max(1, new Set([...rt, ...ct]).size);
        if (j >= 0.5) s = Math.round(60 * j);
      }
      if (s && c.org && addr.some((a) => a && (a.includes(addrKey(c.org)) || addrKey(c.org).includes(a)))) s += 10;
      return s;
    };
    let best: GContact | null = null, bs = 0;
    for (const c of contacts) { const s = score(c); if (s > bs) { bs = s; best = c; } }
    if (!best || bs < 30) {
      // the name is written differently in Google: the e-mail domain names the client (legalvision.com.au ↔ LegalVision)
      const nm = n.replace(/\s/g, "");
      const byDomain = contacts.filter((c) => {
        const base = (c.email.split("@")[1] ?? "").toLowerCase().split(".")[0].replace(/[^a-z0-9]/g, "");
        return base.length >= 4 && !FREE_MAIL.test(base + ".") && (nm.startsWith(base) || base.startsWith(nm.slice(0, Math.max(5, Math.min(nm.length, 8)))));
      });
      if (byDomain.length === 1) { best = byDomain[0]; bs = 30; }
    }
    if (best && bs >= 30) {
      r.email = best.email;
      r.first = firstNameOf(best.label, best.email);
      r.matched = true;
    }
  }
}

const FREE_MAIL = /^(gmail|outlook|hotmail|live|yahoo|icloud|bigpond|optusnet|me|msn|aol|proton|protonmail)\./i;

/** Things to look at: contact domain unlike the client, terminated notes, blank scope / address. */
export function doubts(r: CLRow): string[] {
  const out: string[] = [];
  const dom = needsContact(r) ? (r.email.split("@")[1] ?? "").toLowerCase() : "";
  if (dom && !FREE_MAIL.test(dom)) {
    const nm = normName(r.name).replace(/\s/g, "");
    const toks = normName(r.name).split(" ").filter((w) => w.length >= 2);
    const initials = toks.filter((w) => !["of", "and", "for"].includes(w)).map((w) => w[0]).join("");
    // every label of the domain but the endings ("team.headsafe.com" → team, headsafe)
    const parts = dom.split(".").filter((p) => !/^(com|net|org|edu|gov|asn|co|au|nz|uk|io|ai|online|cn|biz|info|nsw|vic|qld|id)$/.test(p));
    const like = parts.some((base) =>
      toks.some((w) => w.length >= 3 && (base.includes(w) || (w.length >= 4 && base.startsWith(w.slice(0, 3)))))
      || (base.length >= 3 && nm.includes(base))
      || (initials.length >= 2 && (base === initials || base.startsWith(initials))));
    if (!like) out.push(`contact domain ${dom} does not look like the client`);
  }
  for (const n of r.notes) out.push(`invoice note: ${n}`);
  if (!r.scope) out.push("no frequency found (Scope blank)");
  if (!r.addresses.length) out.push("no address found");
  return out;
}
