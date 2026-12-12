import "server-only";
import path from "node:path";
import { readJson, writeJson } from "./atomic-json";

// Follow-up note per customer on the Outstanding payments page (owner, 8 Oct 2026). One note per customer — key
// "<org>|<ContactID>" — edited in place; saving an empty note deletes it (owner: no history needed). Kept on the ix
// server (DATA_DIR/outstanding-notes.json); nothing is written to Xero.

export interface FollowNote { text: string; by: string; at: string }
type Store = Record<string, FollowNote>;

export const MAX_NOTE = 1000;
const KEY_RE = /^(SOR|TCCS|TPM|TF)\|[0-9a-f-]{36}$/i;
export const validNoteKey = (k: unknown): k is string => typeof k === "string" && KEY_RE.test(k);

const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "outstanding-notes.json");
let chain: Promise<unknown> = Promise.resolve();

export async function loadNotes(): Promise<Store> {
  const raw = (await readJson(file(), (v): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v))) ?? {};
  const out: Store = {};
  for (const [k, v] of Object.entries(raw)) {
    const n = Array.isArray(v) ? v[v.length - 1] : v; // first version kept a list per customer
    if (n && typeof n === "object" && typeof (n as FollowNote).text === "string") out[k] = n as FollowNote;
  }
  return out;
}

/** Set (or, when empty, delete) a customer's note — one write at a time. */
export function setNote(key: string, text: string, by: string): Promise<FollowNote | null> {
  const run = chain.then(async () => {
    const store = await loadNotes();
    const t = text.trim().slice(0, MAX_NOTE);
    if (t) store[key] = { text: t, by, at: new Date().toISOString() };
    else delete store[key];
    await writeJson(file(), store);
    return store[key] ?? null;
  });
  chain = run.catch(() => undefined);
  return run;
}
