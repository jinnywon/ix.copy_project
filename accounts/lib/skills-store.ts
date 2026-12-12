import "server-only";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readJson, writeJson } from "./atomic-json";
import { IMAGE_TYPES, LIMITS, storedName, type Skill, type SkillFile } from "./skills";

// Skills board storage: DATA_DIR/skills/skills.json + DATA_DIR/skills/files/<id>.<ext> (screenshots, attachments).
// One writer at a time (in-process queue) so two likes at once don't overwrite each other.

const dir = () => path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "skills");
const listFile = () => path.join(dir(), "skills.json");
const filesDir = () => path.join(dir(), "files");

export async function loadSkills(): Promise<Skill[]> {
  return (await readJson(listFile(), (v): v is Skill[] => Array.isArray(v))) ?? [];
}

let queue: Promise<unknown> = Promise.resolve();
/** Read → change → save, one at a time. */
export function updateSkills<T>(fn: (list: Skill[]) => Promise<{ list: Skill[]; result: T }> | { list: Skill[]; result: T }): Promise<T> {
  const run = queue.then(async () => {
    const { list, result } = await fn(await loadSkills());
    await writeJson(listFile(), list);
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

/** Save uploaded screenshots / attachments; throws a readable message when one is too big or not allowed. */
export async function saveUploads(images: File[], files: File[]): Promise<{ images: SkillFile[]; files: SkillFile[] }> {
  if (images.length > LIMITS.images) throw new Error(`Up to ${LIMITS.images} screenshots`);
  if (files.length > LIMITS.files) throw new Error(`Up to ${LIMITS.files} attachments`);
  for (const f of images) {
    if (!IMAGE_TYPES[f.type]) throw new Error(`${f.name}: screenshots must be PNG, JPG, GIF or WebP`);
    if (f.size > LIMITS.imageBytes) throw new Error(`${f.name}: screenshots up to 5 MB`);
  }
  for (const f of files) if (f.size > LIMITS.fileBytes) throw new Error(`${f.name}: attachments up to 10 MB`);
  await mkdir(filesDir(), { recursive: true });
  const save = async (f: File): Promise<SkillFile> => {
    const id = storedName(randomUUID(), f.name, f.type);
    await writeFile(path.join(filesDir(), id), Buffer.from(await f.arrayBuffer()));
    return { id, name: (f.name || id).slice(0, 200), size: f.size, type: f.type || "application/octet-stream" };
  };
  return { images: await Promise.all(images.map(save)), files: await Promise.all(files.map(save)) };
}

export async function removeFiles(list: SkillFile[]) {
  await Promise.all(list.map((f) => rm(path.join(filesDir(), path.basename(f.id)), { force: true }).catch(() => {})));
}

/** A stored file by its id (no paths — the id is a uuid + extension). */
export async function readStored(id: string): Promise<Buffer | null> {
  if (!/^[0-9a-f-]{36}\.[a-z0-9]{1,8}$/i.test(id)) return null;
  try { return await readFile(path.join(filesDir(), id)); } catch { return null; }
}
