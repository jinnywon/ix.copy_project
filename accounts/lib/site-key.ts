// One site = one address (owner, 8 Oct 2026). Repeating invoices are counted per site, not per template: several
// templates can bill the same building (different SP/BMC numbers, separate consumables or gardening templates …).
//
// Rules:
//   1. key = street number + street name + street type + suburb (case and punctuation ignored, Street → St, Road → Rd …)
//   2. descriptions and unit numbers in front of the address are dropped (Building A, Retails, Unit 5/, Level 10/ …)
//   3. different SP/BMC numbers with the same key are one site
//   4. a range (188-194 Haldon St) is one key as written; a single number inside it on the same side of the street
//      (both even or both odd, e.g. 190 Haldon St) is the same building
//   Manual: "Burwood Grand" (and "Anson City Developments 2 Pty Ltd - Masonic Temple") is one site; SP 101161 /
//   SP 105449 / DP 1258608 / Schofields One Pty Ltd are one site. Templates whose contact mentions "consumable" are
//   not sites (they bill supplies for a site counted elsewhere).
// Pure — unit tested.

const TYPES: Record<string, string> = {
  st: "st", street: "st", rd: "rd", road: "rd", ave: "ave", av: "ave", avenue: "ave", pde: "pde", parade: "pde",
  cres: "cres", crescent: "cres", cr: "cres", pl: "pl", place: "pl", dr: "dr", drive: "dr", hwy: "hwy", highway: "hwy",
  ln: "ln", lane: "ln", ct: "ct", crt: "ct", court: "ct", tce: "tce", terrace: "tce", bvd: "bvd", blvd: "bvd",
  boulevard: "bvd", boulevarde: "bvd", way: "way", cct: "cct", circuit: "cct", cl: "cl", close: "cl", gr: "gr",
  grove: "gr", sq: "sq", square: "sq", esp: "esp", esplanade: "esp", row: "row", mews: "mews", walk: "walk",
  gdns: "gdns", gardens: "gdns", pkwy: "pkwy", parkway: "pkwy", rise: "rise", cir: "cir", circle: "cir", loop: "loop",
  hts: "hts", heights: "hts", ramble: "ramble", strand: "strand", vista: "vista",
};
const TYPE_ALT = Object.keys(TYPES).sort((a, b) => b.length - a.length).join("|");
// number (or range) · 1–4 street-name words · street type · suburb words
const ADDR = new RegExp(
  `(?:^|[\\s,/(-])(\\d+[a-z]?(?:\\s*[-–]\\s*\\d+[a-z]?)?)\\s+((?:[a-z'.]+\\s+){1,4}?)(${TYPE_ALT})\\b\\.?\\s*,?\\s*([a-z'. ]*)`,
  "i",
);

const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Not a site of its own: consumables / supplies templates (owner, 8 Oct 2026). */
export const isConsumables = (contact: string) => /consumable/i.test(contact);

function manual(name: string): string | null {
  if (/burwood\s+grand/i.test(name) || /anson\s+city\s+developments\s+2\s+pty\s+ltd\s*-\s*masonic\s+temple/i.test(name)) return "burwood grand";
  if (/\b(?:SP\s*101161|SP\s*105449|DP\s*1258608)\b/i.test(name) || /schofields\s+one\s+pty\s+ltd/i.test(name)) return "schofields one";
  return null;
}

/** The address part of a contact name → "num street type suburb", or a cleaned name when there is no address. */
export function siteKey(contact: string): string {
  const m0 = manual(contact);
  if (m0) return m0;
  const name = contact.replace(/^[\s*_=.\-]+/, "");
  const parens = [...name.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
  const beforeAgent = name.split(/\s+c\/[-o]?\s*/i)[0];
  const afterDash = name.includes(" - ") ? name.split(" - ").slice(1).join(" - ") : "";
  for (const cand of [...parens, afterDash, beforeAgent, name]) {
    const m = ADDR.exec(cand);
    if (!m) continue;
    const num = m[1].replace(/\s+/g, "").replace(/–/g, "-").toLowerCase();
    const street = clean(m[2]);
    const type = TYPES[m[3].toLowerCase()];
    const suburb = clean(m[4]);
    return [num, street, type, suburb].filter(Boolean).join(" ");
  }
  // No address: the name in brackets (e.g. "(Eastern Suburbs Memorial Park) c/- …"), else the name before "c/-",
  // without " - Consumables …" style descriptions.
  const base = (parens[0] || beforeAgent || name).replace(/\s+-\s+.*$/, "");
  return clean(base) || clean(name);
}

const RANGE = /^(\d+)[a-z]?-(\d+)[a-z]? (.+)$/;
const SINGLE = /^(\d+)[a-z]? (.+)$/;

/** Rule 4: map each key to its range key when it is a number inside a range on the same side of the same street. */
export function mergeRanges(keys: Iterable<string>): Map<string, string> {
  const all = [...new Set(keys)];
  const ranges = all.map((k) => RANGE.exec(k)).filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ key: m[0], lo: Math.min(+m[1], +m[2]), hi: Math.max(+m[1], +m[2]), rest: m[3] }));
  const out = new Map<string, string>();
  for (const k of all) {
    out.set(k, k);
    if (RANGE.test(k)) continue;
    const s = SINGLE.exec(k);
    if (!s) continue;
    const n = +s[1];
    const hit = ranges.find((r) => r.rest === s[2] && n >= r.lo && n <= r.hi && n % 2 === r.lo % 2);
    if (hit) out.set(k, hit.key);
  }
  return out;
}

/** Distinct sites among contact names (consumables left out). */
export function countSites(contacts: string[]): number {
  const keys = contacts.filter((c) => !isConsumables(c)).map(siteKey);
  const m = mergeRanges(keys);
  return new Set(keys.map((k) => m.get(k)!)).size;
}
