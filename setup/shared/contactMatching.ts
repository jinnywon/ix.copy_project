/**
 * Contact matching helpers shared by the server search route and the client
 * Sales Invoice submission flow. Pure functions — no network, no Xero SDK —
 * so they are unit-testable with mocks and never touch a real Xero account.
 */

export interface ContactCandidate {
  contactId: string;
  name: string;
  email?: string;
  addresses?: string[];
}

export interface PagedContactResult<T> {
  items: T[];
  incomplete: boolean;
  warning?: string;
}

export async function collectPagedContacts<T>(
  fetchPage: (page: number, pageSize: number) => Promise<T[]>,
  pageSize = 100,
  safetyPages = 1000,
): Promise<PagedContactResult<T>> {
  const items: T[] = [];
  for (let page = 1; page <= safetyPages; page++) {
    try {
      const batch = await fetchPage(page, pageSize);
      items.push(...batch);
      if (batch.length < pageSize) return { items, incomplete: false };
    } catch (error) {
      if (items.length === 0) throw error;
      return {
        items,
        incomplete: true,
        warning: `Xero contact scan stopped after ${items.length} contacts; results may be incomplete.`,
      };
    }
  }
  return {
    items,
    incomplete: true,
    warning: `Xero contact scan reached the safety limit after ${items.length} contacts; showing searchable partial results.`,
  };
}

