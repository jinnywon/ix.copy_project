// Sales by team / person and site counts by code, from the reference TYPE (pure, unit tested).
// Owner's sheet "Admin/Reference types.xlsx" → Summary (reviewed 1 Oct 2026), used from Sep 2026:
//
//   SOR   sales per team: C2, C4, S1–S5, H (home lines 202+2021). A type "X,Y" splits the invoice by line:
//         X = all except gardening (212+2002+2022), Y = gardening — exceptions in the table (C2,S2: S2 = bins lines;
//         S4d,H: H = home lines). Types not in the table → "Other" (www, one-offs, …).
//   TPM   (= C6) contact ".." → residential (whole invoice) · "...." → home lines (202+2021) residential, rest
//         commercial · others commercial. C6,S3: gardening lines → team S3.
//   TCCS  (= C3) same as TPM. C3,G24: gardening lines → team S4.
//   TF    sales per person: jacob, jennie, amber, minji, andy (Adriano = RA/RAs, Leo = RL/RLs). Types not listed → Other.
//   Site counts: repeating invoices per count code (sheet columns C / L); a type with no code is not counted
//   (owner, 1 Oct 2026: no need to count those).
//
// The reference type = the part before the date: "S2 [Month Year]" on the repeating invoice, "S2 September 2026" on
// the invoice it makes; trailing marks (" * - =) are dropped.

import { GARDENING_CODES, HOME_CODES, type SegDoc } from "./segments.ts";
import { leadingDots } from "./template-counts.ts";
import { isConsumables, mergeRanges, siteKey } from "./site-key.ts";

/** First month the team rules apply (owner, 1 Oct 2026: from Sep 2026). */
export const TEAM_RULES_FROM = "2026-09";

const MONTH_NAMES = "january|february|march|april|may|june|july|august|september|october|november|december";
const MONTH_ABBR = "jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
const DATE_START = new RegExp(
  [
    "\\[", // [Month Year] on the repeating invoice
    `\\b(?:${MONTH_NAMES})\\b`, // September 2026
    `\\b(?:${MONTH_ABBR})\\.?\\s*,?\\s*\\d{2,4}\\b`, // Sep 2026, Sep-26
    "\\bmonth\\s+year\\b", // "Month Year]" typed without "["
    "\\b\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b", // 01/09/2026
    "\\b20\\d{2}\\b",
  ].join("|"),
  "i",
);

