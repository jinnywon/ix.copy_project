import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/guard";
import { toggleLike } from "@/lib/skills";
import { updateSkills } from "@/lib/skills-store";

export const dynamic = "force-dynamic";

// Skills board: like / unlike (press again to take it back). Recorded under the signed-in Microsoft account.
export async function POST(_request: Request, ctx: RouteContext<"/api/skills/[id]/like">) {
  const guard = await requireStaff();
  if ("response" in guard) return guard.response;
  const { id } = await ctx.params;
  const email = guard.user.email;
  const r = await updateSkills((list) => {
    const s = list.find((x) => x.id === id);
    if (!s) return { list, result: null };
    s.likes = toggleLike(s.likes, email);
    return { list, result: { liked: s.likes.includes(email), likeCount: s.likes.length, likedBy: s.likes } };
  });
  return r ? NextResponse.json(r) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
