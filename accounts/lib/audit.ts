import "server-only";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

// Every write to Xero is recorded here (one JSON line per batch) so it can be reviewed and undone.
// DATA_DIR on Azure should be under /home (persistent), e.g. /home/data/xero-accounts. Local: ./data (git-ignored).

export interface AuditResult {
  contactId: string;
  before: string;
  after: string;
  ok: boolean;
  error?: string;
  repeatingInvoiceId?: string; // create-sites: the repeating invoice made for this contact
  contactCreated?: boolean; // create-sites: the contact was new (undo archives it)
  invoiceId?: string; // create-one-off / command: the invoice made or changed
  op?: unknown; // command: the change applied (lib/invoice-plan.ts PlanOp)
  prev?: unknown; // command: the invoice as it was before (CurrentInvoice) — what Undo puts back
}

export interface AuditEntry {
  batchId: string;
  at: string; // ISO time
  user: string;
  org: string;
  action: "rename-contacts" | "undo-rename-contacts" | "create-sites" | "undo-create-sites" | "create-one-off" | "undo-create-one-off" | "convert-one-off" | "command" | "undo-command" | "rename-references" | "undo-rename-references" | "invoice-notice" | "undo-invoice-notice";
  detail: string; // human summary of the rule, e.g. 'startsWith "- " → ""'
  undoOf?: string;
  results: AuditResult[];
}

const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "actions.jsonl");

export const newBatchId = () => randomUUID();

export async function appendAudit(entry: AuditEntry): Promise<void> {
  await mkdir(path.dirname(file()), { recursive: true });
  await appendFile(file(), JSON.stringify(entry) + "\n", "utf8");
}

export async function readAudit(org?: string, limit = 50): Promise<AuditEntry[]> {
  let text = "";
  try {
    text = await readFile(file(), "utf8");
  } catch {
    return [];
  }
  const entries = text
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l) as AuditEntry;
      } catch {
        return null;
      }
    })
    .filter((e): e is AuditEntry => e !== null && (!org || e.org === org));
  return entries.reverse().slice(0, limit);
}
