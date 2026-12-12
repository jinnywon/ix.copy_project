import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/guard";
import { canChange, LIMITS, validateSkill, type SkillFile } from "@/lib/skills";
import { removeFiles, saveUploads, updateSkills } from "@/lib/skills-store";

export const dynamic = "force-dynamic";

// Skills board: edit (POST, multipart — keepImages / keepFiles = ids still wanted, plus new uploads) or DELETE.
// Only the poster, or an Accounts user.

const ids = (v: FormDataEntryValue | null) => {
  try { const a = JSON.parse(String(v ?? "[]")); return new Set(Array.isArray(a) ? a.map(String) : []); } catch { return new Set<string>(); }
};

export async function POST(request: Request, ctx: RouteContext<"/api/skills/[id]">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const { id } = await ctx.params;
  try {
    const fd = await request.formData();
    const v = validateSkill({ title: fd.get("title"), category: fd.get("category"), summary: fd.get("summary"), body: fd.get("body") });
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    const keepImages = ids(fd.get("keepImages")), keepFiles = ids(fd.get("keepFiles"));
    const newImages = fd.getAll("images").filter((x): x is File => x instanceof File);
    const newFiles = fd.getAll("files").filter((x): x is File => x instanceof File);
    let dropped: SkillFile[] = [];
    const up = await saveUploads(newImages, newFiles);
    const status = await updateSkills((list) => {
      const s = list.find((x) => x.id === id);
      if (!s) return { list, result: 404 };
      if (!canChange(s, guard.user.email, guard.user.isAccounts)) return { list, result: 403 };
      const images = [...s.images.filter((f) => keepImages.has(f.id)), ...up.images];
      const files = [...s.files.filter((f) => keepFiles.has(f.id)), ...up.files];
      if (images.length > LIMITS.images || files.length > LIMITS.files) return { list, result: 413 };
      dropped = [...s.images, ...s.files].filter((f) => !images.includes(f) && !files.includes(f));
      Object.assign(s, { title: v.title, category: v.category, summary: v.summary, body: v.body, images, files, updatedAt: new Date().toISOString() });
      return { list, result: 200 };
    });
    if (status !== 200) {
      await removeFiles([...up.images, ...up.files]);
      const msg = status === 404 ? "Not found" : status === 403 ? "Only the person who posted it can change it" : "Too many screenshots or attachments";
      return NextResponse.json({ error: msg }, { status });
    }
    await removeFiles(dropped);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/skills/[id]">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const { id } = await ctx.params;
  let gone: SkillFile[] = [];
  const status = await updateSkills((list) => {
    const s = list.find((x) => x.id === id);
    if (!s) return { list, result: 404 };
    if (!canChange(s, guard.user.email, guard.user.isAccounts)) return { list, result: 403 };
    gone = [...s.images, ...s.files];
    return { list: list.filter((x) => x.id !== id), result: 200 };
  });
  if (status !== 200) return NextResponse.json({ error: status === 404 ? "Not found" : "Only the person who posted it can delete it" }, { status });
  await removeFiles(gone);
  return NextResponse.json({ ok: true });
}
