import "server-only";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { xeroGet } from "./xero";
import { sydneyToday, ymd } from "./invoices";
import { ONE_OFF_CONTACTS } from "./one-off";
import { previewOp, type CurrentInvoice, type PlanOp, type PreviewRow } from "./invoice-plan";
import type { ChatTurn } from "./assistant";

// Command box for the Timeless Clean card (owner, 29 Sep 2026: "whatever I ask in words should just work").
// Claude reads Timeless Clean's invoices and contacts, then PROPOSES a list of invoice changes. It cannot write:
// the person sees the preview and presses Apply, and the route applies the stored proposal (lib/invoice-plan.ts).

const MODEL = "claude-opus-5";
const ORG = "TC";
const TTL = 30 * 60_000;

export interface Proposal { id: string; user: string; request: string; ops: PlanOp[]; current: Record<string, CurrentInvoice>; rows: PreviewRow[]; at: number }
const proposals = new Map<string, Proposal>();

export function takeProposal(id: string, user: string): Proposal | null {
  const p = proposals.get(id);
  if (!p || p.user !== user || Date.now() - p.at > TTL) return null;
  return p;
}
export const dropProposal = (id: string) => proposals.delete(id);

interface XeroLine { LineItemID?: string; Description?: string; Quantity?: number; UnitAmount?: number; DiscountRate?: number; ItemCode?: string; AccountCode?: string; TaxType?: string }
interface XeroInv {
  InvoiceID: string; InvoiceNumber?: string; Type?: string; Status?: string; Contact?: { Name?: string }; DateString?: string;
  DueDateString?: string; Reference?: string; LineItems?: XeroLine[]; AmountPaid?: number; UpdatedDateUTC?: string; Total?: number;
}

export function toCurrent(x: XeroInv): CurrentInvoice {
  return {
    id: x.InvoiceID, number: x.InvoiceNumber ?? "", status: x.Status ?? "", type: x.Type ?? "", contactName: x.Contact?.Name ?? "",
    date: ymd(x.DateString), dueDate: ymd(x.DueDateString), reference: x.Reference ?? "", amountPaid: x.AmountPaid ?? 0,
    updatedAt: x.UpdatedDateUTC ?? "",
    lines: (x.LineItems ?? []).map((l) => ({
      ...(l.LineItemID ? { lineItemId: l.LineItemID } : {}),
      description: l.Description ?? "", quantity: l.Quantity ?? 0, unitAmount: l.UnitAmount ?? 0,
      ...(l.DiscountRate ? { discountRate: l.DiscountRate } : {}),
      ...(l.ItemCode ? { itemCode: l.ItemCode } : {}), ...(l.AccountCode ? { accountCode: l.AccountCode } : {}), ...(l.TaxType ? { taxType: l.TaxType } : {}),
    })),
  };
}

/** Invoices with their lines, by id (Xero returns lines on a paged list). */
export async function loadInvoices(ids: string[]): Promise<Record<string, CurrentInvoice>> {
  const out: Record<string, CurrentInvoice> = {};
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const data = await xeroGet<{ Invoices?: XeroInv[] }>(ORG, "/Invoices", { IDs: chunk.join(","), page: "1" });
    for (const x of data.Invoices ?? []) out[x.InvoiceID] = toCurrent(x);
  }
  return out;
}

const esc = (s: string) => s.replace(/["\\]/g, "");
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD");
const line = z.object({
  lineItemId: z.string().optional().describe("Keep an existing line: copy its lineItemId from find_invoices"),
  description: z.string(),
  quantity: z.number(),
  unitAmount: z.number().describe("Price excl. GST"),
  discountRate: z.number().min(0).max(100).optional(),
  itemCode: z.string().optional(),
  accountCode: z.string().optional(),
  taxType: z.string().optional().describe("OUTPUT = GST on Income"),
});
const opSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), contactId: z.string(), contactName: z.string(), date: dateStr, dueDate: dateStr.optional(),
    reference: z.string().optional(), status: z.enum(["DRAFT", "AUTHORISED"]), lines: z.array(line).min(1) }),
  z.object({ kind: z.literal("update"), invoiceId: z.string(),
    contactId: z.string().optional().describe("Move a DRAFT to another contact (id from find_contacts)"), contactName: z.string().optional(),
    reference: z.string().optional(), date: dateStr.optional(),
    dueDate: dateStr.optional(), approve: z.boolean().optional().describe("Approve (DRAFT → AUTHORISED)"),
    lines: z.array(line).min(1).optional().describe("The FULL new list of lines (replaces all lines); keep lineItemId on lines you keep") }),
  z.object({ kind: z.literal("void"), invoiceId: z.string() }),
  z.object({ kind: z.literal("delete"), invoiceId: z.string() }),
]);

