// Home (Sue & Jason weekly sheet) — owner, 18 Nov 2026: drop the photo of the handwritten week list → the weekly Excel
// in the new format ("15112026 Invoice 414 (W2) - … 새형식.xlsm"). Names/addresses/Week/commission come from the
// customer list made from the earlier weekly files. Pure functions only (tested); the photo reading is server/home.ts.

export interface HomeCustomer {
  name: string;
  address: string;
  week: string; // W / W1 / W2 / M / 4W(W1) / 4W(W2)
  price: number | null;
  rate: number; // commission rate, 0.2 normally
  last: string; // ddmmyyyy of the file it was last seen in
}

/** One handwritten line as read from the photo. */
export interface HomeEntry {
  date: string; // YYYY-MM-DD
  written_name: string;
  customer: number | null; // index into the customer list
  customer_name?: string; // "Tania — 1 Rushall St Pymble" as in the list: checked against `customer`
  matched_by: "name" | "suburb" | "none";
  cash: number | null;
  invoice: number | null;
  extra: number | null; // "+10" after the price
  extra_invoice: boolean;
  extra_note?: string; // what the extra was for (e.g. "침대시트"), "" if not written
  no_commission: boolean;
  commission_percent: number | null;
  note: string;
}

export interface HomeRow {
  date: string;
  name: string;
  address: string;
  week: string;
  price: number;
  invoice: number | null;
  rate: number;
  note: string;
  unmatched: boolean;
  written: string; // as written on the photo
  check: string; // why staff should look at this line ("" when fine)
  excelNote: string; // what goes after the formula in 비고 (J): only CHECK notes and the extra's description
}

export interface HomeWeek {
  sunday: string; // YYYY-MM-DD
  weekCode: "W1" | "W2";
  number: number; // invoice number (414 for 15/11/2026)
  days: { date: string; rows: HomeRow[] }[];
  extras: HomeRow[];
  advance: number | null;
  cash: number;
  invoice: number;
  commission: number;
  warnings: string[];
}

// 15/11/2026 is a W2 week and Invoice 0414 (owner's 새형식 file); one number per week.
const BASE_SUNDAY = Date.UTC(2026, 10, 15);
const BASE_NUMBER = 414;
const DAY = 86400000;

