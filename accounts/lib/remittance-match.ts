// Remittance advice → invoice numbers (pure, unit tested). Owner, 22 Oct 2026: when a bank line has the same amount
// as several invoices, the payer's Remittance Advice (remittance@ mailbox, usually a PDF) says which invoice it pays.

/** Amount as it is written in a remittance: 27500 cents → ["275.00", "275"] (with thousands commas too). */
export function amountForms(cents: number): string[] {
  const n = (cents / 100).toFixed(2);
  const [i, d] = n.split(".");
  const comma = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return [...new Set([`${comma}.${d}`, `${i}.${d}`])];
}

/** Does the text carry this amount ($275.00, 275.00, 1,600.76) as a whole number (not part of 1275.00)? */
export function hasAmount(text: string, cents: number): boolean {
  return amountForms(cents).some((f) => new RegExp(`(^|[^\\d.,])\\$?\\s?${f.replace(/[.,]/g, (c) => `\\${c}`)}(?!\\d)`).test(text));
}

/** Invoice numbers written in a remittance: "INV-184647", "INV 184647", "INV1826943" → digits (no leading zeros). */
export function invTokens(text: string): string[] {
  text = soft(text);
  const plans = planNums(text), out: string[] = [];
  for (const m of text.matchAll(/INV[\s#:.-]*(\d{5,})/gi)) {
    // "INV-18413030/09/2026" (Uniting): the date's day is glued on — INV-184130
    // (Paspaley, 2 Nov 2026: "INV-18152030/09/26…" — a 2-digit year)
    const after = text.slice((m.index ?? 0) + m[0].length);
    const glDay = /^\/\d{2}\/\d{2}/.test(after);
    const d = (glDay ? m[1].slice(0, -2) : m[1]).replace(/^0+/, "");
    // cirrus8 (Rose and Jones, 30 Oct 2026): "INV-41738187 - 191 Clarence St" — the street number range glued on;
    // "INV-18456820 Pelican Street" (Gunning, 2 Nov 2026) — the street number; "INV-184113115.50" (Xero remittance) — the amount
    const st = ADDR_GLUE.test(after) || /^[\d,]*\.\d{2}/.test(after) ? invHead(d) : null;
    out.push(st ?? unplan(d, plans) ?? d.slice(0, 8));
  }
  // PropertyMe statements write the invoice as "(Ref:184327)"
  for (const m of text.matchAll(/\(Ref:\s*(\d{5,7})\)/gi)) out.push(m[1].replace(/^0+/, ""));
  // PropertyTree creditor statements: a "Reference No." column glued between description and amount
  if (REF_NO.test(text)) for (const l of text.split(/\r?\n/)) { const m = REF_LINE.exec(l); const r = m && refDigits(m[1]); if (r) out.push(r); }
  // Strata Central EFT Remittance Advice: "30/09/2026Sept 202641550$518.52" (date, month + year, invoice, amount),
  // Active Strata: "22/10/2026Weekly bin service180732$286.62" (date, service, invoice, amount)
  for (const l of text.split(/\r?\n/)) { const m = SC_LINE.exec(l) ?? MY_LINE.exec(l) ?? DS_LINE.exec(l) ?? MR_LINE.exec(l); if (m) out.push(m[1].replace(/^0+/, "")); }
  return [...new Set(out)];
}

// "PropertyDescriptionReference No.Amount" … "Cleaning May 26170741$418.26" = invoice 170741, $418.26 (6-digit numbers)
const REF_NO = /Reference No\./i;
const REF_LINE = /(\d{5,})\$\s?([\d,]+\.\d{2})\s*$/;

/**
 * Our invoice number at the start of a longer run of digits: SOR numbers are 6 digits from 1…, TF / TCCS 5 digits
 * (4…, 3…). "41738187" → "41738", "18470055" → "184700".
 */
export function invHead(d: string): string | null {
  if (d.length <= 6) return d.length >= 5 ? d : null;
  return d[0] === "1" ? d.slice(0, 6) : d.slice(0, 5);
}

/**
 * The invoice number at the end of the digits before a PropertyTree line's amount: "26170741" ("May 26" + 170741) →
 * "170741", "43024" (TF, 5 digits) → "43024", "4139441394" ("Cleaning#41394" + 41394, Vietell 30 Oct 2026) → "41394".
 */
export function refDigits(d: string): string | null {
  if (d.length % 2 === 0 && d.length >= 10 && d.slice(0, d.length / 2) === d.slice(d.length / 2)) return d.slice(d.length / 2);
  if (d.length <= 6) return d.length >= 5 ? d : null;
  const six = d.slice(-6), five = d.slice(-5);
  return six[0] === "1" ? six : five[0] === "4" || five[0] === "3" ? five : six;
}

// "INV-41738187 - 191 Clarence St": digits right after the invoice, then " - 191" (a street number range)
// or "INV-18456820 Pelican Street" (Gunning cirrus8, 2 Nov 2026: number 20 glued on, no range)
// Knight Frank (6 Nov 2026) read as INV-18441434: any word after the glued digits counts (our invoices are 5–6 digits,
// so a longer run followed by a space and a word is the invoice + a street number)
const ADDR_GLUE = /^\s*-\s*\d{1,4}\s+[A-Za-z]|^\s+[A-Za-z]{2,}|^\s+[A-Z][a-z]+\s+(?:Street|St|Road|Rd|Avenue|Ave|Parade|Pde|Lane|Place|Pl|Drive|Dr|Highway|Hwy|Crescent|Cres|Terrace|Tce|Way)(?![a-z])/;
// (HillCo, 6 Nov 2026: "INV-187270120 Bourke StreetCleaning - …" — the description glued on after the street type)
// PDFs write "INV-181520" with a soft hyphen (Paspaley, 2 Nov 2026)
const soft = (t: string) => t.replace(/\u00ad/g, "-");
// Strata Central (TF, 30 Oct 2026: SP 3735 paid INV-41550 as $518.52 + $327.92): the "Invoice Reference" glued after the year
const SC_LINE = /^\s*\d{1,2}\/\d{1,2}\/\d{4}\s*[A-Za-z]{3,9}\.?\s*20\d{2}\s*(\d{4,7})\s*\$\s?([\d,]+\.\d{2})\s*$/;
// Active Strata (30 Oct 2026, plan 13883): "22/10/2026Weekly bin service180732$286.62" — a service per line, no digits in it
const DS_LINE = /^\s*\d{1,2}\/\d{1,2}\/\d{4}\s*[A-Za-z][A-Za-z &'/,.()-]*?\s*(\d{5,7})\s*\$\s?([\d,]+\.\d{2})\s*$/;
// GK Strata (SP 8898, 4 Nov 2026): the service ends in a month + 2-digit year glued onto the invoice —
// "02/11/2026Clean Bins Oct26186668$357.50" = INV-186668, $357.50 (the year is taken first, then the invoice)
const MY_LINE = /^\s*\d{1,2}\/\d{1,2}\/\d{4}\s*[A-Za-z][A-Za-z &'/,.()-]*?\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(?:20)?\d{2}\s*(\d{5,7})\s*\$\s?([\d,]+\.\d{2})\s*$/i;
// MRI cloud "Payment Advice" (April Manage, 5 Nov 2026): "This payment is for invoice(s):" then "185404 for: 2,037.19"
const MR_LINE = /^\s*(?:INV[\s#:.-]*)?(\d{5,7})\s+for:?\s*\$?\s?([\d,]+\.\d{2})\s*$/i;
// Uniting (30 Oct 2026): "INV-18413030/09/20261,212.371,212.37" — invoice, the date (its day glued on), amount, paid
// Paspaley (2 Nov 2026): "INV-18152030/09/262,771.660.002,771.66AUD" — the same with a 2-digit year
const UN_LINE = /INV[\s#:.-]*(\d{4,8})\d{2}\/\d{2}\/(?:\d{4}|\d{2})(\d{1,3}(?:,\d{3})*\.\d{2})/i;
// StrataMax "remittance for plan" (30 Oct 2026, plans 73839 / 22606): "1781712,750.0029/10/202673839August 2026" —
// invoice and amount glued, then the date and the plan (the split is decided by the total, as for "INV-…" below)
const SM_LINE = /^\s*(\d{5,})((?:,\d{3})*)\.(\d{2})\d{2}\/\d{2}\/\d{4}/;
// Re-Leased remittance advice: an invoice block, "Amount Paid:" a few lines below (no other invoice in between)
// PropertyMe statement, the address wrapped onto the next line before the amount (PPD / R&W Strathfield, 2 Nov 2026):
// "Gardening (Ref:INV-187807) - 4/42 Cliffbrook Parade …$2,136.84" — each "(Ref:…)" up to the next amount
const PM_ITEM = /\(Ref:\s*(?:INV[\s#:.-]*)?(\d{4,7})\)[^$(]{0,200}\$\s?([\d,]+\.\d{2})/gi;
// Reapit creditor statement (Croll, 2 Nov 2026): "10 Orlando Av - Inv 184752 - Cleaning$104.06", the invoice in several lines
const RP_ITEM = /\bInv\s+(\d{5,7})\s*-[^$]{0,80}?\$\s?([\d,]+\.\d{2})/g;
// Coutts Blacktown (5 Nov 2026) writes the bare number: "Invoice Reference:" / "185397"
const RL_ITEM = /Invoice Reference:\s*(?:INV[\s#:.-]*)?(\d{4,8})(?!\d)(?:(?!Invoice Reference:)[\s\S]){0,120}?Amount Paid:\s*\$\s?([\d,]+\.\d{2})/gi;

/**
 * A part payment written as "total, paid, outstanding" (LITTLE Real Estate: "1159.401066.5092.90" = $1,159.40 invoice,
 * $1,066.50 paid, $92.90 left): the invoice total and what is left, when `paid` cents appear between them; else null.
 */
export function partPay(text: string, paid: number): { total: number; owing: number } | null {
  const a = (text.match(/\d[\d,]*\.\d{2}/g) ?? []).map((x) => Math.round(parseFloat(x.replace(/,/g, "")) * 100));
  for (let i = 1; i + 1 < a.length; i++) {
    if (a[i] === paid && a[i - 1] > paid && a[i - 1] - paid === a[i + 1]) return { total: a[i - 1], owing: a[i + 1] };
  }
  return null;
}

/** Strata plan numbers a remittance names ("Plan Number: 11611", "plan 34306", "SP 5810"). */
export function planNums(text: string): string[] {
  return [...new Set([...text.matchAll(/\b(?:plan(?:\s+(?:number|no\.?))?\s*:?\s*|SP\s*)(\d{2,7})\b/gi)].map((m) => m[1]))];
}

/** Strata Plus glues the plan number onto the invoice: "INV-4203011611" with plan 11611 = INV-42030. */
function unplan(d: string, plans: string[]): string | null {
  for (const p of plans) if (d.length > p.length && d.endsWith(p) && d.length - p.length >= 4 && d.length - p.length <= 7) return d.slice(0, -p.length);
  return null;
}

/**
 * Is invoice `inv` (digits) in these remittance tokens? Exact, or the PDF glued 1–2 more digits on
 * (StrataChoice "INV1826943" for INV-182694).
 */
export function tokenHas(tokens: string[], inv: string): boolean {
  const d = inv.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length < 5) return false;
  return tokens.some((t) => t === d || (t.startsWith(d) && t.length - d.length <= 2));
}

export interface RemitItem { inv: string; a: number } // invoice digits, cents

const cents = (s: string) => Math.round(parseFloat(s.replace(/,/g, "")) * 100);

/** Ways one remittance line can be read as (invoice, amount) — several when the PDF glued the two together. */
function lineOptions(line: string, plans: string[], refNo = false): RemitItem[] {
  const out: RemitItem[] = [];
  // PropertyTree creditor statement (Cohen Farquharson): "Cleaning May 26170741$418.26"
  const rl = refNo && !/INV/i.test(line) ? REF_LINE.exec(line) : null;
  const rd = rl && refDigits(rl[1]);
  if (rl && rd) return [{ inv: rd, a: cents(rl[2]) }];
  // PropertyMe statement: "Maintenance to common area September 2026 (Ref:184327) - 000- 1 Loftus St …$890.99"
  const sc = SC_LINE.exec(line) ?? MY_LINE.exec(line) ?? DS_LINE.exec(line) ?? MR_LINE.exec(line);
  if (sc) return [{ inv: sc[1].replace(/^0+/, ""), a: cents(sc[2]) }];
  const un = UN_LINE.exec(line);
  if (un) return [{ inv: un[1].replace(/^0+/, ""), a: cents(un[2]) }];
  // TGC Property (Ronali, 12 Nov 2026): "2639A Gibbons St, Redfern305341INV-18477427/10/2026LD Cleaning250.00" — the
  // date's day glued onto the invoice, the description then the amount at the end (service and GST rows per invoice)
  const dg = /INV[\s#:.-]*(\d{4,6})\d{2}\/\d{1,2}\/\d{2,4}(.*)$/i.exec(line);
  if (dg) {
    const tail = dg[2].replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)([a-z]*\.?\s*)(?:20)?\d{2}(?=\d)/gi, "$1$2 ");
    const am = /(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})\s*$/.exec(tail);
    if (am) return [{ inv: dg[1].replace(/^0+/, ""), a: cents(am[1]) }];
  }
  const sm = SM_LINE.exec(line);
  if (sm) {
    const d = sm[1], o: RemitItem[] = [];
    for (let k = 5; k < d.length && k <= 8; k++) {
      const amt = d.slice(k);
      if (amt.length > 1 && amt[0] === "0") continue;
      if (sm[2] && amt.length > 3) continue;
      o.push({ inv: d.slice(0, k), a: cents(`${amt}${sm[2]}.${sm[3]}`) });
    }
    return o;
  }
  const pm = /\(Ref:\s*(\d{4,7})\).*?\$\s?([\d,]+\.\d{2})\s*$/i.exec(line);
  if (pm) return [{ inv: pm[1].replace(/^0+/, ""), a: cents(pm[2]) }];
  // "INV-4203011611 323-325 Bondi Road … $3,811.50" (invoice + plan number glued, the line's amount at the end)
  const sp = /INV[\s#:.-]*(\d{6,})\D.*\$\s?([\d,]+\.\d{2})\s*$/i.exec(line);
  const spInv = sp ? unplan(sp[1].replace(/^0+/, ""), plans) : null;
  if (sp && spInv) return [{ inv: spInv, a: cents(sp[2]) }];
  // Benzat-style table: "30/09/26N 41731$6,043.44$0.00…" (date, branch letters, invoice number, invoice amount)
  const bz = /\d{1,2}\/\d{1,2}\/\d{2,4}\s*[A-Z]{0,3}\s+(\d{4,7})\s*\$\s?([\d,]+\.\d{2})/.exec(line);
  if (bz) return [{ inv: bz[1].replace(/^0+/, ""), a: cents(bz[2]) }];
  // number and amount glued: "INV-40605158.0315/10/2026" = INV-40605, $158.03 (or another split — the total decides)
  // with thousands too: "INV-1804573,911.24…" = INV-180457, $3,911.24 (Jamesons, 26 Oct 2026)
  const gl = /INV[\s#:.-]*(\d{5,})((?:,\d{3})*)\.(\d{2})/i.exec(line);
  if (gl) {
    const d = gl[1];
    for (let k = 4; k < d.length && k <= 8; k++) {
      const amt = d.slice(k);
      if (amt.length > 1 && amt[0] === "0") continue;
      if (gl[2] && amt.length > 3) continue; // "1,234" groups: at most 3 digits before the first comma
      out.push({ inv: d.slice(0, k).replace(/^0+/, ""), a: cents(`${amt}${gl[2]}.${gl[3]}`) });
    }
    return out;
  }
  // cirrus8: "30/09/2026INV-41738187 - 191 Clarence St … $5,363.58", "INV-18456820 Pelican Street, … $616.00"
  // Knight Frank (6 Nov 2026): no "$" — "30/09/2026INV-184414341 George Street (002990)9,519.86"
  const ad = /INV[\s#:.-]*(\d{7,9})(.*?)\$?\s?(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})\s*$/i.exec(line);
  const adInv = ad && ADDR_GLUE.test(ad[2]) && invHead(ad[1].replace(/^0+/, ""));
  if (ad && adInv) return [{ inv: adInv, a: cents(ad[3]) }];
  // "INV-184647 … $275.00" on one line
  const iv = /INV[\s#:.-]*(\d{4,8})(?![\d.])/i.exec(line);
  if (iv) {
    // StrataMax plan statement (Thomas Home Units CT 305046, 6 Nov 2026): "INV-185334Oct 2026762.19" — the description's
    // month + year glued onto the amount; drop the year so the amount reads 762.19, not 2026762.19
    // (Whelan Property SP 69320, 11 Nov 2026: "Sep 26604.07" — a 2-digit year)
    const rest = line.slice(iv.index + iv[0].length).replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)([a-z]*\.?\s*)(?:20)?\d{2}(?=\d)/gi, "$1$2 ");
    for (const m of rest.matchAll(/\$?\s?(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})(?!\d)/g)) out.push({ inv: iv[1].replace(/^0+/, ""), a: cents(m[1]) });
  }
  return out.slice(0, 4);
}

/**
 * The invoices a remittance pays, with amounts, when its lines add up to exactly `total` cents in one way only
 * (owner, 25 Oct 2026: bank lines Xero has no suggestion for — Rec Auto OK ticks these in Find & Match). Null when
 * the lines don't add up or can be read more than one way.
 */
export function remitItems(text: string, total: number): RemitItem[] | null {
  text = soft(text);
  const plans = planNums(text);
  const refNo = REF_NO.test(text);
  // Re-Leased (IB Property, 30 Oct 2026): "Invoice Reference:" / "INV-182079" / "Issued:" … "Amount Paid:" / "$264.04" —
  // the invoice and its amount on separate lines → one line each
  const rl = [...text.matchAll(RL_ITEM)].map((m) => `INV-${m[1]} $${m[2]}`);
  if (rl.length) text = rl.join("\n");
  else for (const re of [PM_ITEM, RP_ITEM]) {
    const it = [...text.matchAll(re)].map((m) => `INV-${m[1]} $${m[2]}`);
    if (it.length) { text = it.join("\n"); break; }
  }
  const lines = text.split(/\r?\n/).map((l) => lineOptions(l, plans, refNo)).filter((o) => o.length).slice(0, 40);
  if (!lines.length) return null;
  const found: RemitItem[][] = [];
  let steps = 0;
  const walk = (i: number, sum: number, pick: RemitItem[]) => {
    if (found.length > 1 || ++steps > 50000 || sum > total) return;
    if (i === lines.length) { if (sum === total) found.push([...pick]); return; }
    for (const o of lines[i]) { pick.push(o); walk(i + 1, sum + o.a, pick); pick.pop(); }
  };
  walk(0, 0, []);
  if (found.length !== 1) return null;
  // one invoice paid in several lines (C.F. Strata, 27 Oct 2026: INV-41011 as 209.40 + 171.51 + 171.34) → one item
  const by = new Map<string, number>();
  for (const x of found[0]) by.set(x.inv, (by.get(x.inv) ?? 0) + x.a);
  return [...by].map(([inv, a]) => ({ inv, a }));
}

/** A CSV attachment's text: UTF-16 (Excel / MRI exports, with or without a byte-order mark) or UTF-8. */
export function csvDecode(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString("utf16le");
  if (b[0] === 0xfe && b[1] === 0xff) { const s = Buffer.from(b.subarray(2)); s.swap16(); return s.toString("utf16le"); }
  // no mark but every other byte is 0 (ASCII text as UTF-16LE)
  const n = Math.min(b.length, 200);
  let zeros = 0;
  for (let i = 1; i < n; i += 2) if (b[i] === 0) zeros++;
  if (n >= 4 && zeros >= (n / 2) * 0.8) return b.toString("utf16le");
  return b.toString("utf8");
}

/** Cells of one CSV line ("a","b,c",d → a | b,c | d). */
function csvCells(line: string, sep = ","): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/**
 * A CSV remittance attachment as text the readers above understand (Colliers "RemittanceInvoice_5000209.csv", 11 Nov
 * 2026): each row with one of our invoice numbers (INV-n, or a bare 6-digit 1… / 5-digit 3…/4… number — not the
 * payment number 5000209) and one amount with cents becomes "INV-n $amount"; the other rows are kept as plain text
 * (without "INV", so nothing is counted twice).
 */
export function csvLines(csv: string): string {
  const out: string[] = [];
  const lines = csv.replace(/^﻿/, "").replace(/\0/g, "").split(/\r?\n/).filter((l) => l.trim());
  // Excel "Unicode text" exports are tab separated
  const sep = lines[0] && lines[0].includes("\t") && !lines[0].includes(",") ? "\t" : ",";
  const rows = lines.map((l) => csvCells(l, sep));
  // a header row (Colliers: "Invoice,Entity,Amount,TaxAmount"): the invoice column, and the paid amount column —
  // never the tax / GST column; amounts may have 0–2 decimals ("3638.9")
  const head = rows[0] ?? [];
  const invCol = head.findIndex((h) => /^inv(oice)?\b|invoice\s*(no|number|#)?$/i.test(h));
  const amtCol = head.findIndex((h) => /amount|paid|total|net/i.test(h) && !/tax|gst/i.test(h));
  if (invCol >= 0 && amtCol >= 0 && !rows.slice(1).some((r) => r.length <= Math.max(invCol, amtCol) && r.join("").trim())) {
    out.push(head.join(" ; "));
    for (const r of rows.slice(1)) {
      const inv = /^(?:INV[\s#:.-]*)?0*(\d{4,8})$/i.exec(r[invCol] ?? "")?.[1];
      const amt = /^-?\$?\s?([\d,]*\d(?:\.\d{1,2})?)$/.exec(r[amtCol] ?? "")?.[1];
      if (inv && amt) out.push(`INV-${inv} $${(Math.round(parseFloat(amt.replace(/,/g, "")) * 100) / 100).toFixed(2)}`);
      else out.push(r.join(" ; ").replace(/INV[\s#:.-]*/gi, "#"));
    }
    return out.join("\n");
  }
  for (const cells of rows) {
    const invs = [...new Set(cells.map((c) => {
      const m = /^INV[\s#:.-]*0*(\d{4,8})$/i.exec(c) ?? /^(1\d{5}|[34]\d{4})$/.exec(c);
      return m ? m[1] : "";
    }).filter(Boolean))];
    const amts = cells.filter((c) => /^-?\$?\s?\d{1,3}(?:,?\d{3})*\.\d{2}$/.test(c));
    if (invs.length === 1 && amts.length === 1) out.push(`INV-${invs[0]} $${amts[0].replace(/^-?\$?\s?/, "")}`);
    else out.push(cells.join(" ; ").replace(/INV[\s#:.-]*/gi, "#"));
  }
  return out.join("\n");
}
