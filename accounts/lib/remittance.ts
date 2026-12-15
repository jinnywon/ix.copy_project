import "server-only";
import path from "node:path";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { readJson, writeJson } from "./atomic-json.ts";
import { csvDecode, csvLines, hasAmount, invTokens, partPay, remitItems, type RemitItem } from "./remittance-match.ts";
import { sydneyHour, sydneyToday } from "./invoices.ts";

// Remittance mailbox reader (owner, 22–23 Oct 2026). Microsoft Graph, app "ix Remittance reader (read only)" — Mail.Read,
// limited in each Microsoft 365 by Exchange RBAC for Applications to the remittance mailboxes only (others answer 403).
// READ ONLY. Mailboxes (owner, 23 Oct 2026): SOR + TCCS → remittance@timelesscommercial.com.au,
// TPM → accounts@timelesscleaning.com.au (same Microsoft 365), TF → remittance@teamforce.net.au (TeamForce's own).
// App settings: REMIT_TENANT_ID, REMIT_CLIENT_ID, REMIT_CLIENT_SECRET, REMIT_MAILBOXES (comma list, main tenant;
// REMIT_MAILBOX is the old single one), and for TeamForce REMIT_TF_TENANT_ID + REMIT_TF_MAILBOX (same app, consented
// there). Email text is read to find invoice numbers and kept 8 days (memory + DATA_DIR/remittance-cache.json, server
// only). pdf-parse 1.1.1 is imported from its lib file: its index.js reads a test PDF when loaded by a bundler.

export const remitConfigured = () => !!(process.env.REMIT_CLIENT_ID && process.env.REMIT_CLIENT_SECRET && process.env.REMIT_TENANT_ID);

interface Box { address: string; tenant: string }
function boxes(): Box[] {
  const main = (process.env.REMIT_MAILBOXES || process.env.REMIT_MAILBOX || "remittance@timelesscommercial.com.au")
    .split(",").map((s) => s.trim()).filter(Boolean)
    .map((address) => ({ address, tenant: process.env.REMIT_TENANT_ID ?? "" }));
  // owner, 14 Dec 2026: TPM remittances also arrive in accounts@timelesscleaning.com.au (same Microsoft tenant)
  for (const address of GENERAL_BOXES) if (!main.some((b) => b.address.toLowerCase() === address)) main.push({ address, tenant: process.env.REMIT_TENANT_ID ?? "" });
  const tf = process.env.REMIT_TF_TENANT_ID && process.env.REMIT_TF_MAILBOX
    ? [{ address: process.env.REMIT_TF_MAILBOX, tenant: process.env.REMIT_TF_TENANT_ID }] : [];
  return [...main, ...tf];
}
// general inboxes (bills, invoices, everything): only emails that look like a payment have their attachments read
const GENERAL_BOXES = ["accounts@timelesscleaning.com.au"];

const toks = new Map<string, { v: string; until: number }>();
async function token(tenant: string): Promise<string> {
  const hit = toks.get(tenant);
  if (hit && hit.until > Date.now()) return hit.v;
  const r = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials", client_id: process.env.REMIT_CLIENT_ID ?? "", client_secret: process.env.REMIT_CLIENT_SECRET ?? "",
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!r.ok || !j.access_token) throw new Error(`Remittance mailbox sign-in failed: ${j.error ?? r.status}`);
  toks.set(tenant, { v: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 120) * 1000 });
  return j.access_token;
}

