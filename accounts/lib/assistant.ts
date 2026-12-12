import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { ORG_CODES, ORG_NAMES, orgCredentials, type OrgCode } from "./orgs";
import { payrollGet, xeroGet } from "./xero";
import { ageByContact, sydneyToday, type InvoiceQuery } from "./invoices";
import { loadInvoiceRows } from "./queries";
import { flattenPnl, toDetail, type XeroInvoiceDetail, type XeroReport } from "./reports";
import { toPayRun, type XeroPayRun } from "./payroll";
import { planRename } from "./contacts-bulk";
import { monthSales, pool, recentMonths } from "./sales";
import { repeatingSales } from "./repeating-sales";
import type { User } from "./identity";

// "Ask AI": Claude answers staff questions by calling the same read functions the screens use.
// It NEVER writes to Xero. For bulk changes it can only prepare a proposal; the person then reviews
// the preview in the Bulk actions tab and presses the confirm button there (same flow as manual use).

const MODEL = "claude-opus-5";
const MAX_ROWS = 50;

export interface RenameProposal {
  kind: "rename-contacts";
  org: OrgCode;
  scope: "repeating" | "all";
  rule: { match: "startsWith" | "contains" | "endsWith"; find: string; replace: string };
  ready: number;
  blocked: number;
}

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

const orgEnum = z.enum(ORG_CODES).describe("Organisation code. Omit to use the one selected on screen.");
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
const round2 = (n: number) => Math.round(n * 100) / 100;
const json = (v: unknown) => JSON.stringify(v);

