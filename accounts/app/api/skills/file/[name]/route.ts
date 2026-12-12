import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { currentUser } from "@/lib/identity";
import { IMAGE_TYPES } from "@/lib/skills";
import { loadSkills, readStored } from "@/lib/skills-store";

export const dynamic = "force-dynamic";

// Skills board files. Screenshots (PNG/JPG/GIF/WebP) show in the page; everything else is a download only
// (octet-stream + attachment + nosniff) so an uploaded HTML/SVG file can never run in the site.
export async function GET(_request: Request, ctx: RouteContext<"/api/skills/file/[name]">) {
  if (!currentUser(await headers())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { name } = await ctx.params;
  const list = await loadSkills();
  const meta = list.flatMap((s) => [...s.images, ...s.files]).find((f) => f.id === name);
  const buf = meta ? await readStored(name) : null;
  if (!meta || !buf) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const image = IMAGE_TYPES[meta.type] && list.some((s) => s.images.some((f) => f.id === name));
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": image ? meta.type : "application/octet-stream",
      "Content-Disposition": `${image ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400",
    },
  });
}