const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The Sunday that ends the week of `date` (Mon–Sun weeks; a Sunday is its own week's end). */
export function sundayOf(date: string): string {
  const t = utc(date);
  const wd = new Date(t).getUTCDay(); // 0 = Sunday
  return iso(t + ((7 - wd) % 7) * DAY);
}

export function weekCodeOf(sunday: string): "W1" | "W2" {
  const weeks = Math.round((utc(sunday) - BASE_SUNDAY) / (7 * DAY));
  return ((weeks % 2) + 2) % 2 === 0 ? "W2" : "W1";
}

export function invoiceNumberOf(sunday: string): number {
  return BASE_NUMBER + Math.round((utc(sunday) - BASE_SUNDAY) / (7 * DAY));
}

/** "15112026 Invoice 414 (W2).xlsm" (the 새형식 file has the row-highlight macro) */
export function homeFileName(w: Pick<HomeWeek, "sunday" | "number" | "weekCode">): string {
  const [y, m, d] = w.sunday.split("-");
  return `${d}${m}${y} Invoice ${w.number} (${w.weekCode}).xlsm`;
}

/** The suburb: the words after the street type ("26/1-3 Boundary Rd Carlingford" → "carlingford"). */
export function suburbOf(address: string): string {
  const a = address.replace(/\(.*?\)/g, " ").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  const m = a.match(/\b(?:St|Rd|Ave|Dr|Ln|Lane|Pde|Way|Hwy|Cres|Pl|Ct|Tce|Cl|Blvd|Street|Road|Avenue|Drive|Parade|Close|Place)\b\s+(.+)$/i);
  return (m ? m[1] : a.split(" ").slice(-2).join(" ")).toLowerCase();
}

const normAddr = (a: string) =>
  a.replace(/\(.*?\)/g, "").toLowerCase().replace(/,/g, " ").replace(/\bdrive\b/g, "dr").replace(/\b(parade|prade)\b/g, "pde")
    .replace(/^u(\d)/, "$1").replace(/\s+/g, " ").trim();
const ddmmyyyyKey = (s: string) => s.slice(4, 8) + s.slice(2, 4) + s.slice(0, 2);

/** Add customers from another weekly file; the same address keeps the newest record. */
export function mergeCustomers(base: HomeCustomer[], more: HomeCustomer[]): HomeCustomer[] {
  const m = new Map<string, HomeCustomer>();
  for (const c of [...base, ...more]) {
    const k = c.name === "SOR" ? `sor|${normAddr(c.address)}` : normAddr(c.address);
    const old = m.get(k);
    if (!old || ddmmyyyyKey(c.last) >= ddmmyyyyKey(old.last)) m.set(k, c);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The customer list as the photo reader sees it: "12. Mark — 601/8 Tylors Ln Lane Cove North (W2, $150, last 15/11/2026)". */
export function customerPromptList(cs: HomeCustomer[]): string {
  const last = (s: string) => (/^\d{8}$/.test(s) ? `, last ${s.slice(0, 2)}/${s.slice(2, 4)}/${s.slice(4)}` : "");
  return cs.map((c, i) => `${i}. ${c.name} — ${c.address} (${c.week || "?"}${c.price != null ? `, $${c.price}` : ""}${last(c.last)})`).join("\n");
}

/**
 * The customer for a line. The list number and the name/address the reader gave must agree; when they do not
 * (a wrong number), the name/address wins if it matches exactly one customer (18 Nov 2026 try: Tania read as
 * the number of Fran).
 */
export function pickCustomer(e: Pick<HomeEntry, "customer" | "customer_name">, customers: HomeCustomer[]): HomeCustomer | null {
  const byNo = e.customer != null ? customers[e.customer] ?? null : null;
  const label = (e.customer_name ?? "").trim();
  if (!label) return byNo;
  const [name, addr = ""] = label.split(/\s+[\u2014-]\s+/);
  const same = (c: HomeCustomer) => c.name.toLowerCase() === name.trim().toLowerCase() && (!addr || normAddr(c.address) === normAddr(addr));
  if (byNo && same(byNo)) return byNo;
  const hits = customers.filter(same);
  if (hits.length === 1) return hits[0];
  const byName = customers.filter((c) => c.name.toLowerCase() === name.trim().toLowerCase());
  return byName.length === 1 ? byName[0] : byNo;
}

/** Photo lines → the week (rows per day, extra rows, totals, warnings). */
export function buildHomeWeek(entries: HomeEntry[], customers: HomeCustomer[], advance: number | null): HomeWeek {
  const warnings: string[] = [];
  const dates = entries.map((e) => e.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!dates.length) throw new Error("No dates found on the photo.");
  const sunday = sundayOf(dates[dates.length - 1]);
  const byDay = new Map<string, HomeRow[]>();
  const extras: HomeRow[] = [];
  for (const e of entries) {
    const c = pickCustomer(e, customers);
    const cash = e.cash ?? 0, inv = e.invoice ?? 0;
    const rate = e.no_commission ? 0 : e.commission_percent != null ? e.commission_percent / 100 : c?.rate ?? 0.2;
    const name = c?.name ?? e.written_name;
    const address = c?.address ?? "";
    const when = `${e.date.slice(8)}/${e.date.slice(5, 7)}`;
    let check = "";
    if (!c) check = "customer not found";
    else if (e.matched_by === "suburb") {
      // a suburb written instead of a name: other customers in that suburb are possible too
      const sub = suburbOf(c.address);
      const others = customers.filter((o) => o !== c && sub && suburbOf(o.address) === sub).map((o) => o.name).filter((n, i, a) => n !== c.name && a.indexOf(n) === i);
      if (others.length) check = `matched by suburb — or ${others.join(" / ")}?`;
    }
    // a price far from the customer's usual one is usually a wrong customer or a misread digit
    // (18 Nov 2026: Tania $220 put under Fran $140; Brigitte $130 read as $160)
    const price = r2(cash + inv);
    if (c && c.price != null && price && Math.abs(price - c.price) >= 1) check = [check, `usual price $${c.price}`].filter(Boolean).join("; ");
    if (check) warnings.push(`${when} "${e.written_name}" → ${c?.name ?? "?"}: ${check}`);
    const notes = [e.note.trim(), e.no_commission ? "노커미션" : ""].filter(Boolean);
    const row: HomeRow = {
      date: e.date, name, address, week: c?.week ?? "", price, invoice: inv ? r2(inv) : null, rate,
      note: notes.join(", "), unmatched: !c, written: e.written_name, check,
      excelNote: check ? `CHECK: "${e.written_name}" ${check}` : "",
    };
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date)!.push(row);
    if (e.extra) {
      const what = (e.extra_note ?? "").trim();
      const note = `엑스트라 ${what ? what + " " : ""}$${r2(e.extra)}`;
      extras.push({ ...row, price: r2(e.extra), invoice: e.extra_invoice ? r2(e.extra) : null, note, check: "", excelNote: note });
    }
  }
  const days = [...byDay.keys()].sort().map((date) => ({ date, rows: byDay.get(date)! }));
  const all = [...days.flatMap((d) => d.rows), ...extras];
  const invoice = r2(all.reduce((s, r) => s + (r.invoice ?? 0), 0));
  const cash = r2(all.reduce((s, r) => s + r.price - (r.invoice ?? 0), 0));
  const commission = r2(all.reduce((s, r) => s + r.price * r.rate, 0));
  const outside = dates.filter((d) => sundayOf(d) !== sunday);
  if (outside.length) warnings.push(`Dates from another week on the photo: ${[...new Set(outside)].join(", ")}`);
  return { sunday, weekCode: weekCodeOf(sunday), number: invoiceNumberOf(sunday), days, extras, advance, cash, invoice, commission, warnings };
}