/** "S2 [Month Year]" / "S2 September 2026*" / "C2,S5 Sep 2026" → "S2" / "S2" / "C2,S5"; "" when there is none. */
export function refType(ref: string): string {
  const r = ref.trim();
  const at = r.search(DATE_START);
  const before = at > 0 ? r.slice(0, at) : at === 0 ? "" : r;
  return before.replace(/^[\s\-,/*"'=}\]]+|[\s\-,/*"'=}\]]+$/g, "").replace(/\s{2,}/g, " ");
}

/** Lookup key: lower case, no spaces around commas ("S2, G2" = "s2,g2"). */
export const typeKey = (t: string) => t.toLowerCase().replace(/\s*,\s*/g, ",").trim();

export type Part = "all" | "exGarden" | "garden" | "exHome" | "home" | "exBins" | "bins";
export type Split = readonly (readonly [bucket: string, part: Part])[];

const one = (b: string): Split => [[b, "all"]];
const gx = (a: string, b: string): Split => [[a, "exGarden"], [b, "garden"]];

/** SOR: reference type → team (sheet column B). */
export const SOR_SALES: Record<string, Split> = {
  c2: one("c2"),
  "c2,s2": [["c2", "exBins"], ["s2", "bins"]],
  "c2,s3": gx("c2", "s3"),
  "c2,s5": gx("c2", "s5"),
  c2s3: one("c2"),
  c2s4t: one("c2"),
  c2s5: one("c2"),
  c4: one("c4"),
  "c4 204": one("c4"),
  "c4 302": one("c4"),
  "c4 303": one("c4"),
  "c4 304": one("c4"),
  "c4 305": one("c4"),
  "c4,s3": gx("c4", "s3"),
  "c4,s5": gx("c4", "s5"),
  g2: one("s2"),
  g24: one("s4"),
  g4p: one("s4"),
  g5p: one("s5"),
  s1: one("s1"),
  "s1 (sf13)": one("s1"),
  "s1,s3": gx("s1", "s3"),
  "s1,s5": gx("s1", "s5"),
  s1g: one("s1"),
  "s1g,g2": gx("s1", "s2"),
  s1s: one("s1"),
  "s1s,g2": gx("s1", "s2"),
  "s1s,g24": gx("s1", "s4"),
  s2: one("s2"),
  "s2,g": one("s2"),
  "s2,g2": one("s2"),
  s3: one("s3"),
  "s3,s5": gx("s3", "s5"),
  s35: one("s5"),
  s3d: one("s3"),
  s3p: one("s3"),
  s4: one("s4"),
  "s4,g4p": one("s4"),
  "s4,s3": gx("s4", "s3"),
  s44: one("s4"),
  "s44,g24": one("s4"),
  s4d: one("s4"),
  "s4d,h": [["s4", "exHome"], ["h", "home"]],
  s4h: one("s4"),
  s4k: one("s4"),
  s4s: one("s4"),
  s4t: one("s4"),
  s5: one("s5"),
  "s5,s6": one("s5"),
  s5k: one("s5"),
  s5q: one("s5"),
  s6: one("s5"),
};

/** TF: reference type → person (sheet column K). Adriano and Leo are Andy's, kept apart (sales + count). */
export const TF_SALES: Record<string, Split> = {
  c: one("jennie"),
  esmp: one("jennie"),
  g2: one("minji"),
  gp: one("jacob"),
  ra: one("adriano"),
  ras: one("adriano"),
  rl: one("leo"),
  rls: one("leo"),
  s1s: one("jennie"),
  s2: one("minji"),
  "s2,g2": one("minji"),
  "s2,gp": gx("minji", "jacob"), // owner, 1 Oct 2026: GP gardening = Jacob (sheet had minji only)
  "s2,tf": gx("minji", "jacob"),
  s3: one("amber"),
  "s3,g2": gx("amber", "minji"),
  "s3,gp": gx("amber", "jacob"),
  "s3,s4": gx("amber", "jennie"),
  "s3,tf": gx("amber", "jacob"),
  s4: one("jennie"),
  "s4,gp": gx("jennie", "jacob"), // owner, 1 Oct 2026: GP gardening = Jacob (sheet had jennie only)
  "s4,s3": gx("jennie", "amber"),
  "s4,tf": gx("jennie", "jacob"),
  s44: one("jennie"),
  "s44,g2": gx("jennie", "minji"),
  "s44,s3": gx("jennie", "amber"),
  "s44,s4": one("jennie"),
  s5: one("minji"),
  tf: one("jacob"),
  wmp: one("jennie"),
  // Old names on Sep 2026 invoices — the repeating invoices were renamed on 30 Sep 2026 (owner, 1 Oct 2026)
  s4j: one("jennie"), // now S1S
  tl: one("jennie"), // now C
  s2gp: gx("minji", "jacob"), // = S2,GP
};

/** TPM / TCCS: the only typed splits; everything else follows the contact's dots. */
const SPLIT_SALES: Record<string, Record<string, Split>> = {
  TPM: { "c6,s3": gx("commercial", "s3") }, // owner, 1 Oct 2026: was C5,S3
  TCCS: { "c3,g24": gx("commercial", "s4") },
};

/** Buckets in display order, per organisation. */
export const TEAM_BUCKETS: Record<string, { key: string; label: string }[]> = {
  SOR: [
    { key: "c2", label: "C2" }, { key: "c4", label: "C4" },
    { key: "s1", label: "S1" }, { key: "s2", label: "S2" }, { key: "s3", label: "S3" }, { key: "s4", label: "S4" }, { key: "s5", label: "S5" },
    { key: "h", label: "H (home 202+2021)" },
    // No team (owner, 1 Oct 2026): www work, ACC (TeamForce) apart, the rest Other (gone from Oct 2026 on).
    { key: "www", label: "www (ref www)" },
    { key: "acc", label: "ACC (ref ACC)" },
    { key: "other", label: "Other (no team in the reference)" },
  ],
  TPM: [{ key: "commercial", label: "Commercial (C6)" }, { key: "residential", label: "Residential (.. / ....)" }, { key: "s3", label: "→ S3 (gardening)" }],
  TCCS: [{ key: "commercial", label: "Commercial (C3)" }, { key: "residential", label: "Residential (.. / ....)" }, { key: "s4", label: "→ S4 (gardening)" }],
  TF: [
    { key: "jacob", label: "Jacob" }, { key: "jennie", label: "Jennie" }, { key: "amber", label: "Amber" }, { key: "minji", label: "Minji" },
    { key: "andy", label: "Andy (wwr)" }, { key: "adriano", label: "Andy — Adriano" }, { key: "leo", label: "Andy — Leo" },
    { key: "other", label: "Other (no person in the reference)" },
  ],
};

export interface TeamAmount { key: string; gross: number; net: number; docs: number }
export interface OtherDoc { number: string; date: string; contact: string; reference: string; gross: number; net: number }
export interface TeamSales {
  teams: TeamAmount[];
  unknown: { type: string; gross: number; net: number; docs: number }[];
  /** Every document in "Other" (no team / person in the reference) — still in the company's sales, just not split. */
  other: OtherDoc[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function partHas(part: Part, l: { account: string; description?: string }): boolean {
  const garden = GARDENING_CODES.includes(l.account);
  const home = HOME_CODES.includes(l.account);
  const bins = /\bbins?\b|sanitary/i.test(l.description ?? "");
  switch (part) {
    case "all": return true;
    case "garden": return garden;
    case "exGarden": return !garden;
    case "home": return home;
    case "exHome": return !home;
    case "bins": return bins;
    case "exBins": return !bins;
  }
}

/** The document's lines, plus a remainder line (no account) so the parts always add up to the document. */
function linesOf(d: SegDoc) {
  const lines = d.lines.map((l) => ({ ...l }));
  const g = d.gross - lines.reduce((s, l) => s + l.gross, 0);
  const n = d.net - lines.reduce((s, l) => s + l.net, 0);
  if (Math.abs(g) >= 0.005 || Math.abs(n) >= 0.005 || !lines.length) lines.push({ account: "", gross: g, net: n });
  return lines;
}

/** Bucket for one line under a split: the first part that takes it (else the split's first bucket). */
const bucketFor = (split: Split, l: { account: string; description?: string }) => (split.find(([, p]) => partHas(p, l)) ?? split[0])[0];

/** Sales per team / person for one organisation's month (invoices add, credits subtract — `sign`). */
/** First month of TF's ww work codes (owner, 1 Oct 2026: "from this month"). */
export const TF_WW_FROM = "2026-10";

/** TF ww work (owner, 1 Oct 2026): "wws3 WO590002" → Amber, "wwr" → Andy … ; null when not a ww code. */
const TF_WW: Record<string, string> = {
  s3: "amber", s5: "amber",
  tf: "jacob", j: "jacob",
  s4: "jennie", s44: "jennie", s1s: "jennie",
  s2: "minji", g2: "minji",
  r: "andy",
};
export function tfWorkPerson(reference: string): string | null {
  const m = /^\s*ww(s1s|s44|s[1-5]|g2|tf|j|r)(?![a-z0-9])/i.exec(reference);
  return m ? TF_WW[m[1].toLowerCase()] ?? null : null;
}

/** SOR ww work with a team (owner, 1 Oct 2026 — from Sep 2026): "wws3 WO #1" → S3, "wwc4 …" / "WWC2_…" / "WW2C_…" → C4 / C2. */
export function sorWorkTeam(reference: string): string | null {
  const m = /^\s*ww\s*(s1s|s44|s[1-5]|c2|c4|2c)(?![a-z0-9])/i.exec(reference);
  if (!m) return null;
  const c = m[1].toLowerCase();
  return c === "2c" ? "c2" : c === "s1s" ? "s1" : c === "s44" ? "s4" : c;
}

/** The table entry for a type; a type typed without its comma ("S2G2", "S4S3") is read as "S2,G2" / "S4,S3". */
function lookup(table: Record<string, Split>, type: string): Split | undefined {
  const k = typeKey(type);
  if (table[k]) return table[k];
  const m = /^([a-z]+\d+[a-z]?)([a-z]+\d+[a-z]?)$/.exec(k);
  return m ? table[`${m[1]},${m[2]}`] : undefined;
}

/** `month` (YYYY-MM) switches on rules that start later (TF ww codes from Oct 2026). */
export function teamSales(org: string, docs: SegDoc[], month = "9999-12"): TeamSales {
  const sums = new Map<string, { gross: number; net: number; docs: Set<number> }>();
  const unknown = new Map<string, { gross: number; net: number; docs: number }>();
  const other: OtherDoc[] = [];
  const add = (k: string, i: number, g: number, n: number) => {
    const s = sums.get(k) ?? { gross: 0, net: 0, docs: new Set<number>() };
    s.gross += g;
    s.net += n;
    s.docs.add(i);
    sums.set(k, s);
  };
  const table = org === "SOR" ? SOR_SALES : org === "TF" ? TF_SALES : SPLIT_SALES[org] ?? {};
  const dotted = org === "TPM" || org === "TCCS";

  docs.forEach((d, i) => {
    const type = refType(d.reference);
    const ww =
      org === "TF" && month >= TF_WW_FROM ? tfWorkPerson(d.reference) : org === "SOR" ? sorWorkTeam(d.reference) : null;
    const split = ww ? one(ww) : lookup(table, type);
    const dots = dotted ? leadingDots(d.contact) : 0;
    for (const l of linesOf(d)) {
      const g = d.sign * l.gross;
      const n = d.sign * l.net;
      let k: string;
      if (dotted && dots >= 2 && (dots < 4 || HOME_CODES.includes(l.account))) k = "residential";
      else if (split) k = bucketFor(split, l);
      else if (dotted) k = "commercial";
      else if (org === "SOR" && /^\s*www/i.test(d.reference)) k = "www";
      else if (org === "SOR" && /^\s*acc\b/i.test(d.reference)) k = "acc";
      else k = "other";
      add(k, i, g, n);
    }
    if (!split && !dotted) {
      other.push({
        number: d.number ?? "", date: d.date ?? "", contact: d.contact, reference: d.reference,
        gross: round2(d.sign * d.gross), net: round2(d.sign * d.net),
      });
    }
    if (!split && !dotted && type) {
      const u = unknown.get(type) ?? { gross: 0, net: 0, docs: 0 };
      u.gross += d.sign * d.gross;
      u.net += d.sign * d.net;
      u.docs++;
      unknown.set(type, u);
    }
  });

  return {
    teams: (TEAM_BUCKETS[org] ?? []).map(({ key }) => {
      const s = sums.get(key);
      return { key, gross: round2(s?.gross ?? 0), net: round2(s?.net ?? 0), docs: s?.docs.size ?? 0 };
    }),
    unknown: [...unknown.entries()]
      .map(([type, u]) => ({ type, gross: round2(u.gross), net: round2(u.net), docs: u.docs }))
      .sort((a, b) => Math.abs(b.gross) - Math.abs(a.gross))
      .slice(0, 30),
    other: other.sort((a, b) => b.gross - a.gross),
  };
}

// ---- Site counts by code (repeating invoices) ----

const codes = (...c: string[]) => c;

/** SOR: reference type → count codes (sheet column C). Types not listed are not counted. */
export const SOR_COUNT: Record<string, string[]> = {
  c2: codes("c2"),
  "c2,s2": codes("c2", "s2"),
  "c2,s3": codes("c2", "s3"),
  "c2,s5": codes("c2", "s5"),
  g2: codes("g2"),
  g24: codes("g2"),
  g4p: codes("paul"),
  g5p: codes("paul"),
  s1: codes("s1"),
  "s1 (sf13)": codes("s1"),
  "s1,s3": codes("s1", "s3"),
  "s1,s5": codes("s1", "s5"),
  s1g: codes("s1g"),
  "s1g,g2": codes("s1g", "g2"), // S1G on its own line too (owner, 18 Oct 2026)
  s1s: codes("s1s"),
  "s1s,g2": codes("s1s"),
  "s1s,g24": codes("s1s"),
  s2: codes("s2"),
  "s2,g": codes("s2"),
  "s2,g2": codes("s2", "g2"),
  s3: codes("s3"),
  s35: codes("s35"), // S35 counted on its own line, not in S3 (owner, 15 Oct 2026)
  s3d: codes("s3", "s3x"), // in S3, and on their own "S3*" line (owner, 15 Oct 2026)
  s3p: codes("s3", "s3x"),
  s4: codes("s4"),
  "s4,g4p": codes("s4", "paul"),
  "s4,s3": codes("s4", "s3"),
  s44: codes("s44"),
  "s44,g24": codes("s44", "g2"),
  s5: codes("s5"),
  "s5,s6": codes("s5"),
};

/** TF: reference type → count codes (sheet column L). "C" is not counted (owner, 1 Oct 2026). */
export const TF_COUNT: Record<string, string[]> = {
  esmp: codes("s2"),
  g2: codes("s2"),
  gp: codes("paul"),
  ra: codes("adriano"),
  ras: codes("adriano"),
  rl: codes("leo"),
  rls: codes("leo"),
  s1s: codes("s1s"),
  s2: codes("s2"), // column L is blank, but S2 is on the sheet's count list (B92) — kept as S2
  "s2,g2": codes("s2", "g2"),
  "s2,gp": codes("s2", "paul"),
  "s2,tf": codes("s2", "ali"),
  s3: codes("s3"),
  "s3,g2": codes("s3", "g2"),
  "s3,gp": codes("s3", "paul"),
  "s3,s4": codes("s3", "s4"),
  "s3,tf": codes("s3", "ali"),
  s4: codes("s4"),
  "s4,gp": codes("s4", "paul"),
  "s4,s3": codes("s4", "s3"),
  "s4,tf": codes("s4", "ali"),
  s44: codes("s44"),
  "s44,g2": codes("s44", "g2"),
  "s44,s3": codes("s44", "s3"),
  "s44,s4": codes("s44", "s4"),
  s5: codes("s5"),
  tf: codes("ali"),
  wmp: codes("s4"),
  s4j: codes("s1s"), // old name of S1S
  s2gp: codes("s2", "paul"), // = S2,GP
};

/** Count codes in display order. */
export const COUNT_CODES: Record<"SOR" | "TF", { key: string; label: string }[]> = {
  SOR: ["c2", "s1", "s1g", "s1s", "s2", "g2", "s3", "s3x", "s35", "s4", "s44", "s5", "paul"].map((k) => ({ key: k, label: k === "paul" ? "Paul" : k === "s3x" ? "S3*" : k.toUpperCase() })),
  TF: ["s1s", "s2", "g2", "s3", "s4", "s44", "s5", "paul", "ali", "adriano", "leo"].map((k) => ({
    key: k,
    label: /^[a-z]+$/.test(k) ? k[0].toUpperCase() + k.slice(1) : k.toUpperCase(),
  })),
};

/** The reference types counted in a code, for the Monthly sites labels: SOR s3 → ["C2,S3", "S1,S3", "S3", "S4,S3"]. */
export function countIncludes(org: "SOR" | "TF", key: string): string[] {
  const table = org === "SOR" ? SOR_COUNT : TF_COUNT;
  return Object.entries(table).filter(([, c]) => c.includes(key)).map(([t]) => t.toUpperCase()).sort();
}

/** Key under which siteCodes returns the sites with any count code (each site once). */
export const ALL_SITES = "_all";

/**
 * Live sales sites per count code (owner, 8 Oct 2026): one site per address (lib/site-key.ts), not one per repeating
 * invoice; consumables templates are left out. `_all` = sites with any code, each once (S2,G2 is one site).
 */
export function siteCodes(
  org: "SOR" | "TF",
  rows: { Type?: string; Status?: string; Reference?: string; Contact?: { Name?: string } }[],
): Record<string, number> {
  const table = org === "SOR" ? SOR_COUNT : TF_COUNT;
  const live = rows
    .filter((r) => (r.Type ?? "ACCREC") === "ACCREC" && r.Status !== "DELETED" && !isConsumables(r.Contact?.Name ?? ""))
    .map((r, i) => ({ codes: table[typeKey(refType(r.Reference ?? ""))] ?? [], key: r.Contact?.Name ? siteKey(r.Contact.Name) : `#${i}` }))
    .filter((r) => r.codes.length);
  const merged = mergeRanges(live.map((r) => r.key));
  const sets: Record<string, Set<string>> = Object.fromEntries([...COUNT_CODES[org].map((c) => c.key), ALL_SITES].map((k) => [k, new Set()]));
  for (const r of live) {
    const key = merged.get(r.key)!;
    sets[ALL_SITES].add(key);
    for (const c of r.codes) (sets[c] ??= new Set()).add(key);
  }
  return Object.fromEntries(Object.entries(sets).map(([k, s]) => [k, s.size]));
}

// ---- Timeless Clean one-off jobs in the www line ----

/** Price at the end of a one-off reference: "2/16 Warners Ave North Bondi - 430" → 430 (null when there is none). */
export function oneOffPrice(reference: string): number | null {
  const m = /-\s*\$?\s*(\d[\d,]*(?:\.\d+)?)\s*$/.exec(reference.trim());
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

