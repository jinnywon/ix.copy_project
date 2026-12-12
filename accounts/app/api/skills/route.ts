import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { randomUUID } from "node:crypto";
import { currentUser } from "@/lib/identity";
import { requireStaff } from "@/lib/guard";
import { canChange, contributors, validateSkill, type Skill } from "@/lib/skills";
import { loadSkills, removeFiles, saveUploads, updateSkills } from "@/lib/skills-store";

export const dynamic = "force-dynamic";

// Skills board (owner, 16 Oct 2026). GET: every signed-in user. POST (new skill): a personal Microsoft sign-in —
// the poster is recorded from it, not from anything the page sends.

export async function GET() {
  const user = currentUser(await headers());
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const list = await loadSkills();
  return NextResponse.json({
    me: user.email,
    skills: list
      .map((s) => ({ ...s, likes: undefined, likeCount: s.likes.length, likedBy: s.likes, liked: s.likes.includes(user.email), mine: canChange(s, user.email, user.isAccounts) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    contributors: contributors(list),
  });
}

export async function POST(request: Request) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  try {
    const fd = await request.formData();
    const v = validateSkill({ title: fd.get("title"), category: fd.get("category"), summary: fd.get("summary"), body: fd.get("body") });
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    const up = await saveUploads(fd.getAll("images").filter((x): x is File => x instanceof File), fd.getAll("files").filter((x): x is File => x instanceof File));
    const skill: Skill = {
      id: randomUUID(), title: v.title, category: v.category, summary: v.summary, body: v.body,
      author: guard.user.email, createdAt: new Date().toISOString(), likes: [], images: up.images, files: up.files,
    };
    try {
      await updateSkills((list) => ({ list: [...list, skill], result: null }));
    } catch (e) {
      await removeFiles([...up.images, ...up.files]);
      throw e;
    }
    return NextResponse.json({ id: skill.id });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