async function graph<T>(box: Box, url: string, extra: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url.startsWith("http") ? url : `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(box.address)}${url}`, {
      headers: { Authorization: `Bearer ${await token(box.tenant)}`, ...extra },
    });
    // Graph slows a long read down (429 / 503): wait as asked (20 s at most) and try again, 3 times
    if ((r.status === 429 || r.status === 503) && attempt < 3) {
      await new Promise((ok) => setTimeout(ok, Math.min(20, Number(r.headers.get("retry-after")) || 5) * 1000));
      continue;
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Remittance mailbox ${box.address}: ${(j as { error?: { code?: string } }).error?.code ?? r.status}`);
    return j as T;
  }
}

interface Msg { id: string; receivedDateTime: string; subject?: string; from?: { emailAddress?: { name?: string; address?: string } }; hasAttachments?: boolean; body?: { content?: string } }
export interface Remit { id: string; received: string; from: string; subject: string; text: string; pdfErr?: boolean; rv?: number }
// how emails are read: 2 = CSV attachments too (Colliers, 11 Nov 2026); 3 = CSV by its header (Amount, not TaxAmount).
// Older saved payment emails are read once more.
const READ_VER = 4; // 4 = UTF-16 / tab-separated CSV too

// Read emails (body + PDF text) are kept 8 days in memory and in DATA_DIR/remittance-cache.json (owner, 25 Oct 2026:
// the week's emails are read once and every lookup answers from them — a restart or deploy no longer loses them).
// Per mailbox, `from`..`until` is the span fully read; a lookup only asks Graph for emails newer than `until`.
const DAYS = 7; // owner, 26 Oct 2026: the last 7 days only; every lookup answers from the saved emails
const KEEP = (DAYS + 1) * 86400_000;
const cache = new Map<string, { at: number; box: string; r: Remit }>(); // key: mailbox|message id
const cover = new Map<string, { from: string; until: string }>(); // mailbox → read span (ISO times)
const ckey = (box: Box, id: string) => `${box.address}|${id}`;
const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "remittance-cache.json");

interface Saved { v: 2; cover: Record<string, { from: string; until: string }>; items: { box: string; at: number; r: Remit }[] }
const isSaved = (v: unknown): v is Saved => !!v && (v as Saved).v === 2 && Array.isArray((v as Saved).items);

let loaded: Promise<void> | null = null;
function load(): Promise<void> {
  if (!loaded) loaded = (async () => {
    const s = await readJson(file(), isSaved).catch(() => null);
    if (!s) return;
    const keepFrom = new Date(Date.now() - KEEP).toISOString();
    for (const it of s.items) if (it.r.received >= keepFrom) cache.set(`${it.box}|${it.r.id}`, it);
    for (const [k, c] of Object.entries(s.cover)) cover.set(k, c);
  })();
  return loaded;
}

let saving: Promise<void> | null = null, dirty = false;
function save() {
  dirty = true;
  if (saving) return;
  saving = (async () => {
    while (dirty) {
      dirty = false;
      const data: Saved = { v: 2, cover: Object.fromEntries(cover), items: [...cache.values()] };
      await writeJson(file(), data, 0o600).catch((e) => console.error("[remittance] save failed:", e instanceof Error ? e.message : e));
    }
  })().finally(() => { saving = null; });
}

// Statements sent as a link instead of an attachment (owner, 25 Oct 2026: NG Farah via PropertyTree "Creditor
// Statement" → CreditorStatement.pdf). Only these hosts are followed; the PDF text is added to the email's text.
const LINKED = /https:\/\/agent\.propertytree\.com\/external\/api\/attachments\?[^\s"<>]+/g;
const LINKED_MARK = "\n[linked PDF]\n";
const HAS_LINK = /https:\/\/agent\.propertytree\.com\/external\/api\/attachments\?/;

async function withLinks(r: Remit): Promise<Remit> {
  const urls = [...new Set((r.text.match(LINKED) ?? []).map((u) => u.replace(/&amp;/g, "&")))].slice(0, 3);
  if (!urls.length || r.text.includes(LINKED_MARK)) return r;
  let add = LINKED_MARK;
  for (const u of urls) {
    try {
      const res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
      const buf = Buffer.from(await res.arrayBuffer());
      if (res.ok && buf.length < 5_000_000 && buf.subarray(0, 4).toString() === "%PDF") add += (await pdfParse(buf)).text + "\n";
    } catch { /* link gone or not a PDF: the email text only */ }
  }
  r.text += add;
  return r;
}

/** Body + text of every PDF attachment (5 MB max each), and of a linked statement PDF. */
async function readOne(box: Box, m: Msg): Promise<Remit> {
  const hit = cache.get(ckey(box, m.id));
  if (hit && Date.now() - hit.at < KEEP) return hit.r;
  let text = m.body?.content ?? "", pdfErr = false;
  if (m.hasAttachments && (!GENERAL_BOXES.includes(box.address.toLowerCase()) || PAYMENT.test(`${m.subject ?? ""}\n${text}`))) {
    const list = await graph<{ value?: { id: string; name?: string; contentType?: string; size?: number }[] }>(
      box, `/messages/${m.id}/attachments?$select=id,name,contentType,size`,
    );
    for (const a of list.value ?? []) {
      const csv = /csv/i.test(a.contentType ?? "") || /\.csv$/i.test(a.name ?? "");
      if (!(csv || /pdf/i.test(a.contentType ?? "") || /\.pdf$/i.test(a.name ?? "")) || (a.size ?? 0) > 5_000_000) continue;
      let bytes = "";
      try {
        bytes = (await graph<{ contentBytes?: string }>(box, `/messages/${m.id}/attachments/${a.id}`)).contentBytes ?? "";
      } catch { pdfErr = true; continue; } // not downloaded (Graph busy): read again at the next lookup
      try {
        if (bytes) text += "\n" + (csv ? csvLines(csvDecode(Buffer.from(bytes, "base64"))) : (await pdfParse(Buffer.from(bytes, "base64"))).text);
      } catch { /* an unreadable PDF: body only */ }
    }
  }
  const r: Remit = {
    id: m.id, received: m.receivedDateTime, subject: m.subject ?? "",
    from: m.from?.emailAddress?.name || m.from?.emailAddress?.address || "", text, rv: READ_VER, ...(pdfErr ? { pdfErr } : {}),
  };
  await withLinks(r);
  cache.set(ckey(box, m.id), { at: Date.now(), box: box.address, r });
  return r;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString();
const SELECT = "$select=id,receivedDateTime,subject,from,hasAttachments,body&$top=100&$orderby=receivedDateTime desc";

async function listMessages(box: Box, filter: string, maxPages: number): Promise<Msg[]> {
  const out: Msg[] = [];
  let url: string | undefined = `/messages?$filter=${filter}&${SELECT}`;
  for (let page = 0; url && page < maxPages; page++) {
    const j: { value?: Msg[]; "@odata.nextLink"?: string } = await graph(box, url, { Prefer: 'outlook.body-content-type="text"' });
    out.push(...(j.value ?? []));
    url = j["@odata.nextLink"];
  }
  return out;
}

/** Read what is new in one mailbox since the last read (the last 7 days the first time). */
async function syncBox(box: Box, backfill: boolean): Promise<number> {
  const now = new Date().toISOString(), c = cover.get(box.address);
  const target = new Date(Date.parse(`${sydneyToday()}T00:00:00Z`) - DAYS * 86400000).toISOString();
  let fresh = 0;
  const read = async (filter: string) => {
    for (const m of await listMessages(box, filter, 60)) {
      if (cache.has(ckey(box, m.id))) continue;
      await readOne(box, m);
      fresh++;
    }
  };
  // new since the last read (10 min overlap); the whole span the first time
  await read(`receivedDateTime ge ${c ? new Date(Date.parse(c.until) - 10 * 60_000).toISOString() : target}`);
  let from = c ? c.from : target;
  // the pre-read also fills in older days up to DAYS back (once)
  if (backfill && c && c.from > target) { await read(`receivedDateTime ge ${target} and receivedDateTime lt ${c.from}`); from = target; }
  const keepFrom = new Date(Date.now() - KEEP).toISOString();
  cover.set(box.address, { from: from > keepFrom ? from : keepFrom, until: now });
  for (const [k, v] of cache) if (v.r.received < keepFrom) cache.delete(k);
  save();
  return fresh;
}

let syncing: Promise<void> | null = null;
/** Every mailbox up to now (callers share a running read). */
let lastSync = 0;
function syncAll(backfill = false): Promise<void> {
  if (!syncing) syncing = (async () => {
    await load();
    for (const box of boxes()) {
      try { await syncBox(box, backfill); } catch (err) { console.error(`[remittance] ${box.address}:`, err instanceof Error ? err.message : err); }
    }
    lastSync = Date.now();
  })().finally(() => { syncing = null; });
  return syncing;
}

let warmedDay = "";

/**
 * Pre-read (owner, 22 Oct 2026): once a day Mon–Fri from 08:00 Sydney — and after a start when a mailbox was never
 * read or not read back far enough — the last 7 days of every remittance mailbox (body and PDFs). Lookups then only
 * read what arrived since.
 */
export async function warmRemittances(force = false): Promise<number> {
  if (!remitConfigured()) return 0;
  await load();
  const day = new Date(`${sydneyToday()}T12:00:00Z`).getUTCDay(), h = sydneyHour(), weekday = day !== 0 && day !== 6;
  const target = new Date(Date.parse(`${sydneyToday()}T00:00:00Z`) - (DAYS - 1) * 86400000).toISOString();
  const cold = boxes().some((b) => !cover.has(b.address) || cover.get(b.address)!.from > target);
  if (!force && !cold && (!weekday || h < 8 || warmedDay === sydneyToday())) return 0;
  const before = cache.size;
  await syncAll(true);
  if (weekday && h >= 8) warmedDay = sydneyToday();
  console.log(`[remittance] pre-read: ${cache.size - before} new email(s), ${cache.size} kept`);
  return cache.size - before;
}

// says the invoice was paid (not an invoice being sent out, which also names one invoice)
const PAID = /marked as paid|has been paid|been paid|remittance|payment (advice|notification|confirmation)|paid by/i;
// an email about money paid to us (remittance, payment advice, creditor statement, direct credit / EFT notice)
// ("This invoice will be paid inline with…" in an approval email is not one — hence no bare "paid" / "payment")
const PAYMENT = /remittance|remitted|payment (advice|notification|confirmation|summary|received|has been made|made)|has been paid|been paid|marked as paid|paid by|creditor statement|statement of payments|direct credit|\bEFT\b|credited to your/i;
const NOT_PAYMENT = /approved for processing|will be paid/i;

export interface RemitHit { received: string; from: string; subject: string; inv: string[]; mailbox: string; items?: RemitItem[]; noAmount?: boolean; part?: { total: number; owing: number } }

function hitFor(box: string, r: Remit, l: { a: number; i?: string }): RemitHit | null {
  const all = `${r.subject}\n${r.text}`;
  const payment = PAYMENT.test(all) && !NOT_PAYMENT.test(all);
  // invoices that add up to exactly this payment count even when the total itself isn't written (Colliers, 13 Nov 2026:
  // the email body has no total, the CSV attachment has the invoice amounts)
  // the subject too: Strata Plus writes the plan only there ("Direct Credit Remittance Plan Number: 371") and glues it onto
  // the invoice in the PDF ("INV-41214371 14 Bona Vista Avenue"), TF 23 Nov 2026
  const st = `${r.subject}\n${r.text}`;
  const items0 = payment ? remitItems(st, l.a) : null;
  if (!hasAmount(r.text, l.a) && !items0) {
    // a "marked as Paid" notice with no amount (Coupa, owner 25 Oct 2026): only for the one invoice Xero suggests
    const one = PAID.test(all) ? invTokens(all) : [];
    return one.length === 1 && one[0] === l.i ? { received: r.received, from: r.from, subject: r.subject.slice(0, 120), inv: one, mailbox: box, noAmount: true } : null;
  }
  // only emails about a payment (26 Oct 2026: "Invoice approved for processing" for INV-184691 had the same $605.00
  // and OK'd the wrong invoice — the real remittance for plan 61388 named INV-184734)
  if (!payment) return null;
  // items: the invoices + amounts that add up to exactly this payment (for lines Xero has no suggestion for)
  const items = items0;
  const inv = [...new Set([...invTokens(st), ...(items ?? []).map((x) => x.inv)])];
  // one invoice, part paid: the bar writes a Discuss note for a person (owner, 27 Oct 2026)
  // ("LREN INV#INV-18463" is the payer's cut-off copy of INV-184633: a number that starts another one doesn't count)
  const whole = inv.filter((x) => !inv.some((y) => y !== x && y.startsWith(x)));
  const part = !items && whole.length === 1 ? partPay(r.text, l.a) : null;
  return inv.length ? { received: r.received, from: r.from, subject: r.subject.slice(0, 120), inv: inv.slice(0, 40), mailbox: box, ...(items ? { items: items.slice(0, 40) } : {}), ...(part ? { part } : {}) } : null;
}

/**
 * Remittances around a bank line's date (7 days before to 4 after — owner, 12 Nov 2026: Premium Strata's remittance
 * of 5 Nov paid on 10 Nov) that carry its amount, with the invoice numbers in
 * them — every mailbox. A wrong company's mailbox can't cause a wrong OK: Rec Auto OK needs the exact invoice number
 * Xero suggests in this company. `i` = the invoice Xero suggests (digits): a "Paid" notice with no amount counts only
 * for it. Answers from the saved emails; Graph is asked only for emails newer than the last read.
 */
export async function lookupRemittances(lines: { d: string; a: number; i?: string }[]): Promise<{ d: string; a: number; hits: RemitHit[] }[]> {
  // New emails since the last read are fetched first (at most once a minute) and waited for up to 25 seconds, so a
  // remittance that arrived this afternoon counts on the first run (owner, 27 Oct 2026: C.F. Strata's 4:19 pm
  // Surfside remittance was missed — the lookup answered from the morning's read). A running pre-read is never waited for.
  await load();
  if (!syncing && Date.now() - lastSync > 60_000) {
    const run = syncAll();
    await Promise.race([run, new Promise((ok) => setTimeout(ok, 25_000))]);
  }
  const out: { d: string; a: number; hits: RemitHit[] }[] = [];
  // a budget for reading emails again (13 Nov 2026: a lookup ran past Azure's 230 s and the bar got nothing): at most
  // 5 re-reads and none after 45 s — the rest is read by the next lookup; the answer always comes from what is saved
  const started = Date.now();
  let rereads = 0;
  const mayReread = () => rereads < 5 && Date.now() - started < 45_000;
  for (const l of lines.slice(0, 60)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.d) || !(l.a > 0)) { out.push({ ...l, hits: [] }); continue; }
    const lo = addDays(l.d, -7), hi = addDays(l.d, 5), hits: RemitHit[] = [];
    for (const v of [...cache.values()]) {
      if (v.r.received < lo || v.r.received > hi) continue;
      // a PDF that could not be downloaded last time: read the email again
      // or a payment email saved before CSV attachments were read (READ_VER)
      // (only an email that carries this line's amount, so a lookup re-reads a handful, not the whole week — 13 Nov 2026:
      // re-reading every saved payment email made the first lookup take minutes)
      if ((v.r.pdfErr || ((v.r.rv ?? 1) < READ_VER && (hasAmount(v.r.text, l.a) || !invTokens(v.r.text).length) && PAYMENT.test(`${v.r.subject}\n${v.r.text}`))) && mayReread()) {
        rereads++;
        const box = boxes().find((b) => b.address === v.box);
        // at most 15 s here (Graph may be slowing us down): a slower read finishes in the background for the next lookup
        const job = (async () => {
          try {
            if (!box) return;
            const m = await graph<Msg>(box, `/messages/${v.r.id}?$select=id,receivedDateTime,subject,from,hasAttachments,body`, { Prefer: 'outlook.body-content-type="text"' });
            const key = ckey(box, v.r.id), before = cache.get(key);
            cache.delete(key);
            try { v.r = await readOne(box, m); } catch { if (before) cache.set(key, before); }
            save();
          } catch { /* still unavailable: use what was read */ }
        })();
        await Promise.race([job, new Promise((ok) => setTimeout(ok, 15_000))]);
      }
      // saved before linked statements were read: read its link once now
      if (HAS_LINK.test(v.r.text) && !v.r.text.includes(LINKED_MARK) && mayReread()) { rereads++; await withLinks(v.r); save(); }
      const h = hitFor(v.box, v.r, l);
      if (h) hits.push(h);
    }
    out.push({ ...l, hits });
  }
  if (Date.now() - started > 20_000 || rereads) console.log(`[remittance] lookup ${lines.length} line(s): ${Date.now() - started} ms, ${rereads} re-read(s)`);
  return out;
}

/**
 * Saved emails whose sender or subject has `q` (read only; for checking why a remittance isn't found — owner, 13 Nov 2026,
 * Colliers): when, which mailbox, read version, the invoices read from it and the start of its text.
 */
export async function findSaved(q: string): Promise<{ received: string; mailbox: string; from: string; subject: string; rv: number; pdfErr: boolean; inv: string[]; text: string }[]> {
  await load();
  const n = q.trim().toLowerCase();
  if (n.length < 3) return [];
  return [...cache.values()]
    .filter((v) => `${v.r.from}\n${v.r.subject}`.toLowerCase().includes(n))
    .sort((a, b) => (a.r.received < b.r.received ? 1 : -1))
    .slice(0, 20)
    .map((v) => ({ received: v.r.received, mailbox: v.box, from: v.r.from, subject: v.r.subject.slice(0, 120), rv: v.r.rv ?? 1, pdfErr: !!v.r.pdfErr, inv: invTokens(v.r.text).slice(0, 20), text: v.r.text.replace(/\s+/g, " ").slice(0, 400) }));
}
