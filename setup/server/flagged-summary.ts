import express, { type Express } from "express";
import { createHash } from "crypto";

// POST /apps/api/flagged-summary — the OUTLOOK bar's Flagged Summary on staff PCs (owner, 16 Oct 2026).
// Staff PCs no longer get a config.json with AI keys (the old SharePoint folder is gone), so the bar sends one
// flagged email here and ix summarises it with the server's ANTHROPIC_API_KEY. /apps is outside the Azure sign-in,
// so the caller proves who they are with the Microsoft Graph token the bar already has for reading mail: ix asks
// Graph /me and accepts company mailboxes only. Nothing is stored; the email text is sent to Claude and dropped.

const DOMAINS = ["timelesscommercial.com.au", "teamforce.net.au"];
const MODEL = "claude-haiku-4-5-20251001"; // same model the bar used with its own key
const LIMIT = 400; // summaries per person per hour

const who = new Map<string, { email: string; until: number }>();
const hits = new Map<string, number[]>();

/** The signed-in mailbox for a Graph token, if it belongs to the company; null otherwise. */
export async function staffEmail(authHeader: string | undefined, fetchFn: typeof fetch = fetch): Promise<string | null> {
  const token = /^Bearer\s+(\S+)$/i.exec(authHeader ?? "")?.[1];
  if (!token) return null;
  const key = createHash("sha256").update(token).digest("hex"); // never keep the token itself
  const hit = who.get(key);
  if (hit && hit.until > Date.now()) return hit.email;
  const r = await fetchFn("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const me = (await r.json()) as { mail?: string; userPrincipalName?: string };
  const email = String(me.mail || me.userPrincipalName || "").toLowerCase();
  if (!DOMAINS.some((d) => email.endsWith("@" + d))) return null;
  who.set(key, { email, until: Date.now() + 10 * 60_000 });
  return email;
}

const SYSTEM = `You are the assistant to Brian, who runs a cleaning and gardening business (Timeless) in Australia.
The email below was FLAGGED by Brian as unfinished business. Summarise it VERY briefly so he instantly recalls it and what is still outstanding.

Rules:
- Be very concise (about half the length of a normal summary).
- 1-2 short bullets only, each on its own line starting with "- ", max 12 words each. Fragments, not sentences.
- Keep names, unit/room numbers, SP numbers, amounts and dates exactly as written.
- Then one action line: the single next step to finish this.
- Give the summary in BOTH English and Korean.
- Output EXACTLY this structure, nothing else (no headings, no preamble):
EN:
- <bullet>
ACTION: <next step>
KO:
- <불릿>
조치: <다음 할 일>`;

/** "EN: … KO: …" → { en, ko } (as the bar's own ai.js did). */
export function splitSummary(out: string): { en: string; ko: string } {
  const enM = out.match(/EN\s*:\s*([\s\S]*?)(?:\n\s*KO\s*:|$)/i);
  const koM = out.match(/KO\s*:\s*([\s\S]*)$/i);
  const en = (enM ? enM[1] : out).trim();
  const ko = (koM ? koM[1] : "").trim();
  return { en, ko: ko || en };
}

export function registerFlaggedSummary(app: Express) {
  app.post("/apps/api/flagged-summary", express.json({ limit: "64kb" }), async (req, res) => {
    try {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (!apiKey) return res.status(503).json({ error: "AI is not set up on ix" });
      const email = await staffEmail(req.headers.authorization);
      if (!email) return res.status(401).json({ error: "Sign in to the OUTLOOK bar with your company email" });
      const now = Date.now();
      const times = (hits.get(email) ?? []).filter((t) => now - t < 3600_000);
      times.push(now);
      hits.set(email, times);
      if (times.length > LIMIT) return res.status(429).json({ error: "Too many summaries — try again in an hour" });

      const b = (req.body ?? {}) as { fromName?: unknown; subject?: unknown; received?: unknown; text?: unknown };
      const s = (v: unknown, n: number) => String(v ?? "").slice(0, n);
      const user = `From: ${s(b.fromName, 200)}\nSubject: ${s(b.subject, 500)}\nReceived: ${s(b.received, 100)}\n\n${s(b.text, 12000)}`;
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: MODEL, max_tokens: 500, system: SYSTEM, messages: [{ role: "user", content: user }] }),
      });
      const data = (await r.json()) as { content?: { type: string; text?: string }[]; error?: { message?: string } };
      if (!r.ok) return res.status(502).json({ error: `Claude ${r.status}: ${data?.error?.message || "API error"}` });
      const out = (data.content ?? []).filter((x) => x.type === "text").map((x) => x.text ?? "").join("").trim();
      res.json(splitSummary(out));
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}