function tools(currentOrg: OrgCode, user: User, proposals: RenameProposal[]) {
  const pick = (org?: OrgCode): OrgCode => {
    const o = org ?? currentOrg;
    if (!orgCredentials(o)) throw new Error(`${o} is not configured`);
    return o;
  };

  const list = [
    betaZodTool({
      name: "list_invoices",
      description:
        "List invoices (sales = ACCREC, bills = ACCPAY) with filters. Returns totals for ALL matches plus up to `limit` rows. " +
        "Status AUTHORISED means awaiting payment. Use sort_by to get e.g. the biggest or oldest.",
      inputSchema: z.object({
        org: orgEnum.optional(),
        type: z.enum(["ACCREC", "ACCPAY"]).default("ACCREC"),
        statuses: z.array(z.enum(["DRAFT", "SUBMITTED", "AUTHORISED", "PAID", "VOIDED"])).default(["AUTHORISED"]),
        contact_contains: z.string().optional().describe("Case-insensitive text the contact name must contain"),
        date_from: dateStr.optional().describe("Invoice date from"),
        date_to: dateStr.optional().describe("Invoice date to"),
        overdue_only: z.boolean().default(false),
        sort_by: z.enum(["dueDate", "date", "amountDue", "total", "daysOverdue"]).default("dueDate"),
        descending: z.boolean().default(false),
        limit: z.number().int().min(1).max(MAX_ROWS).default(20),
      }),
      run: async (i) => {
        const org = pick(i.org);
        const q: InvoiceQuery = {
          statuses: i.statuses, type: i.type, contactId: "",
          dateFrom: i.date_from ?? "", dateTo: i.date_to ?? "", overdueOnly: i.overdue_only,
        };
        const { rows, hasMore, today } = await loadInvoiceRows(org, q);
        const term = i.contact_contains?.toLowerCase();
        const matched = term ? rows.filter((r) => r.contact.toLowerCase().includes(term)) : rows;
        const sign = i.descending ? -1 : 1;
        matched.sort((a, b) => {
          const x = a[i.sort_by], y = b[i.sort_by];
          return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sign;
        });
        return json({
          org, today, matches: matched.length, truncated_at_5000: hasMore,
          total_amount_due: round2(matched.reduce((s, r) => s + r.amountDue, 0)),
          rows: matched.slice(0, i.limit).map((r) => ({
            number: r.number, contact: r.contact, reference: r.reference, status: r.status,
            date: r.date, due: r.dueDate, total: r.total, amount_due: r.amountDue, days_overdue: r.daysOverdue,
          })),
        });
      },
    }),

    betaZodTool({
      name: "aged_by_contact",
      description:
        "Aged receivables (ACCREC) or payables (ACCPAY) grouped by contact, from unpaid invoices. " +
        "Buckets are days past due. Sorted by overdue amount, largest first.",
      inputSchema: z.object({
        org: orgEnum.optional(),
        type: z.enum(["ACCREC", "ACCPAY"]).default("ACCREC"),
        contact_contains: z.string().optional(),
        limit: z.number().int().min(1).max(MAX_ROWS).default(15),
      }),
      run: async (i) => {
        const org = pick(i.org);
        const { rows, today } = await loadInvoiceRows(org, {
          statuses: ["AUTHORISED"], type: i.type, contactId: "", dateFrom: "", dateTo: "", overdueOnly: false,
        });
        const { contacts, totals } = ageByContact(rows);
        const term = i.contact_contains?.toLowerCase();
        const matched = term ? contacts.filter((c) => c.contact.toLowerCase().includes(term)) : contacts;
        return json({ org, today, org_totals: totals, contacts_owing: matched.length, top: matched.slice(0, i.limit) });
      },
    }),

    betaZodTool({
      name: "search_contacts",
      description: "Find Xero contacts by name, email or account number (first 50 matches).",
      inputSchema: z.object({ org: orgEnum.optional(), query: z.string().min(2).max(100) }),
      run: async (i) => {
        const org = pick(i.org);
        const data = await xeroGet<{ Contacts?: { ContactID: string; Name?: string; EmailAddress?: string; IsCustomer?: boolean; IsSupplier?: boolean }[] }>(
          org, "/Contacts", { searchTerm: i.query, summaryOnly: "true", page: "1", pageSize: "50" },
        );
        return json({
          org,
          contacts: (data.Contacts ?? []).map((c) => ({
            name: c.Name, email: c.EmailAddress, customer: c.IsCustomer, supplier: c.IsSupplier,
          })),
        });
      },
    }),

    betaZodTool({
      name: "get_invoice",
      description: "One invoice by its number (e.g. INV-12345): status, amounts, line items, payments and credit notes.",
      inputSchema: z.object({ org: orgEnum.optional(), invoice_number: z.string().min(1).max(50) }),
      run: async (i) => {
        const org = pick(i.org);
        const data = await xeroGet<{ Invoices?: XeroInvoiceDetail[] }>(org, "/Invoices", { InvoiceNumbers: i.invoice_number });
        const inv = data.Invoices?.[0];
        if (!inv) return json({ org, found: false });
        const { id: _id, contactId: _c, ...detail } = toDetail(inv);
        return json({ org, found: true, invoice: detail });
      },
    }),

    betaZodTool({
      name: "profit_and_loss",
      description: "Profit & Loss report for a period (accrual basis, as Xero shows it). Australian FY runs 1 July – 30 June.",
      inputSchema: z.object({ org: orgEnum.optional(), from: dateStr, to: dateStr }),
      run: async (i) => {
        const org = pick(i.org);
        const data = await xeroGet<{ Reports?: XeroReport[] }>(org, "/Reports/ProfitAndLoss", { fromDate: i.from, toDate: i.to });
        return json({ org, from: i.from, to: i.to, lines: flattenPnl(data.Reports?.[0] ?? {}) });
      },
    }),
  ];

  // Monthly sales figures: the Monthly sales list only (lib/identity.ts).
  const salesTool = betaZodTool({
      name: "monthly_sales",
      description:
        "Total sales invoiced per month per organisation, calculated like Xero's Receivable Invoice Summary total: sales " +
        "invoices (awaiting payment and paid — voided left out; `voided` shows them) minus credit notes and overpayments, by invoice date; gross incl. GST, net excl. GST. " +
        "Each cell has `segments`: SOR commercial (contact *), strata, work (ref www), gardening (account 212); " +
        "TPM/TCCS home (account 202) and commercial; TF retail (contact _), commercial (*), strata, gardening (212). " +
        "Gardening overlaps the others; an SOR invoice can be both commercial and work. " +
        "`timeless_clean_repeating` = Timeless Clean's current repeating templates (all, FOC, Invoices only, Timeless Clean only) — not monthly. " +
        "Whole calendar months ending last month; set include_current_month for this (unfinished) month.",
      inputSchema: z.object({
        orgs: z.array(z.enum(ORG_CODES)).optional().describe("Omit for all four organisations"),
        months: z.number().int().min(1).max(12).default(3),
        include_current_month: z.boolean().default(false),
      }),
      run: async (i) => {
        const orgs = (i.orgs?.length ? i.orgs : [...ORG_CODES]).filter((o) => orgCredentials(o));
        const today = sydneyToday();
        const months = recentMonths(today, i.months, i.include_current_month);
        const cells = (
          await Promise.all(orgs.map((o) => pool(months.map((m) => () => monthSales(o, m, today.slice(0, 7))), 1)))
        ).flat();
        return json({
          unfinished_month: i.include_current_month ? today.slice(0, 7) : null,
          cells,
          timeless_clean_repeating: await repeatingSales(today),
        });
      },
    });
  const shared = user.canSeeSales ? [...list, salesTool] : list;

  if (!user.isAccounts) return shared;

  // ---- Accounts-only tools (the route re-checks the role; these are simply not offered to others) ----
  return [
    ...shared,
    betaZodTool({
      name: "payroll_pay_runs",
      description: "Recent pay runs with totals (wages, tax, super, net pay). Totals only — no per-employee detail.",
      inputSchema: z.object({ org: orgEnum.optional(), limit: z.number().int().min(1).max(30).default(10) }),
      run: async (i) => {
        const org = pick(i.org);
        const all: XeroPayRun[] = [];
        for (let page = 1; page <= 10; page++) { // Payroll AU pages 100 at a time
          const data = await payrollGet<{ PayRuns?: XeroPayRun[] }>(org, "/PayRuns", { page: String(page) });
          all.push(...(data.PayRuns ?? []));
          if ((data.PayRuns ?? []).length < 100) break;
        }
        const runs = all.map((r) => toPayRun(r, new Map()));
        runs.sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
        return json({ org, pay_runs: runs.slice(0, i.limit).map(({ id: _id, calendar: _c, ...r }) => r) });
      },
    }),

    betaZodTool({
      name: "prepare_bulk_rename",
      description:
        "Prepare (NOT apply) a bulk rename of contact names. Computes how many contacts the rule would change and which are " +
        "blocked by name clashes. The person must open the proposal, review every row and confirm in the Bulk actions tab. " +
        "You cannot apply changes yourself. Leading/trailing/double spaces are tidied automatically.",
      inputSchema: z.object({
        org: orgEnum.optional(),
        scope: z.enum(["repeating", "all"]).describe("repeating = only contacts used on active repeating invoices"),
        match: z.enum(["startsWith", "contains", "endsWith"]),
        find: z.string().min(1).max(100).describe("Text to find (case-insensitive). Keep significant spaces, e.g. '- '."),
        replace: z.string().max(200).default("").describe("Replacement; empty string removes the text"),
      }),
      run: async (i) => {
        const org = pick(i.org);
        const rule = { match: i.match, find: i.find, replace: i.replace };
        const plan = await planRename(org, rule, i.scope);
        const ready = plan.filter((p) => p.status === "ok");
        const blocked = plan.filter((p) => p.status !== "ok");
        proposals.push({ kind: "rename-contacts", org, scope: i.scope, rule, ready: ready.length, blocked: blocked.length });
        return json({
          org, ready: ready.length, blocked: blocked.length,
          examples: ready.slice(0, 5).map((p) => ({ before: p.before, after: p.after })),
          blocked_examples: blocked.slice(0, 5).map((p) => ({ before: p.before, after: p.after, reason: p.note })),
          next_step: "A 'Review in Bulk actions' button is now shown to the person. Nothing has changed in Xero.",
        });
      },
    }),
  ];
}

