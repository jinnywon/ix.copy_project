import "server-only";
import path from "node:path";
import { readJson, writeJson } from "./atomic-json";
import { loadNotes, MAX_NOTE, setNote, validNoteKey } from "./outstanding-notes";
import { addedInto, type OutRow } from "./outstanding";

// "Repeating" tick on Outstanding payments, per invoice (owner, 31 Oct / 1 Nov 2026). A customer ignored an old invoice
// (e.g. March), so its amount was put on the next repeating invoice (e.g. October, reference "S3 October 2026+0326").
// The ticked old invoice:
//   - is listed on the page's Repeating list (to check later that it gets a credit note to $0 once the newer one is paid)
//   - is left out of chase-up drafts (Payment Draft / Grok bot): it is already on the new one. The customer's other
//     unpaid invoices are still chased.
// "+MMYY" in a reference ticks the old invoice by itself and adds "INV-x added into INV-y" to the customer's note, once
// (unticking it later is not undone by the next read). Key "<org>|<ContactID>", kept on the ix server
// (DATA_DIR/outstanding-repeating.json); nothing is written to Xero.

export interface RepItem {
  name: string;
  invs: string[]; // ticked old invoices
  into?: Record<string, string>; // old → the newer invoice it was added to
  total?: number; // (before 1 Nov 2026: the customer's unpaid total when ticked)
  seen?: string[]; // "old>new" already ticked automatically
  by: string;
  at: string;
}
type Store = Record<string, RepItem>;

const file = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "outstanding-repeating.json");
let chain: Promise<unknown> = Promise.resolve();

export async function loadRepeating(): Promise<Store> {
  return (await readJson(file(), (v): v is Store => !!v && typeof v === "object" && !Array.isArray(v))) ?? {};
}

/** The customer's ticked old invoices (numbers) with the invoice each was added to. */
export async function repeatingInvs(org: string, contactId: string): Promise<Record<string, string>> {
  const want = `${org}|${contactId}`.toLowerCase();
  const it = Object.entries(await loadRepeating()).find(([k]) => k.toLowerCase() === want)?.[1];
  return Object.fromEntries((it?.invs ?? []).map((i) => [i, it?.into?.[i] ?? ""]));
}

function write(f: (store: Store) => boolean): Promise<Store> {
  const run = chain.then(async () => {
    const store = await loadRepeating();
    if (f(store)) await writeJson(file(), store);
    return store;
  });
  chain = run.catch(() => undefined);
  return run;
}

/** Tick or untick one old invoice of a customer — one write at a time. */
export async function setRepeating(key: string, inv: string, on: boolean, name: unknown, by: string): Promise<RepItem | null> {
  if (!validNoteKey(key)) throw new Error("Unknown customer");
  const n = String(inv ?? "").trim().slice(0, 30);
  if (!n) throw new Error("No invoice");
  const store = await write((s) => {
    const it = s[key] ?? { name: String(name ?? "").slice(0, 200), invs: [], by, at: "" };
    it.invs = on ? [...new Set([...it.invs, n])] : it.invs.filter((x) => x !== n);
    if (!on && it.into) delete it.into[n];
    it.by = by;
    it.at = new Date().toISOString();
    if (it.invs.length) s[key] = it;
    else delete s[key];
    return true;
  });
  return store[key] ?? null;
}

/** Ticks the old invoices that a "+MMYY" reference names and writes "INV-x added into INV-y" in the customer's note. */
export async function autoTick(rows: OutRow[]): Promise<void> {
  const by = new Map<string, OutRow[]>();
  for (const r of rows) if (r.cid) by.set(`${r.ent}|${r.cid}`, [...(by.get(`${r.ent}|${r.cid}`) ?? []), r]);
  const found: { key: string; name: string; old: string; into: string }[] = [];
  for (const [key, list] of by) for (const { old, into } of addedInto(list)) found.push({ key, name: list[0].contact, old: old.inv, into: into.inv });
  if (!found.length) return;
  const now = new Date().toISOString();
  const added: typeof found = [];
  await write((s) => {
    for (const f of found) {
      const it = s[f.key] ?? { name: f.name, invs: [], by: "auto", at: now };
      if (it.seen?.includes(`${f.old}>${f.into}`)) continue;
      it.seen = [...(it.seen ?? []), `${f.old}>${f.into}`];
      it.invs = [...new Set([...it.invs, f.old])];
      it.into = { ...it.into, [f.old]: f.into };
      it.by = "auto";
      it.at = now;
      s[f.key] = it;
      added.push(f);
    }
    return added.length > 0;
  });
  if (!added.length) return;
  const notes = await loadNotes();
  for (const f of added) {
    const line = `${f.old} added into ${f.into}`;
    const t = notes[f.key]?.text ?? "";
    if (t.includes(line)) continue;
    const text = t ? `${t}\n${line}` : line;
    if (text.length <= MAX_NOTE) notes[f.key] = (await setNote(f.key, text, "auto")) ?? notes[f.key];
  }
}
