import "server-only";
import path from "node:path";
import { createHash } from "node:crypto";
import { readJson, writeJson } from "./atomic-json";

// Saved copies of slow Xero reads (owner, 2 Oct 2026: "make Accounts fast like Outstanding payments").
// A read answers from the last copy at once (memory, then DATA_DIR/cache/*.json after a restart); a copy older than
// `fresh` is read again in the background, and a missing one is read now. `force` reads now (the tabs' Refresh).
// Writes to Xero (withOrgLock) drop that organisation's copies so the next view is read fresh.

interface Entry<T> { at: number; key: string; data: T }
const memory = new Map<string, Entry<unknown>>();
const running = new Map<string, Promise<unknown>>();
const dir = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "cache");
const fileOf = (key: string) => path.join(dir(), createHash("sha1").update(key).digest("hex") + ".json");

function load<T>(key: string, loader: () => Promise<T>, persist: boolean): Promise<T> {
  let p = running.get(key) as Promise<T> | undefined;
  if (!p) {
    const started = Date.now();
    p = (async () => {
      const data = await loader();
      if (droppedSince(key, started)) return data; // a write happened meanwhile — don't keep a copy from before it
      const e: Entry<T> = { at: Date.now(), key, data };
      memory.set(key, e);
      if (persist) await writeJson(fileOf(key), e).catch((err) => console.error("[cache] save failed:", err));
      return data;
    })().finally(() => running.delete(key));
    running.set(key, p);
  }
  return p;
}

/** Stale-while-revalidate read. Keys start with the organisation code ("SOR:…") so writes can drop them. */
export async function cached<T>(
  key: string,
  loader: () => Promise<T>,
  { fresh, force = false, persist = true }: { fresh: number; force?: boolean; persist?: boolean },
): Promise<T> {
  if (force) return load(key, loader, persist);
  let e = memory.get(key) as Entry<T> | undefined;
  if (!e && persist) {
    const disk = await readJson(fileOf(key), (v): v is Entry<T> => !!v && typeof v === "object" && (v as Entry<T>).key === key);
    if (disk && !droppedSince(key, disk.at)) memory.set(key, (e = disk));
  }
  if (!e) return load(key, loader, persist);
  if (Date.now() - e.at > fresh) load(key, loader, persist).catch((err) => console.error(`[cache] ${key}:`, err instanceof Error ? err.message : err));
  return e.data;
}

/** When the copy that `cached(key, …)` just answered with was read from Xero (ms), or null if there is none. */
export const cachedAt = (key: string): number | null => (memory.get(key) as Entry<unknown> | undefined)?.at ?? null;

/** Drop every copy whose key starts with `prefix`: the next view reads Xero now (a disk copy older than this is ignored). */
export function invalidate(prefix: string): void {
  for (const k of [...memory.keys()]) if (k.startsWith(prefix)) memory.delete(k);
  droppedAt.set(prefix, Date.now());
}
const droppedAt = new Map<string, number>();
const droppedSince = (key: string, at: number) => [...droppedAt].some(([p, t]) => key.startsWith(p) && at < t);

/** True when the request asks for a fresh read (useApi's reload sends x-refresh: 1). */
export const wantsFresh = (req: Request) => req.headers.get("x-refresh") === "1";
