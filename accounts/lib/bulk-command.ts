import "server-only";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { xeroGet } from "./xero";
import { sydneyToday } from "./invoices";
import { ORG_NAMES, type OrgCode } from "./orgs";
import { validateRule, type RenameRule } from "./rename";
import { planRename, type RenameScope } from "./contacts-bulk";
import { validateOptions, type NewSiteOptions } from "./new-sites";
import { planSites } from "./sites-bulk";
import type { ChatTurn } from "./assistant";
import { planInvoiceNoticesWithStats } from "./invoice-notice";

// Bulk actions command box (owner, 14 Oct 2026: "ask in words, it finds; then run"). One box per company (SOR / TCCS /
// TPM / TF) in place of the New sites and Bulk rename forms. Claude READS Xero (repeating invoices, contacts) and
// PROPOSES one change set; it cannot write. The person sees the preview and presses Apply — the route re-checks
// everything against Xero then (lib/contacts-bulk.ts, lib/sites-bulk.ts), writes, logs and allows Undo.
// Changing repeating-invoice lines is not offered yet (owner: later) — finding them is.

const MODEL = "claude-opus-5";
const TTL = 30 * 60_000;

export type BulkProposal =
  | { id: string; user: string; org: OrgCode; at: number; kind: "rename"; rule: RenameRule; scope: RenameScope; rows: { id: string; before: string; after: string; status: string; note: string }[] }
  | { id: string; user: string; org: OrgCode; at: number; kind: "sites"; text: string; options: NewSiteOptions; rows: { id: string; before: string; after: string; status: string; note: string }[] }
  | { id: string; user: string; org: OrgCode; at: number; kind: "notice"; date: string; rows: { id: string; before: string; after: string; status: string; note: string }[] };

const proposals = new Map<string, BulkProposal>();
export function takeBulkProposal(id: string, user: string, org: OrgCode): BulkProposal | null {
  const p = proposals.get(id);
  if (!p || p.user !== user || p.org !== org || Date.now() - p.at > TTL) return null;
  return p;
}
export const dropBulkProposal = (id: string) => proposals.delete(id);

interface RepLine { Description?: string; UnitAmount?: number; Quantity?: number; ItemCode?: string; AccountCode?: string }
interface RepTemplate {
  RepeatingInvoiceID: string; Status?: string; Type?: string; Reference?: string; Contact?: { Name?: string; ContactID?: string };
  Schedule?: { NextScheduledDateString?: string }; LineItems?: RepLine[];
}

const cache = new Map<string, { at: number; list: RepTemplate[] }>();
async function repeating(org: OrgCode): Promise<RepTemplate[]> {
  const c = cache.get(org);
  if (c && Date.now() - c.at < 5 * 60_000) return c.list;
  const d = await xeroGet<{ RepeatingInvoices?: RepTemplate[] }>(org, "/RepeatingInvoices");
  const list = (d.RepeatingInvoices ?? []).filter((t) => t.Status !== "DELETED" && (t.Type ?? "ACCREC") === "ACCREC");
  cache.set(org, { at: Date.now(), list });
  return list;
}

