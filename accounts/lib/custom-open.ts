// Custom on the XERO bar (owner, 18 Nov 2026): a pasted list of contact names → the repeating
// invoice edit page for each one, in the organisation the bar is using. Pure — the route reads Xero.

import { orgFromName, parseReadOrg, type ReadOrg } from "./orgs.ts";

export const CUSTOM_OPEN_LIMIT = 200;

export interface OpenTarget {
  id: string;
  name: string;
}

export interface LineHit {
  line: string;
  status: "matched" | "ambiguous" | "notfound";
  targets: OpenTarget[];
}

export interface MatchResult {
  results: LineHit[];
  skippedDuplicates: number;
  tooMany: boolean;
}

/** Lowercase, trim, and collapse whitespace so "SP  7055" matches "sp 7055". */
export function normName(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/** "SP 007055" and "sp 7055" → "7055". Null when the line has no SP number (e.g. "sp (1/8-10 …)"). */
export function spNumber(s: string): string | null {
  const m = s.match(/\bsp\s*0*(\d{1,6})\b/i);
  return m ? m[1] : null;
}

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

/** "15 Holborn Ave" and "15 Holborn Avenue" → "15 holborn avenue". Null when there is no street. */
export function streetKey(text: string): string | null {
  const paren = text.match(/\(([^)]+)\)/);
  if (paren) {
    const fromParen = streetKeyOf(paren[1]);
    if (fromParen) return fromParen;
  }
  return streetKeyOf(text.replace(/\([^)]*\)/g, " "));
}

function streetKeyOf(raw: string): string | null {
  const cleaned = raw
    .replace(/\s+c\/-.*$/i, "")
    .replace(/^\s*(?:suite|unit|shop|level|lot)\s+[A-Za-z0-9/-]+\s*[,/]?\s*/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9/\-\s]/g, " ");
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  let start = 0;
  if (tokens[0] === "sp" && tokens[1] && /^\d+$/.test(tokens[1])) start = 2;
  for (let n = start; n < tokens.length; n++) {
    if (!/\d/.test(tokens[n])) continue;
    for (let j = n + 1; j < tokens.length; j++) {
      const canon = STREET_TYPES[tokens[j]];
      if (!canon) continue;
      const parts = tokens.slice(n, j);
      if (parts.length < 2) return null;
      return [...parts, canon].join(" ");
    }
    return null;
  }
  return null;
}

/**
 * The organisation the bar should search. A code (SOR), the name Xero shows in the organisation
 * menu ("SOR Services Pty Ltd", "TeamForce"), or a shortcode ("!1jrRM").
 */
export function parseBarOrg(label: string): ReadOrg | null {
  const raw = (label ?? "").trim();
  if (!raw) return null;
  const code = parseReadOrg(raw);
  if (code) return code;
  const named = orgFromName(raw);
  if (named) return named;
  const n = raw.toLowerCase();
  if (n.includes("sor service") || n.includes("!1jrrm")) return "SOR";
  if (n.includes("teamforce") || n.includes("!n62d4")) return "TF";
  if (n.includes("property maintenance") || n.includes("!z8fyc")) return "TPM";
  if (n.includes("commercial clean")) return "TCCS";
  if (n.includes("timeless clean")) return "TC";
  return null;
}

function fuzzy(line: string, targets: OpenTarget[]): OpenTarget[] {
  const sp = spNumber(line);
  const st = streetKey(line);
  if (!sp && !st) return [];
  const out: OpenTarget[] = [];
  const seen = new Set<string>();
  for (const t of targets) {
    if (!t.id || seen.has(t.id)) continue;
    if (sp && spNumber(t.name) !== sp) continue;
    if (st && streetKey(t.name) !== st) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

/**
 * One result per unique non-empty line, in paste order.
 * Exact name (case and extra spaces ignored) wins. Otherwise SP number and street, together when
 * the line has both. More than one repeating invoice is ambiguous and is not opened automatically.
 */
export function matchLines(raw: string[], targets: OpenTarget[]): MatchResult {
  const seen = new Set<string>();
  const lines: string[] = [];
  let skippedDuplicates = 0;
  for (const rawLine of raw) {
    const line = String(rawLine ?? "").replace(/\s+/g, " ").trim();
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) {
      skippedDuplicates++;
      continue;
    }
    seen.add(key);
    lines.push(line);
  }
  if (lines.length > CUSTOM_OPEN_LIMIT) return { results: [], skippedDuplicates, tooMany: true };

  const byName = new Map<string, OpenTarget[]>();
  const usable: OpenTarget[] = [];
  for (const t of targets) {
    if (!t.id || !t.name.trim()) continue;
    usable.push(t);
    const k = normName(t.name);
    const arr = byName.get(k) ?? [];
    if (!arr.some((x) => x.id === t.id)) arr.push(t);
    byName.set(k, arr);
  }

  const results: LineHit[] = lines.map((line) => {
    const exact = byName.get(normName(line));
    if (exact && exact.length) {
      return { line, status: exact.length === 1 ? "matched" : "ambiguous", targets: exact };
    }
    const hits = fuzzy(line, usable);
    if (hits.length === 1) return { line, status: "matched", targets: hits };
    if (hits.length > 1) return { line, status: "ambiguous", targets: hits };
    return { line, status: "notfound", targets: [] };
  });
  return { results, skippedDuplicates, tooMany: false };
}
