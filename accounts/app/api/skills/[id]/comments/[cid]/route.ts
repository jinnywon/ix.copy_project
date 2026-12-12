import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/guard";
import { canDeleteComment, type SkillComment } from "@/lib/skills";
import { updateSkills } from "@/lib/skills-store";

export const dynamic = "force-dynamic";

// Skills board: delete a comment — its writer, the skill's poster, or an Accounts user.
export async function DELETE(_request: Request, ctx: RouteContext<"/api/skills/[id]/comments/[cid]">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const { id, cid } = await ctx.params;
  const r = await updateSkills<404 | 403 | SkillComment[]>((list) => {
    const s = list.find((x) => x.id === id);
    const c = s?.comments?.find((x) => x.id === cid);
    if (!s || !c) return { list, result: 404 };
    if (!canDeleteComment(c, s, guard.user.email, guard.user.isAccounts)) return { list, result: 403 };
    s.comments = (s.comments ?? []).filter((x) => x.id !== cid);
    return { list, result: s.comments };
  });
  if (r === 404) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (r === 403) return NextResponse.json({ error: "Only the writer (or the skill's poster) can delete it" }, { status: 403 });
  return NextResponse.json({ comments: r });
}