function tools(org: OrgCode, holder: { proposal: BulkProposal | null }, user: string) {
  const store = (p: BulkProposal) => { holder.proposal = p; proposals.set(p.id, p); };
  return [
    betaZodTool({
      name: "find_repeating",
      description:
        "Search this company's live sales repeating invoices (read only). Filters combine. description_regex is a case-insensitive " +
        "JavaScript regex run on each line's description (e.g. \"twice a week|\\\\d\\\\s*times? (a|per) week\"). Returns matching lines " +
        "(contact, reference, line text) and, with count_only, just the counts per distinct matched text.",
      inputSchema: z.object({
        description_regex: z.string().max(300).optional(),
        contact_contains: z.string().optional(),
        reference_contains: z.string().optional(),
        count_only: z.boolean().default(false),
        limit: z.number().int().min(1).max(200).default(60),
      }),
      run: async (i) => {
        let re: RegExp | null = null;
        if (i.description_regex) {
          try { re = new RegExp(i.description_regex, "i"); } catch { return JSON.stringify({ error: "Bad regex" }); }
        }
        const counts = new Map<string, number>();
        const hits: { contact: string; reference: string; line: string; matched: string }[] = [];
        let templates = 0;
        for (const t of await repeating(org)) {
          if (i.contact_contains && !(t.Contact?.Name ?? "").toLowerCase().includes(i.contact_contains.toLowerCase())) continue;
          if (i.reference_contains && !(t.Reference ?? "").toLowerCase().includes(i.reference_contains.toLowerCase())) continue;
          let any = false;
          for (const l of t.LineItems ?? []) {
            const d = l.Description ?? "";
            const m = re ? re.exec(d) : null;
            if (re && !m) continue;
            any = true;
            const k = (m?.[0] ?? "").replace(/\s+/g, " ").trim().toLowerCase();
            if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
            if (!i.count_only && hits.length < i.limit) hits.push({ contact: t.Contact?.Name ?? "", reference: t.Reference ?? "", line: d.replace(/\n/g, " | ").slice(0, 200), matched: m?.[0] ?? "" });
          }
          if (any || !re) templates++;
        }
        return JSON.stringify({
          repeatingInvoices: templates,
          lines: [...counts.values()].reduce((a, b) => a + b, 0),
          byText: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 80),
          ...(i.count_only ? {} : { hits, more: hits.length >= i.limit }),
        });
      },
    }),
    betaZodTool({
      name: "find_contacts",
      description: "This company's contacts by name, email or number (id, name, status).",
      inputSchema: z.object({ search: z.string().min(2) }),
      run: async (i) => {
        const d = await xeroGet<{ Contacts?: { ContactID: string; Name?: string; ContactStatus?: string }[] }>(org, "/Contacts", {
          searchTerm: i.search.slice(0, 100), summaryOnly: "true", page: "1",
        });
        return JSON.stringify((d.Contacts ?? []).slice(0, 40).map((c) => ({ id: c.ContactID, name: c.Name, status: c.ContactStatus })));
      },
    }),
    betaZodTool({
      name: "propose_rename_contacts",
      description:
        "Prepare a bulk rename of contact names (nothing is written). match: startsWith | contains | endsWith; replace may be empty " +
        "(= remove). scope: repeating = only contacts on repeating invoices (default), all = every contact. Replaces any earlier proposal.",
      inputSchema: z.object({
        match: z.enum(["startsWith", "contains", "endsWith"]),
        find: z.string().min(1).max(100),
        replace: z.string().max(100),
        scope: z.enum(["repeating", "all"]).default("repeating"),
      }),
      run: async (i) => {
        const v = validateRule({ match: i.match, find: i.find, replace: i.replace });
        if ("error" in v) return JSON.stringify(v);
        const plan = await planRename(org, v.rule, i.scope);
        const rows = plan.map((p) => ({ id: p.contactId, before: p.before, after: p.after, status: p.status, note: p.note }));
        const p: BulkProposal = { id: holder.proposal?.id ?? randomUUID(), user, org, at: Date.now(), kind: "rename", rule: v.rule, scope: i.scope, rows };
        store(p);
        return JSON.stringify({ proposalId: p.id, ok: rows.filter((r) => r.status === "ok").length, notOk: rows.filter((r) => r.status !== "ok").map((r) => `${r.before}: ${r.status} ${r.note}`).slice(0, 20) });
      },
    }),
    betaZodTool({
      name: "propose_new_sites",
      description:
        "Prepare new sites: each gets a new contact + a monthly repeating invoice (nothing is written). text = one block per site, " +
        "blank line between: contact name, then schedule lines with the amount as week/month (e.g. \"Weekly cleaning Mon 150/650\" — the " +
        "month is charged) or \"Monthly 40.00\", optional extras like \"Sanitary bin x1 - 19.00\". Options: email for invoices, first " +
        "invoice date, due days after, discount %, reference (default \"[Month Year]\"), status. Replaces any earlier proposal.",
      inputSchema: z.object({
        text: z.string().min(3).max(50_000),
        email: z.string(),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dueDays: z.number().int().min(0).max(120).default(15),
        discountRate: z.number().min(0).max(100).default(0),
        reference: z.string().default("[Month Year]"),
        status: z.enum(["approve", "approveForSending", "draft"]).default("approve"),
      }),
      run: async (i) => {
        const o = validateOptions({
          email: i.email, startDate: i.startDate, dueDays: i.dueDays, discountRate: i.discountRate, reference: i.reference,
          approveForSending: i.status === "approveForSending", draft: i.status === "draft",
        });
        if ("error" in o) return JSON.stringify(o);
        const plan = await planSites(org, i.text);
        const rows = plan.map((s) => ({
          id: s.name, before: "(new)", after: `${s.name} — ${s.lines.length} line(s), $${s.monthly.toFixed(2)}/month`, status: s.status, note: s.note,
        }));
        const p: BulkProposal = { id: holder.proposal?.id ?? randomUUID(), user, org, at: Date.now(), kind: "sites", text: i.text, options: o.options, rows };
        store(p);
        return JSON.stringify({ proposalId: p.id, ok: rows.filter((r) => r.status === "ok").length, notOk: rows.filter((r) => r.status !== "ok").map((r) => `${r.id}: ${r.status} ${r.note}`) });
      },
    }),
    betaZodTool({
      name: "propose_invoice_notices",
      description:
        "Prepare adding the price increase NOTICE to invoices (nothing is written). For every invoice dated `date` that was made by a " +
        "repeating invoice set to Approve or Save as Draft (not Approve for Sending) whose template has a /4, /3 or /43 PRICE INCREASE " +
        "NOTICE line, the same line is put on top of the invoice. Skipped: invoices that already have a NOTICE, were sent, or have a " +
        "payment/credit. Replaces any earlier proposal.",
      inputSchema: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-11-30") }),
      run: async (i) => {
        const { rows: plan, stats } = await planInvoiceNoticesWithStats(org, i.date);
        const rows = plan.map((r) => ({ id: r.id, before: r.before, after: r.after, status: r.status, note: r.note }));
        const p: BulkProposal = { id: holder.proposal?.id ?? randomUUID(), user, org, at: Date.now(), kind: "notice", date: i.date, rows };
        store(p);
        const by = (st: string) => rows.filter((r) => r.status === st).length;
        return JSON.stringify({ proposalId: p.id, ok: by("ok"), alreadyHasNotice: by("already"), sent: by("sent"), paid: by("paid"), read: stats });
      },
    }),
  ];
}

