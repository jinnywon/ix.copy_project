import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// JSON files under DATA_DIR (/home on Azure = a network share, and old + new containers overlap during a deploy
// restart). 29 Sep 2026: two writers used the same "<file>.<pid>.tmp" name, a rename failed and oauth-tokens.json
// was left missing with only a .tmp beside it. So: unique temp names, a direct write if the rename fails, and a
// reader that falls back to the newest readable temp file.

/** Write JSON via a unique temp file + rename; if the rename fails, write the file directly. */
export async function writeJson(file: string, data: unknown, mode?: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const text = JSON.stringify(data, null, 2);
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(tmp, text, { encoding: "utf8", ...(mode ? { mode } : {}) });
  try {
    await rename(tmp, file);
  } catch {
    await writeFile(file, text, { encoding: "utf8", ...(mode ? { mode } : {}) });
    await rm(tmp, { force: true }).catch(() => {});
  }
  await cleanTemps(file);
}

/** Read JSON; if the file is missing or broken, use the newest temp file that parses (and put it back). */
export async function readJson<T>(file: string, valid: (v: unknown) => v is T): Promise<T | null> {
  try {
    const v = JSON.parse(await readFile(file, "utf8"));
    if (valid(v)) return v;
  } catch {
    /* fall through to the temp files */
  }
  for (const tmp of await temps(file)) {
    try {
      const v = JSON.parse(await readFile(tmp.path, "utf8"));
      if (!valid(v)) continue;
      console.warn(`[data] ${path.basename(file)} was missing — restored from ${path.basename(tmp.path)}`);
      await writeJson(file, v);
      return v;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** Temp files next to `file`, newest first. */
async function temps(file: string): Promise<{ path: string; t: number }[]> {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const names = await readdir(dir).catch(() => [] as string[]);
  const out: { path: string; t: number }[] = [];
  for (const n of names) {
    if (!n.startsWith(`${base}.`) || !n.endsWith(".tmp")) continue;
    const p = path.join(dir, n);
    const { mtimeMs } = await import("node:fs/promises").then((fs) => fs.stat(p)).catch(() => ({ mtimeMs: 0 }));
    out.push({ path: p, t: mtimeMs });
  }
  return out.sort((a, b) => b.t - a.t);
}

/** After a good write, remove leftover temp files older than a minute (another writer may still be busy). */
async function cleanTemps(file: string): Promise<void> {
  const now = Date.now();
  for (const t of await temps(file)) if (now - t.t > 60_000) await rm(t.path, { force: true }).catch(() => {});
}
