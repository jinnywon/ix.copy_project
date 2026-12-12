import express, { type Express } from "express";
import { createHmac, timingSafeEqual } from "crypto";

// GET /apps/api/remittance-lookup — Rec Auto OK's remittance check for the XERO bar (owner, 25 Oct 2026). /apps is
// outside the Azure sign-in, and the bar can't carry the ix sign-in into Xero, so it sends the key the signed-in page
// /accounts/bar-key gave it (X-Bar-Key). A valid key → the request goes to the Accounts app's read-only
// /accounts/api/remittance/lookup inside this container, as that staff member. Same signing as accounts/lib/bar-key.ts.

type Env = Record<string, string | undefined>;
const DOMAINS = ["timelesscommercial.com.au", "teamforce.net.au", "timelesscleaning.com.au"];
const LIMIT = 300; // lookups per person per hour
const hits = new Map<string, number[]>();
const diags: { at: string; by: string; w: string; a: number; items: unknown[]; html: string }[] = [];

function signingKey(env: Env): Buffer | null {
  const s = env.BAR_KEY_SECRET || env.REMIT_CLIENT_SECRET || env.SESSION_SECRET || "";
  return s ? createHmac("sha256", s).update("xbar-key-v1").digest() : null;
}

/** The staff email in a valid, unexpired key; null otherwise. */
export function verifyBarKey(token: string, now = Date.now(), env: Env = process.env): string | null {
  const k = signingKey(env), m = /^([A-Za-z0-9_-]+)\.(\d{10,16})\.([A-Za-z0-9_-]+)$/.exec((token || "").trim());
  if (!k || !m || Number(m[2]) < now) return null;
  const want = Buffer.from(createHmac("sha256", k).update(`${m[1]}.${m[2]}`).digest("base64url")), got = Buffer.from(m[3]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const email = Buffer.from(m[1], "base64url").toString();
  return DOMAINS.some((d) => email.endsWith("@" + d)) ? email : null;
}

// The bar may call from the Xero page itself (older loaders have no Tampermonkey requests): allow Xero's origin.
const cors = (res: import("express").Response) => {
  res.setHeader("Access-Control-Allow-Origin", "https://go.xero.com");
  res.setHeader("Access-Control-Allow-Headers", "X-Bar-Key");
  res.setHeader("Access-Control-Allow-Methods", "GET");
  res.setHeader("Vary", "Origin");
};

// CommBiz lines for Rec Auto OK (owner, 27 Oct 2026; accounts/lib/bank-lines.ts). Saving needs a staff key — a saved
// line can make Rec Auto OK press OK, so no anonymous writes. Lookups without a key get only amounts and the
// invoice / SP numbers (no payer text), like remittance lookups.
function rateOk(who: string): boolean {
  const now = Date.now(), times = (hits.get(who) ?? []).filter((t) => now - t < 3600_000);
  times.push(now);
  hits.set(who, times);
  return times.length <= LIMIT;
}

function registerBankLines(app: Express) {
  const upstream = () => (process.env.ACCOUNTS_UPSTREAM || "").replace(/\/+$/, "");
  app.post("/apps/api/bank-lines", express.json({ limit: "2mb" }), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    if (!email) return res.status(401).json({ error: "No ix key on this PC — open any ix page once, then reload CommBiz" });
    if (!rateOk(email)) return res.status(429).json({ error: "Too many uploads — try again in an hour" });
    const up = upstream();
    if (!up) return res.status(503).json({ error: "Accounts is not running" });
    try {
      const r = await fetch(`${up}/accounts/api/bank-lines`, {
        method: "POST",
        // Accounts only takes writes from its own origin (proxy.ts): this call comes from inside the container
        headers: { "Content-Type": "application/json", "X-MS-CLIENT-PRINCIPAL-NAME": email, Origin: up },
        body: JSON.stringify({ lines: Array.isArray(req.body?.lines) ? req.body.lines : [] }),
        signal: AbortSignal.timeout(60_000),
      });
      res.status(r.status).type("application/json").send(await r.text());
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
  // the saved lines, newest first — for a key holder outside the Azure sign-in (owner, 28 Oct 2026: so Claude can
  // check uploads with a staff key kept as a secret in its environment). Key required, read only.
  app.get("/apps/api/bank-lines-list", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    if (!email) return res.status(401).json({ error: "Key required" });
    if (!rateOk(email)) return res.status(429).json({ error: "Too many lookups — try again in an hour" });
    const up = upstream();
    if (!up) return res.status(503).json({ error: "Accounts is not running" });
    try {
      const r = await fetch(`${up}/accounts/api/bank-lines`, { headers: { "X-MS-CLIENT-PRINCIPAL-NAME": email }, signal: AbortSignal.timeout(60_000) });
      res.status(r.status).type("application/json").send(await r.text());
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
  // Rec Auto OK's "not found" snapshots of Xero's Find & Match list (owner, 3 Nov 2026), so the matching can be fixed
  // without a screen share. Staff key required; the last 20 kept in memory only (gone on restart), read with a key.
  app.post("/apps/api/rec-diag", express.json({ limit: "200kb" }), (req, res) => {
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    if (!email) return res.status(401).json({ error: "Key required" });
    if (!rateOk(email)) return res.status(429).json({ error: "Too many" });
    const b = req.body ?? {};
    diags.push({ at: new Date().toISOString(), by: email, w: String(b.w ?? "").slice(0, 300), a: Number(b.a) || 0,
      items: Array.isArray(b.items) ? b.items.slice(0, 10) : [], html: String(b.html ?? "").slice(0, 60000) });
    while (diags.length > 20) diags.shift();
    res.json({ ok: true });
  });
  app.get("/apps/api/rec-diag", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!verifyBarKey(String(req.get("x-bar-key") || ""))) return res.status(401).json({ error: "Key required" });
    res.json({ diags });
  });
  app.options("/apps/api/bank-lines-lookup", (_req, res) => { cors(res); res.setHeader("Access-Control-Max-Age", "86400"); res.sendStatus(204); });
  app.get("/apps/api/bank-lines-lookup", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    if (!rateOk(email || `anon:${req.ip}`)) return res.status(429).json({ error: "Too many lookups — try again in an hour" });
    const up = upstream();
    if (!up) return res.status(503).json({ error: "Accounts is not running" });
    try {
      const r = await fetch(`${up}/accounts/api/bank-lines/lookup?lines=${encodeURIComponent(String(req.query.lines ?? "[]"))}`, {
        headers: { "X-MS-CLIENT-PRINCIPAL-NAME": email || "xero-bar@ix.internal" },
        signal: AbortSignal.timeout(60_000),
      });
      const text = await r.text();
      if (email || !r.ok) return res.status(r.status).type("application/json").send(text);
      const j = JSON.parse(text) as { results?: { hits?: Record<string, unknown>[] }[] };
      for (const x of j.results ?? []) for (const h of x.hits ?? []) h.text = "";
      res.status(200).json(j);
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}

export function registerBarKey(app: Express) {
  registerBankLines(app);
  app.options("/apps/api/remittance-lookup", (_req, res) => { cors(res); res.setHeader("Access-Control-Max-Age", "86400"); res.sendStatus(204); });
  app.get("/apps/api/remittance-lookup", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    // No key (owner, 25 Oct 2026: it must work on every PC without a sign-in): the answer keeps only invoice numbers
    // and amounts — no sender, subject or mailbox — and the caller must already know the date and the exact amount.
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    const who = email || `anon:${req.ip}`;
    const now = Date.now(), times = (hits.get(who) ?? []).filter((t) => now - t < 3600_000);
    times.push(now);
    hits.set(who, times);
    if (times.length > LIMIT) return res.status(429).json({ error: "Too many lookups — try again in an hour" });
    const upstream = (process.env.ACCOUNTS_UPSTREAM || "").replace(/\/+$/, "");
    if (!upstream) return res.status(503).json({ error: "Accounts is not running" });
    try {
      const r = await fetch(`${upstream}/accounts/api/remittance/lookup?lines=${encodeURIComponent(String(req.query.lines ?? "[]"))}`, {
        // a checked key's email, else a fixed name; Azure strips any client-sent copy of this header at the front
        headers: { "X-MS-CLIENT-PRINCIPAL-NAME": email || "xero-bar@ix.internal" },
        signal: AbortSignal.timeout(120_000),
      });
      const text = await r.text();
      if (email || !r.ok) return res.status(r.status).type("application/json").send(text);
      const j = JSON.parse(text) as { results?: { hits?: Record<string, unknown>[] }[] };
      for (const x of j.results ?? []) for (const h of x.hits ?? []) { h.from = "remittance email"; h.subject = ""; h.mailbox = ""; h.received = ""; }
      res.status(200).json(j);
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  // GET /apps/api/invoice-check?org=&inv=&a=&d=&name= — Rec Auto OK (owner, 10 Nov 2026): when Xero's suggestion shows no
  // invoice number, is the invoice the bank text names the suggested one? (accounts/lib/invoice-check.ts) Read only.
  // Without a key the answer is only { match } — no contact name or amounts — and the caller must already know the
  // invoice number, exact amount, date and contact.
  app.options("/apps/api/invoice-check", (_req, res) => { cors(res); res.setHeader("Access-Control-Max-Age", "86400"); res.sendStatus(204); });
  app.get("/apps/api/invoice-check", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    if (!rateOk(email || `inv:${req.ip}`)) return res.status(429).json({ error: "Too many checks — try again in an hour" });
    const upstream = (process.env.ACCOUNTS_UPSTREAM || "").replace(/\/+$/, "");
    if (!upstream) return res.status(503).json({ error: "Accounts is not running" });
    try {
      const q = new URLSearchParams();
      for (const k of ["org", "inv", "a", "d", "name"]) q.set(k, String(req.query[k] ?? "").slice(0, 300));
      const r = await fetch(`${upstream}/accounts/api/invoice-check?${q}`, { headers: { "X-MS-CLIENT-PRINCIPAL-NAME": email || "xero-bar@ix.internal" }, signal: AbortSignal.timeout(60_000) });
      const text = await r.text();
      if (email || !r.ok) return res.status(r.status).type("application/json").send(text);
      const j = JSON.parse(text) as { match?: boolean };
      res.status(200).json({ match: !!j.match, why: j.match ? "invoice = suggestion" : "not confirmed" });
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  // GET /apps/api/payment-draft?org=&contact= — the bar's "Payment Draft" (owner, 27 Oct 2026). Works without the key
  // too (owner: no extra steps on staff PCs): the caller must give the contact's Xero ID, which only someone looking at
  // that contact in Xero has; anonymous callers are limited to 60 an hour.
  app.options("/apps/api/payment-draft", (_req, res) => { cors(res); res.setHeader("Access-Control-Max-Age", "86400"); res.sendStatus(204); });
  app.get("/apps/api/payment-draft", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    if (!email) {
      const who = `draft:${req.ip}`, now = Date.now(), times = (hits.get(who) ?? []).filter((t) => now - t < 3600_000);
      times.push(now);
      hits.set(who, times);
      if (times.length > 60) return res.status(429).json({ error: "Too many drafts — try again in an hour" });
    }
    const upstream = (process.env.ACCOUNTS_UPSTREAM || "").replace(/\/+$/, "");
    if (!upstream) return res.status(503).json({ error: "Accounts is not running" });
    try {
      const q = new URLSearchParams({ org: String(req.query.org ?? ""), contact: String(req.query.contact ?? "") });
      const r = await fetch(`${upstream}/accounts/api/payment-draft?${q}`, { headers: { "X-MS-CLIENT-PRINCIPAL-NAME": email || "xero-bar@ix.internal" }, signal: AbortSignal.timeout(60_000) });
      res.status(r.status).type("application/json").send(await r.text());
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  // POST /apps/api/custom-open { org, lines } — the bar's Custom button (owner, 18 Nov 2026). Same read as
  // accounts/app/api/custom-open: each pasted contact name → that org's repeating invoice. Works without a key
  // (the caller already has the names); anonymous callers are limited to 60 an hour.
  app.options("/apps/api/custom-open", (_req, res) => {
    cors(res);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "X-Bar-Key, Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
    res.sendStatus(204);
  });
  app.post("/apps/api/custom-open", express.json({ limit: "256kb" }), async (req, res) => {
    cors(res);
    res.setHeader("Access-Control-Allow-Headers", "X-Bar-Key, Content-Type");
    res.setHeader("Cache-Control", "no-store");
    const email = verifyBarKey(String(req.get("x-bar-key") || ""));
    if (!email) {
      const who = `custom:${req.ip}`, now = Date.now(), times = (hits.get(who) ?? []).filter((t) => now - t < 3600_000);
      times.push(now);
      hits.set(who, times);
      if (times.length > 60) return res.status(429).json({ error: "Too many lookups — try again in an hour" });
    } else if (!rateOk(email)) {
      return res.status(429).json({ error: "Too many lookups — try again in an hour" });
    }
    const upstream = (process.env.ACCOUNTS_UPSTREAM || "").replace(/\/+$/, "");
    if (!upstream) return res.status(503).json({ error: "Accounts is not running" });
    try {
      const r = await fetch(`${upstream}/accounts/api/custom-open`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-MS-CLIENT-PRINCIPAL-NAME": email || "xero-bar@ix.internal" },
        body: JSON.stringify({ org: req.body?.org ?? "", lines: Array.isArray(req.body?.lines) ? req.body.lines : [] }),
        signal: AbortSignal.timeout(120_000),
      });
      res.status(r.status).type("application/json").send(await r.text());
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}