function system(org: OrgCode): string {
  return [
    `You carry out bulk requests for ${ORG_NAMES[org]} (${org}) in Xero, written by office staff in Korean or English.`,
    `Today in Sydney is ${sydneyToday()}.`,
    "Tools: find_repeating / find_contacts READ Xero. propose_rename_contacts and propose_new_sites PREPARE a change for the person to " +
      "review — nothing is written until they press Apply on the preview (each propose call replaces the previous one).",
    "What can be changed today: contact names (bulk rename), new sites (contact + repeating invoice) and the price increase NOTICE on " +
      "invoices made by Approve / Draft repeating invoices (propose_invoice_notices — e.g. 'put the notice on the 30 Nov invoices'). Editing the lines of existing " +
      "repeating invoices (e.g. changing description wording) is NOT available yet — for such requests, use find_repeating to find and " +
      "count every variant precisely (count_only first, then examples), report them clearly, and say the change itself is not switched on yet.",
    "Never say something is done; say what will change when they press Apply. If something is unclear (e.g. which email or first " +
      "invoice date for new sites), ask before proposing.",
    "Reply in the person's language, short: what you found and what the proposal does. Plain text, '- ' bullets, no tables.",
  ].join("\n");
}

const client = new Anthropic();

export async function runBulkCommand(org: OrgCode, user: string, history: ChatTurn[], request: string) {
  const holder: { proposal: BulkProposal | null } = { proposal: null };
  const runner = client.beta.messages.toolRunner({
    model: MODEL,
    max_tokens: 16000,
    max_iterations: 12,
    cache_control: { type: "ephemeral" },
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: system(org),
    tools: tools(org, holder, user),
    messages: [...history.map((t) => ({ role: t.role, content: t.text })), { role: "user" as const, content: request }],
  });
  for await (const _ of runner) { /* tool loop */ }
  const final = await runner.done();
  if (final.stop_reason === "refusal") return { answer: "Sorry — I can't help with that request.", proposal: null };
  const answer = final.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
  const p = holder.proposal;
  return { answer: answer || "No answer.", proposal: p ? { id: p.id, kind: p.kind, rows: p.rows } : null };
}