function systemPrompt(org: OrgCode, user: User): string {
  const orgs = ORG_CODES.map((c) => `${c} = ${ORG_NAMES[c]}`).join("; ");
  return [
    "You help the Timeless accounts team look things up in Xero. You answer from tool results only — never guess numbers.",
    `Organisations: ${orgs}. The organisation selected on screen is ${org}; use it unless the person names another.`,
    `Today in Sydney is ${sydneyToday()}. Amounts are AUD.`,
    "Reply in the language the person writes in. Keep answers short: the direct answer first, then at most a few lines of " +
      "supporting detail. Use plain text with '- ' bullets; no markdown tables or headings. Format money like $1,234.56.",
    "You can only read data. You cannot create, edit, email, void or pay anything in Xero.",
    user.isAccounts
      ? "For bulk contact renames use prepare_bulk_rename; it only prepares a proposal that the person reviews and confirms themselves. " +
        "Payroll data is available as pay-run totals only."
      : "Payroll and bulk changes are for the Accounts team only; if asked, say so briefly.",
    user.canSeeSales ? "" : "Monthly sales totals are restricted to a few people; if asked, say so briefly.",
    "If a request is ambiguous (which organisation, which period), pick the most sensible reading and say what you assumed.",
  ].filter(Boolean).join("\n");
}

const client = new Anthropic(); // ANTHROPIC_API_KEY from the environment

export async function ask(org: OrgCode, user: User, history: ChatTurn[], question: string) {
  const proposals: RenameProposal[] = [];
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((t) => ({ role: t.role, content: t.text })),
    { role: "user", content: question },
  ];

  const runner = client.beta.messages.toolRunner({
    model: MODEL,
    max_tokens: 16000,
    max_iterations: 8,
    // Each tool round-trip re-sends tools + system + earlier turns; caching makes the repeats ~10x cheaper.
    cache_control: { type: "ephemeral" },
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" }, // conversational lookups; raise if answers need deeper analysis
    // On a safety decline, the API re-runs the request on a fallback model instead of just stopping.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: systemPrompt(org, user),
    tools: tools(org, user, proposals),
    messages,
  });

  // Sum token usage over every model call in the loop (each tool round-trip is one call).
  const usage = { calls: 0, input: 0, cache_read: 0, output: 0 };
  for await (const message of runner) {
    usage.calls++;
    usage.input += message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0);
    usage.cache_read += message.usage.cache_read_input_tokens ?? 0;
    usage.output += message.usage.output_tokens;
  }
  const final = await runner.done();
  console.log(`[ask] ${user.email} ${org} calls=${usage.calls} in=${usage.input} cached=${usage.cache_read} out=${usage.output}`);
  if (final.stop_reason === "refusal") {
    return { answer: "Sorry — I can't help with that request.", proposals, usage };
  }
  const answer = final.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  return {
    answer: answer || (final.stop_reason === "max_tokens" ? "The answer was too long — try a narrower question." : "No answer."),
    proposals,
    usage,
  };
}
