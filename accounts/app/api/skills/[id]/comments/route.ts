import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireStaff } from "@/lib/guard";
import { validateComment, type SkillComment } from "@/lib/skills";
import { updateSkills } from "@/lib/skills-store";

export const dynamic = "force-dynamic";

// Skills board: add a comment (owner, 16 Oct 2026). The writer is recorded from the Microsoft sign-in.
export async function POST(request: Request, ctx: RouteContext<"/api/skills/[id]/comments">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const { id } = await ctx.params;
  const body = (await request.json().catch(() => ({}))) as { text?: unknown };
  const v = validateComment(body.text);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const c: SkillComment = { id: randomUUID(), author: guard.user.email, text: v.text, at: new Date().toISOString() };
  const comments = await updateSkills((list) => {
    const s = list.find((x) => x.id === id);
    if (!s) return { list, result: null };
    s.comments = [...(s.comments ?? []), c];
    return { list, result: s.comments };
  });
  return comments ? NextResponse.json({ comments }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