function tools(holder: { proposal: Proposal | null }, user: string, request: string) {
  return [
    betaZodTool({
      name: "find_invoices",
      description: "Timeless Clean sales invoices WITH their lines (ids, line item ids, status, dates, reference, amount paid). Filters combine.",
      inputSchema: z.object({
        statuses: z.array(z.enum(["DRAFT", "SUBMITTED", "AUTHORISED", "PAID", "VOIDED"])).default(["DRAFT", "SUBMITTED", "AUTHORISED"]),
        invoice_numbers: z.array(z.string()).optional(),
        contact_name: z.string().optional().describe("Exact contact name, e.g. \"- One off jobs\""),
        date_from: dateStr.optional(),
        date_to: dateStr.optional(),
        reference_contains: z.string().optional(),
      }),
      run: async (i) => {
        const where = ['Type=="ACCREC"'];
        if (i.contact_name) where.push(`Contact.Name=="${esc(i.contact_name)}"`);
        if (i.reference_contains) where.push(`Reference!=null AND Reference.Contains("${esc(i.reference_contains)}")`);
        for (const [d, op] of [[i.date_from, ">="], [i.date_to, "<="]] as const) {
          if (d) { const [y, m, dd] = d.split("-").map(Number); where.push(`Date${op}DateTime(${y},${m},${dd})`); }
        }
        const data = await xeroGet<{ Invoices?: XeroInv[] }>(ORG, "/Invoices", {
          where: where.join(" AND "), Statuses: i.statuses.join(","), page: "1",
          ...(i.invoice_numbers?.length ? { InvoiceNumbers: i.invoice_numbers.join(",") } : {}),
        });
        const rows = (data.Invoices ?? []).slice(0, 60).map(toCurrent);
        return JSON.stringify({ count: rows.length, more: (data.Invoices ?? []).length > 60, invoices: rows });
      },
    }),
    betaZodTool({
      name: "find_contacts",
      description: "Timeless Clean contacts by name, email or number (id + name).",
      inputSchema: z.object({ search: z.string().min(2) }),
      run: async (i) => {
        const data = await xeroGet<{ Contacts?: { ContactID: string; Name?: string; ContactStatus?: string }[] }>(ORG, "/Contacts", {
          searchTerm: i.search.slice(0, 100), summaryOnly: "true", page: "1",
        });
        return JSON.stringify((data.Contacts ?? []).slice(0, 30).map((c) => ({ id: c.ContactID, name: c.Name, status: c.ContactStatus })));
      },
    }),
    betaZodTool({
      name: "propose_changes",
      description:
        "Prepare the invoice changes for the person to review. Nothing is written — they see before → after and press Apply. " +
        "Each call REPLACES the previous proposal, so always send the complete list. The result lists any problems per change; fix them and call again.",
      inputSchema: z.object({ ops: z.array(opSchema).min(1).max(100) }),
      run: async (i) => {
        const ops = i.ops as PlanOp[];
        const ids = [...new Set(ops.filter((o) => o.kind !== "create").map((o) => (o as { invoiceId: string }).invoiceId))];
        const current = await loadInvoices(ids);
        const rows = ops.map((o) => previewOp(o, o.kind === "create" ? undefined : current[o.invoiceId]));
        const id = holder.proposal?.id ?? randomUUID();
        holder.proposal = { id, user, request, ops, current, rows, at: Date.now() };
        proposals.set(id, holder.proposal);
        return JSON.stringify({ proposalId: id, changes: rows.map((r) => ({ invoice: r.invoice, action: r.action, totalAfter: r.totalAfter, problems: r.problems })) });
      },
    }),
  ];
}

function system(): string {
  return [
    "You carry out requests about Timeless Clean's SALES invoices in Xero, written by the office staff in Korean or English.",
    `Today in Sydney is ${sydneyToday()}. Amounts are AUD, prices excl. GST.`,
    "Work: find the invoices/contacts with the tools, then call propose_changes with the complete list of changes. You can't write to " +
      "Xero yourself — the person reviews the preview and presses Apply. Never say something is done; say what will change when they press Apply.",
    "Conventions of this business (owner, 29 Sep 2026):",
    `- One-off jobs go to one of two contacts: "${ONE_OFF_CONTACTS.regular}" or "${ONE_OFF_CONTACTS.foc}" — pick by what the person says; if unclear, ask. ` +
      "On both they are approved with 100% disc ($0, Paid), due +7 days, reference \"address - price\". " +
      "Both: Tax exclusive, item Cleaning, account 200, tax OUTPUT (GST on Income), " +
      "qty 1, price = the job price, description = address, then a new line with who referred it (drop the word 소개).",
    "- \"Paid\" / \"$0\" / \"FOC\" / \"100% disc\" invoice = approve it with discountRate 100 on every priced line, keeping the price; reference = " +
      "\"<address> - <price>\" with the price as a plain number (385, or 1250.50 when there are cents).",
    "- Approving needs a due date: when none is given use 7 days after the invoice date.",
    "- When changing lines, send the full list of lines and keep each existing line's lineItemId, description, item, account and tax.",
    "Only sales invoices can be created, edited, approved, voided (approved) or deleted (drafts). You cannot touch payments, bank, contacts, " +
      "bills, repeating invoices or send emails — if asked, say so.",
    "If the request is ambiguous, pick the most sensible reading, propose it, and say what you assumed. Reply in the person's language, " +
      "short: what you found and what the proposal does. Plain text, '- ' bullets, no tables.",
  ].join("\n");
}

const client = new Anthropic();

export async function runCommand(user: string, history: ChatTurn[], request: string) {
  const holder: { proposal: Proposal | null } = { proposal: null };
  const runner = client.beta.messages.toolRunner({
    model: MODEL,
    max_tokens: 16000,
    max_iterations: 10,
    cache_control: { type: "ephemeral" },
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: system(),
    tools: tools(holder, user, request),
    messages: [...history.map((t) => ({ role: t.role, content: t.text })), { role: "user" as const, content: request }],
  });
  for await (const _ of runner) { /* tool loop */ }
  const final = await runner.done();
  if (final.stop_reason === "refusal") return { answer: "Sorry — I can't help with that request.", proposal: null };
  const answer = final.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
  const p = holder.proposal;
  return { answer: answer || "No answer.", proposal: p ? { id: p.id, rows: p.rows } : null };
}
