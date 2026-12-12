// Skills board (owner, 16 Oct 2026): staff share AI / automation skills with each other. Each post records who put it
// up (the signed-in Microsoft account), anyone can like / unlike, and the board counts posts and likes per person.
// Pure rules here (tested); files and the JSON store are in lib/skills-store.ts.

export const CATEGORIES = ["AI", "Automation", "Other"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface SkillFile { id: string; name: string; size: number; type: string }
export interface SkillComment { id: string; author: string; text: string; at: string }
export interface Skill {
  id: string;
  title: string;
  category: Category;
  summary: string;
  body: string;
  author: string; // email of whoever posted it
  createdAt: string;
  updatedAt?: string;
  likes: string[]; // emails
  images: SkillFile[]; // screenshots, shown inline
  files: SkillFile[]; // attachments (SKILL.md, scripts …), downloaded
  comments?: SkillComment[]; // 16 Oct 2026; older posts have none
}

export const LIMITS = { comment: 2000, title: 120, summary: 300, body: 50_000, images: 10, imageBytes: 5_000_000, files: 5, fileBytes: 10_000_000 };
export const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** Title, category, summary, body from a form — or what is wrong. */
export function validateSkill(v: { title?: unknown; category?: unknown; summary?: unknown; body?: unknown }):
  { ok: true; title: string; category: Category; summary: string; body: string } | { ok: false; error: string } {
  const title = String(v.title ?? "").trim();
  const summary = String(v.summary ?? "").trim();
  const body = String(v.body ?? "").replace(/\r\n/g, "\n").trim();
  const category = (CATEGORIES as readonly string[]).includes(String(v.category)) ? (String(v.category) as Category) : null;
  if (!title) return { ok: false, error: "Give it a title" };
  if (title.length > LIMITS.title) return { ok: false, error: `Title: up to ${LIMITS.title} characters` };
  if (!category) return { ok: false, error: "Pick a category" };
  if (summary.length > LIMITS.summary) return { ok: false, error: `Short description: up to ${LIMITS.summary} characters` };
  if (body.length > LIMITS.body) return { ok: false, error: `Content: up to ${LIMITS.body.toLocaleString("en-AU")} characters` };
  return { ok: true, title, category, summary, body };
}

/** A comment's text — or what is wrong. */
export function validateComment(v: unknown): { ok: true; text: string } | { ok: false; error: string } {
  const text = String(v ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return { ok: false, error: "Write a comment" };
  if (text.length > LIMITS.comment) return { ok: false, error: `Comments: up to ${LIMITS.comment.toLocaleString("en-AU")} characters` };
  return { ok: true, text };
}

/** A comment can be deleted by whoever wrote it, the poster of the skill, or an Accounts user. */
export const canDeleteComment = (c: Pick<SkillComment, "author">, s: Pick<Skill, "author">, email: string, isAccounts: boolean) =>
  isAccounts || c.author === email || s.author === email;

/** Like or unlike: returns the new list (each person once). */
export function toggleLike(likes: string[], email: string): string[] {
  return likes.includes(email) ? likes.filter((e) => e !== email) : [...likes, email];
}

/** Only the poster (or an Accounts user) may edit / delete a post. */
export const canChange = (s: Pick<Skill, "author">, email: string, isAccounts: boolean) => isAccounts || s.author === email;

export interface Contributor { author: string; posts: number; likes: number; last: string }

/** Per person: how many skills they posted, likes received, last post — most posts first. */
export function contributors(skills: Pick<Skill, "author" | "likes" | "createdAt">[]): Contributor[] {
  const m = new Map<string, Contributor>();
  for (const s of skills) {
    const c = m.get(s.author) ?? { author: s.author, posts: 0, likes: 0, last: "" };
    c.posts++;
    c.likes += s.likes.length;
    if (s.createdAt > c.last) c.last = s.createdAt;
    m.set(s.author, c);
  }
  return [...m.values()].sort((a, b) => b.posts - a.posts || b.likes - a.likes || a.author.localeCompare(b.author));
}

/** "brian.kim@timelesscommercial.com.au" → "brian.kim" */
export const shortName = (email: string) => email.split("@")[0];

/** A stored file name: id + a safe extension from the original name (images: from the type). */
export function storedName(id: string, original: string, type: string): string {
  const ext = IMAGE_TYPES[type] ?? (/\.([a-z0-9]{1,8})$/i.exec(original)?.[1] ?? "bin").toLowerCase();
  return `${id}.${ext}`;
}
