import "server-only";
import path from "node:path";
import { readJson, writeJson } from "./atomic-json";
import { sydneyToday } from "./invoices";
import { cleanLine, linesFor, mergeLines, type BankLine } from "./bank-lines-core";

// CommBiz lines for Rec Auto OK, kept 10 days in DATA_DIR/bank-lines.json (server only; lib/bank-lines-core.ts).
interface Saved { v: 1; lines: BankLine[] }
const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "bank-lines.json");
let mem: BankLine[] | null = null;
let chain: Promise<unknown> = Promise.resolve();

async function load(): Promise<BankLine[]> {
  if (!mem) mem = (await readJson(file(), (v): v is Saved => !!v && (v as Saved).v === 1 && Array.isArray((v as Saved).lines)).catch(() => null))?.lines ?? [];
  return mem;
}

/** Save the lines the CommBiz helper sent. One save at a time. */
export function addBankLines(raw: unknown[]): Promise<{ added: number; total: number }> {
  const run = chain.then(async () => {
    const add = raw.slice(0, 2000).map(cleanLine).filter((l): l is BankLine => !!l);
    const { lines, added } = mergeLines(await load(), add, sydneyToday());
    mem = lines;
    await writeJson(file(), { v: 1, lines } satisfies Saved, 0o600);
    return { added, total: lines.length };
  });
  chain = run.catch(() => {});
  return run;
}

/** The saved lines, newest first (for staff to check what the uploads brought in). */
export async function recentBankLines(limit = 300): Promise<BankLine[]> {
  return [...(await load())].sort((x, y) => y.d.localeCompare(x.d)).slice(0, limit);
}

/** For each Xero line (date + cents): the CommBiz lines of that amount within 3 days. */
export async function lookupBankLines(qs: { d: string; a: number }[]): Promise<{ d: string; a: number; hits: BankLine[] }[]> {
  const lines = await load();
  return qs.slice(0, 100).map((q) => ({ d: q.d, a: q.a, hits: linesFor(lines, q) }));
}