/** Escape a user-supplied string for embedding in a Xero `where` expression. */
export function escapeXeroQuery(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Lowercase + collapse all whitespace runs so formatting differences don't break equality. */
export function normalizeName(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Break a generated contact name like
 *   "SP 54042 (58 Broughton St Mortdale) Neighbourly Strata"
 * into normalized search terms: the full name, the SP number ("SP 54042"),
 * the address inside parentheses, and the trailing company/manager name.
 * Order matters — earlier terms are more specific.
 */
export function buildSearchTerms(fullName: string): string[] {
  const name = fullName.trim().replace(/\s+/g, " ");
  const terms: string[] = [];
  const push = (t: string | undefined | null) => {
    const v = (t || "").trim().replace(/\s+/g, " ");
    if (v.length >= 2 && !terms.some((x) => normalizeName(x) === normalizeName(v))) terms.push(v);
  };
  push(name);
  const sp = name.match(/\bSP\s*0*(\d{3,6})\b/i);
  if (sp) push(`SP ${sp[1]}`);
  const paren = name.match(/\(([^)]{2,})\)/);
  if (paren) push(paren[1]);
  // Broad street term: "<number> <street name>" WITHOUT the street type or
  // suburb, so "58 Broughton St Mortdale" also retrieves contacts stored as
  // "58 Broughton Street Penshurst" (St/Street and suburb differences).
  const streetSource = paren ? paren[1] : name.replace(/\bSP\s*\d+\b/i, " ");
  const streetPrefix = streetSource.match(/(\d[\w/-]*)\s+([A-Za-z][A-Za-z'-]+)/);
  if (streetPrefix) push(`${streetPrefix[1]} ${streetPrefix[2]}`);
  const after = name.match(/\)\s*(?:c\/-\s*)?(.{2,})$/i);
  if (after) push(after[1]);
  return terms.slice(0, 5);
}

/** Exact full-name match (case/whitespace-insensitive). */
export function findExactMatch(
  candidates: ContactCandidate[],
  fullName: string,
): ContactCandidate | null {
  const target = normalizeName(fullName);
  return candidates.find((c) => normalizeName(c.name) === target) || null;
}

/** Extract a normalized SP number ("54042") from a contact name, or null. */
export function extractSpNumber(name: string): string | null {
  const m = (name || "").match(/\bSP\s*0*(\d{3,6})\b/i);
  return m ? m[1] : null;
}

/** Common Australian street-type abbreviations mapped to their canonical form. */
const STREET_TYPES: Record<string, string> = {
  st: "street", street: "street",
  rd: "road", road: "road",
  ave: "avenue", av: "avenue", avenue: "avenue",
  dr: "drive", drive: "drive",
  hwy: "highway", highway: "highway",
  pde: "parade", parade: "parade",
  cres: "crescent", cr: "crescent", crescent: "crescent",
  ln: "lane", lane: "lane",
  pl: "place", place: "place",
  ct: "court", court: "court",
  blvd: "boulevard", boulevard: "boulevard",
  tce: "terrace", terrace: "terrace",
  cl: "close", close: "close",
  esp: "esplanade", esplanade: "esplanade",
  gr: "grove", grove: "grove",
  way: "way",
};

const STREET_TYPE_PATTERN = Object.keys(STREET_TYPES)
  .sort((a, b) => b.length - a.length)
  .join("|");

/**
 * Build the only value that Xero-Setup may use for a manual contact search:
 * the physical street number and street name, without unit/suite, street
 * type, suburb/postcode, or c/- manager.
 */
export function buildAddressSearchTerm(address: string): string | null {
  if (!address?.trim()) return null;
  let source = address
    .replace(/\s+c\/-.*$/i, "")
    .replace(/^\s*(?:suite|unit|shop|level|lot)\s+[A-Za-z0-9-]+\s*[,/]?\s*/i, "")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const street = source.match(
    new RegExp(`\\b(\\d+[A-Za-z]?(?:-\\d+[A-Za-z]?)?)\\s+([A-Za-z][A-Za-z'-]*(?:\\s+[A-Za-z][A-Za-z'-]*)*?)\\s+(?:${STREET_TYPE_PATTERN})\\b`, "i"),
  );
  if (!street) return null;
  return `${street[1]} ${street[2]}`.replace(/\s+/g, " ").trim();
}

/**
 * Extract a normalized street key ("58 broughton street") from a contact
 * name or address string. The suburb/state/postcode after the street type is
 * dropped, punctuation/parentheses/case are ignored and street-type
 * abbreviations (St/Street, Rd/Road, ...) are canonicalized.
 * Returns null when no "number + street" shape is present.
 */
export function extractStreetKey(text: string): string | null {
  if (!text) return null;
  const paren = text.match(/\(([^)]{2,})\)/);
  // Prefer the parenthesized address, but fall back to the whole string when
  // the parens hold something else (e.g. "SP 54042 - 58 Broughton St (Old Name)").
  if (paren) {
    const fromParen = streetKeyOf(paren[1]);
    if (fromParen) return fromParen;
  }
  return streetKeyOf(text.replace(/\([^)]*\)/g, " "));
}

export function candidateStreetMatches(
  sourceAddress: string,
  candidate: ContactCandidate,
): boolean {
  const target = extractStreetKey(sourceAddress);
  if (!target) return false;
  if (extractStreetKey(candidate.name) === target) return true;
  return (candidate.addresses || []).some((address) => extractStreetKey(address) === target);
}

function streetKeyOf(raw: string): string | null {
  const withoutUnit = raw
    .replace(/\s+c\/-.*$/i, "")
    .replace(/^\s*(?:suite|unit|shop|level|lot)\s+[A-Za-z0-9-]+\s*[,/]?\s*/i, "");
  const addr = withoutUnit.toLowerCase().replace(/[^a-z0-9/\-\s]/g, " ");
  const tokens = addr.split(/\s+/).filter(Boolean);
  const numIdx = tokens.findIndex((t) => /\d/.test(t) && !/^sp$/i.test(t));
  if (numIdx === -1) return null;
  // skip an SP-number pair ("sp 54042") — the street number must follow it
  let start = numIdx;
  if (numIdx > 0 && tokens[numIdx - 1] === "sp") {
    const next = tokens.slice(numIdx + 1).findIndex((t) => /\d/.test(t));
    if (next === -1) return null;
    start = numIdx + 1 + next;
  }
  for (let j = start + 1; j < tokens.length; j++) {
    const canon = STREET_TYPES[tokens[j]];
    if (canon) {
      const parts = tokens.slice(start, j);
      if (parts.length < 2) return null; // need number + name before the type
      return [...parts, canon].join(" ");
    }
  }
  return null;
}

export type DuplicateReason = "sp" | "street";

export interface DuplicateMatch extends ContactCandidate {
  reasons: DuplicateReason[];
}

/**
 * Flag existing contacts as duplicate candidates when the SP number or the
 * street address matches the new contact's, even if the full names differ.
 * This is a WARNING only — never auto-merge or auto-select (the same street
 * can exist in a different suburb).
 */
export function findDuplicateCandidates(
  fullName: string,
  candidates: ContactCandidate[],
  sourceAddress?: string,
  sourceSpNumber?: string,
): DuplicateMatch[] {
  const sp = sourceSpNumber
    ? sourceSpNumber.replace(/^0+/, "")
    : extractSpNumber(fullName);
  const streetSource = sourceAddress || fullName;
  const out: DuplicateMatch[] = [];
  for (const c of candidates) {
    const reasons: DuplicateReason[] = [];
    if (sp && extractSpNumber(c.name) === sp) reasons.push("sp");
    if (candidateStreetMatches(streetSource, c)) reasons.push("street");
    if (reasons.length > 0) out.push({ ...c, reasons });
  }
  return out;
}

export type ContactResolution =
  | { action: "reuse"; contactId: string; name: string }
  | { action: "select"; candidates: ContactCandidate[]; matches: DuplicateMatch[] }
  | { action: "create" };

/**
 * Decide what to do before creating a Sales Invoice:
 *  - a user-picked candidate, or an exact full-name match → reuse (never create)
 *  - several partial candidates and no exact match → ask the user to pick
 *  - no candidates at all → create a new contact
 */
export function resolveContactAction(args: {
  fullName: string;
  candidates: ContactCandidate[];
  selectedContactId?: string | null;
  /** True only when the user explicitly chose "create a new contact anyway". */
  forceCreateNew?: boolean;
}): ContactResolution {
  const { fullName, candidates, selectedContactId, forceCreateNew } = args;
  if (selectedContactId) {
    const picked = candidates.find((c) => c.contactId === selectedContactId);
    return { action: "reuse", contactId: selectedContactId, name: picked?.name || fullName };
  }
  const exact = findExactMatch(candidates, fullName);
  if (exact) return { action: "reuse", contactId: exact.contactId, name: exact.name };
  if (forceCreateNew) return { action: "create" };
  if (candidates.length > 0) {
    return { action: "select", candidates, matches: findDuplicateCandidates(fullName, candidates) };
  }
  return { action: "create" };
}

/**
 * Creation of a brand-new contact is allowed ONLY when the lookup genuinely
 * completed and found nothing. If any search term failed (lookup incomplete),
 * creating would risk a duplicate of an existing contact — fail closed.
 */
export function canCreateNewContact(args: {
  action: ContactResolution["action"];
  lookupIncomplete: boolean;
}): boolean {
  return args.action === "create" && !args.lookupIncomplete;
}

export interface SalesLineItem {
  id?: string;
  quantity?: number;
  unitAmount?: number;
}

/**
 * Validate Sales Invoice line items BEFORE any Xero call:
 * strips synthetic date-code/separator rows, requires at least one real item
 * and a total above zero with finite amounts. When not ok, the caller must
 * show the reason on screen and must NOT call the Xero API.
 */
export function validateSalesLineItems<T extends SalesLineItem>(lineItems: T[]): {
  ok: boolean;
  items: T[];
  total: number;
  reason?: "no-items" | "zero-total" | "invalid-amount";
} {
  const items = (lineItems || []).filter(
    (it) => it.id !== "date-code" && it.id !== "separator",
  );
  if (items.length === 0) return { ok: false, items, total: 0, reason: "no-items" };
  let total = 0;
  for (const it of items) {
    const qty = typeof it.quantity === "number" ? it.quantity : 1;
    const amt = it.unitAmount;
    if (typeof amt !== "number" || !Number.isFinite(amt) || !Number.isFinite(qty)) {
      return { ok: false, items, total: 0, reason: "invalid-amount" };
    }
    total += qty * amt;
  }
  if (total <= 0) return { ok: false, items, total, reason: "zero-total" };
  return { ok: true, items, total };
}
