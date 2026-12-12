"use client";

import { useEffect, useMemo, useState } from "react";
import { ErrorBox, Loading, SortTh, useApi, useSort } from "../ui/shared";
import { TopBar, type Me } from "../ui/TopBar";
import { BASE_PATH } from "@/lib/base";
import { sortRows } from "@/lib/sort";
import { CATEGORIES, shortName, type Contributor, type SkillComment, type SkillFile } from "@/lib/skills";
import { SkillForm, type EditSkill } from "./SkillForm";

// Skills board (owner, 16 Oct 2026): staff share AI / automation skills. Who posted is recorded automatically,
// anyone can like (press again to undo), and the table on top counts posts and likes per person. lib/skills.ts.

interface Row {
  id: string; title: string; category: string; summary: string; body: string; author: string; createdAt: string; updatedAt?: string;
  likeCount: number; likedBy: string[]; liked: boolean; mine: boolean; images: SkillFile[]; files: SkillFile[]; comments?: SkillComment[];
}
interface Resp { me: string; skills: Row[]; contributors: Contributor[] }

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Sydney" });
const kb = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

export default function SkillsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const { data, error, loading, reload } = useApi<Resp>("/api/skills");
  const [rows, setRows] = useState<Row[]>([]);
  const [form, setForm] = useState<EditSkill | "new" | null>(null);
  const [cat, setCat] = useState("All");
  const [person, setPerson] = useState("");
  const [q, setQ] = useState("");
  const [order, setOrder] = useState<"new" | "liked">("new");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const csort = useSort({ key: "posts", dir: "desc" });

  useEffect(() => { fetch(`${BASE_PATH}/api/me`).then((r) => (r.ok ? r.json() : null)).then(setMe); }, []);
  useEffect(() => { if (data) setRows(data.skills); }, [data]);

  const shared = !!me && me.email.startsWith("staff (shared");
  const ql = q.trim().toLowerCase();
  const list = useMemo(() => rows
    .filter((s) => (cat === "All" || s.category === cat) && (!person || s.author === person)
      && (!ql || [s.title, s.summary, s.body, s.author, ...(s.comments ?? []).map((c) => c.text)].some((t) => t.toLowerCase().includes(ql))))
    .sort((a, b) => (order === "liked" ? b.likeCount - a.likeCount : 0) || b.createdAt.localeCompare(a.createdAt)), [rows, cat, person, ql, order]);
  const people = sortRows(data?.contributors ?? [], csort.sort, (c, k) =>
    k === "author" ? c.author : k === "posts" ? c.posts : k === "likes" ? c.likes : k === "last" ? c.last : "");

  const like = async (s: Row) => {
    setErr("");
    const res = await fetch(`${BASE_PATH}/api/skills/${s.id}/like`, { method: "POST" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(json.error ?? res.statusText);
    setRows((a) => a.map((x) => (x.id === s.id ? { ...x, liked: json.liked, likeCount: json.likeCount, likedBy: json.likedBy } : x)));
  };
  const remove = async (s: Row) => {
    if (!window.confirm(`Delete "${s.title}"? Its screenshots and attachments go too.`)) return;
    const res = await fetch(`${BASE_PATH}/api/skills/${s.id}`, { method: "DELETE" });
    if (!res.ok) return setErr((await res.json().catch(() => ({}))).error ?? res.statusText);
    reload();
  };
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <main className="wrap wide">
      <TopBar me={me} active="skills" />
      <h2 style={{ margin: "4px 0 2px" }}>Skills</h2>
      <p className="hint">
        AI and automation skills the team shares — prompts, Claude skills, scripts, how-tos. Who posted is recorded from the
        {" "}Microsoft sign-in; press ♥ to like, press again to take it back.
      </p>

      {data && data.contributors.length > 0 && (
        <div className="table-scroll" style={{ maxWidth: 640, marginBottom: 14 }}>
          <table>
            <thead><tr>
              <SortTh label="Person" k="author" sort={csort.sort} onSort={csort.toggle} />
              <SortTh label="Skills posted" k="posts" sort={csort.sort} onSort={csort.toggle} className="num" />
              <SortTh label="Likes received" k="likes" sort={csort.sort} onSort={csort.toggle} className="num" />
              <SortTh label="Last post" k="last" sort={csort.sort} onSort={csort.toggle} />
            </tr></thead>
            <tbody>
              {people.map((c) => (
                <tr key={c.author} className={person === c.author ? "picked" : ""} style={{ cursor: "pointer" }} onClick={() => setPerson(person === c.author ? "" : c.author)} title="Show only this person's skills">
                  <td>{shortName(c.author)}</td><td className="num">{c.posts}</td><td className="num">{c.likes}</td><td>{day(c.last)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="filters" style={{ alignItems: "center" }}>
        {!form && <button className="btn primary" onClick={() => setForm("new")} disabled={shared} title={shared ? "Sign in with your own Microsoft account to post" : ""}>+ Share a skill</button>}
        <div className="seg">
          {["All", ...CATEGORIES].map((c) => <button key={c} className={cat === c ? "on" : ""} onClick={() => setCat(c)}>{c}</button>)}
        </div>
        <div className="seg">
          <button className={order === "new" ? "on" : ""} onClick={() => setOrder("new")}>Newest</button>
          <button className={order === "liked" ? "on" : ""} onClick={() => setOrder("liked")}>Most liked</button>
        </div>
        <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        {person && <button className="btn" onClick={() => setPerson("")}>Only {shortName(person)} ✕</button>}
      </div>

      {form && (
        <SkillForm
          edit={form === "new" ? null : form}
          onCancel={() => setForm(null)}
          onDone={() => { setForm(null); reload(); }}
        />
      )}

      <ErrorBox error={error || err} />
      <Loading on={loading && !data} />
      {data && list.length === 0 && <p className="muted">{rows.length ? "Nothing matches." : "No skills yet — be the first to share one."}</p>}

      <div className="skill-list">
        {list.map((s) => {
          const isOpen = open.has(s.id);
          return (
            <article key={s.id} className="panel skill-card">
              <div className="skill-head">
                <div style={{ minWidth: 0 }}>
                  <h3 className="clickable" onClick={() => toggle(s.id)}>{isOpen ? "▾" : "▸"} {s.title}</h3>
                  <div className="muted small">
                    <span className="status">{s.category}</span> {shortName(s.author)} · {day(s.createdAt)}{s.updatedAt ? ` · edited ${day(s.updatedAt)}` : ""}
                    {(s.images.length > 0 || s.files.length > 0) && ` · ${s.images.length ? `🖼 ${s.images.length}` : ""} ${s.files.length ? `📎 ${s.files.length}` : ""}`}
                    {(s.comments?.length ?? 0) > 0 && ` · 💬 ${s.comments!.length}`}
                  </div>
                </div>
                <button
                  className={`btn like${s.liked ? " on" : ""}`}
                  onClick={() => like(s)}
                  disabled={shared}
                  title={s.likedBy.length ? `Liked by ${s.likedBy.map(shortName).join(", ")}` : "Like"}
                >{s.liked ? "♥" : "♡"} {s.likeCount}</button>
              </div>
              {s.summary && <p style={{ margin: "6px 0 0" }}>{s.summary}</p>}
              {isOpen && (
                <div style={{ marginTop: 10 }}>
                  {s.body && <pre className="skill-body">{s.body}</pre>}
                  {s.images.length > 0 && (
                    <div className="skill-thumbs">
                      {s.images.map((f) => (
                        <a key={f.id} className="thumb big" href={`${BASE_PATH}/api/skills/file/${f.id}`} target="_blank" rel="noopener noreferrer">
                          <img src={`${BASE_PATH}/api/skills/file/${f.id}`} alt={f.name} />
                        </a>
                      ))}
                    </div>
                  )}
                  {s.files.length > 0 && (
                    <ul className="skill-files">
                      {s.files.map((f) => <li key={f.id}><a href={`${BASE_PATH}/api/skills/file/${f.id}`}>📎 {f.name}</a> <span className="muted small">{kb(f.size)}</span></li>)}
                    </ul>
                  )}
                  <Comments
                    skill={s}
                    me={data?.me ?? ""}
                    isAccounts={!!me?.isAccounts}
                    readOnly={shared}
                    onChange={(comments) => setRows((a) => a.map((x) => (x.id === s.id ? { ...x, comments } : x)))}
                  />
                  {s.mine && (
                    <div className="filters" style={{ marginTop: 8 }}>
                      <button className="btn" onClick={() => { setForm({ id: s.id, title: s.title, category: s.category, summary: s.summary, body: s.body, images: s.images, files: s.files }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</button>
                      <button className="btn danger-btn" onClick={() => remove(s)}>Delete</button>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </main>
  );
}

/** Comments under a skill (owner, 16 Oct 2026): anyone signed in personally can write; the writer, the skill's
 *  poster or Accounts can delete. Ctrl+Enter posts. */
function Comments({ skill, me, isAccounts, readOnly, onChange }: {
  skill: Row; me: string; isAccounts: boolean; readOnly: boolean; onChange: (c: SkillComment[]) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const list = skill.comments ?? [];
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true); setErr("");
    try {
      const res = await fetch(`${BASE_PATH}/api/skills/${skill.id}/comments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      onChange(json.comments); setText("");
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const del = async (c: SkillComment) => {
    if (!window.confirm("Delete this comment?")) return;
    const res = await fetch(`${BASE_PATH}/api/skills/${skill.id}/comments/${c.id}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(json.error ?? res.statusText);
    onChange(json.comments);
  };
  const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Australia/Sydney" });
  return (
    <div className="skill-comments">
      <h4>💬 Comments ({list.length})</h4>
      {list.map((c) => (
        <div key={c.id} className="skill-comment">
          <div className="muted small">
            <b>{shortName(c.author)}</b> · {when(c.at)}
            {(isAccounts || c.author === me || skill.author === me) && <button className="linkbtn" onClick={() => del(c)}>delete</button>}
          </div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{c.text}</div>
        </div>
      ))}
      {!readOnly && (
        <div className="skill-comment-new">
          <textarea
            rows={2}
            value={text}
            placeholder="Write a comment… (Ctrl+Enter to post)"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); }}
          />
          <button className="btn primary" onClick={send} disabled={busy || !text.trim()}>{busy ? "Posting…" : "Comment"}</button>
        </div>
      )}
      {err && <div className="error">{err}</div>}
    </div>
  );
}
