"use client";

import { useEffect, useRef, useState } from "react";
import { ErrorBox } from "../ui/shared";
import { BASE_PATH } from "@/lib/base";
import { CATEGORIES, IMAGE_TYPES, LIMITS, type SkillFile } from "@/lib/skills";

// Share / edit a skill. Screenshots: paste (Ctrl+V) anywhere in the form, drag them in, or pick files.
// Other files (SKILL.md, scripts, zip …) go in as attachments the same way.

export interface EditSkill { id: string; title: string; category: string; summary: string; body: string; images: SkillFile[]; files: SkillFile[] }

interface NewFile { key: string; file: File; url?: string }

export function SkillForm({ edit, onDone, onCancel }: { edit: EditSkill | null; onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState(edit?.title ?? "");
  const [category, setCategory] = useState(edit?.category ?? "AI");
  const [summary, setSummary] = useState(edit?.summary ?? "");
  const [body, setBody] = useState(edit?.body ?? "");
  const [keepImages, setKeepImages] = useState<SkillFile[]>(edit?.images ?? []);
  const [keepFiles, setKeepFiles] = useState<SkillFile[]>(edit?.files ?? []);
  const [images, setImages] = useState<NewFile[]>([]);
  const [files, setFiles] = useState<NewFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const pick = useRef<HTMLInputElement>(null);

  useEffect(() => () => images.forEach((i) => i.url && URL.revokeObjectURL(i.url)), [images]);

  const add = (list: File[]) => {
    const imgs: NewFile[] = [], other: NewFile[] = [];
    for (const f of list) {
      const named = f.name && f.name !== "image.png" ? f : new File([f], `screenshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${IMAGE_TYPES[f.type] ?? "png"}`, { type: f.type });
      const key = `${Date.now()}-${Math.random()}`;
      if (IMAGE_TYPES[f.type]) imgs.push({ key, file: named, url: URL.createObjectURL(named) });
      else other.push({ key, file: named });
    }
    if (imgs.length) setImages((a) => [...a, ...imgs]);
    if (other.length) setFiles((a) => [...a, ...other]);
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const list = [...e.clipboardData.files];
    if (!list.length) return; // plain text: normal paste
    e.preventDefault();
    add(list);
  };

  const save = async () => {
    setBusy(true); setError("");
    try {
      const fd = new FormData();
      fd.set("title", title); fd.set("category", category); fd.set("summary", summary); fd.set("body", body);
      fd.set("keepImages", JSON.stringify(keepImages.map((f) => f.id)));
      fd.set("keepFiles", JSON.stringify(keepFiles.map((f) => f.id)));
      images.forEach((i) => fd.append("images", i.file));
      files.forEach((i) => fd.append("files", i.file));
      const res = await fetch(`${BASE_PATH}/api/skills${edit ? `/${edit.id}` : ""}`, { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const imgCount = keepImages.length + images.length, fileCount = keepFiles.length + files.length;
  return (
    <div
      className={`panel skill-form${drag ? " drag" : ""}`}
      onPaste={onPaste}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); add([...e.dataTransfer.files]); }}
    >
      <h3 style={{ marginTop: 0 }}>{edit ? "Edit skill" : "Share a skill"}</h3>
      <div className="filters">
        <label style={{ flex: "1 1 320px" }}>Title
          <input value={title} maxLength={LIMITS.title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Claude prompt that drafts strata replies" />
        </label>
        <label>Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
      </div>
      <div className="filters">
        <label style={{ flex: "1 1 100%" }}>Short description (shown in the list)
          <input value={summary} maxLength={LIMITS.summary} onChange={(e) => setSummary(e.target.value)} placeholder="What it does, in one line" />
        </label>
      </div>
      <label className="skill-label">How to use it / the prompt / steps
        <textarea className="paste" rows={10} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Paste the prompt, the SKILL.md text or the steps here. Screenshots: just press Ctrl+V here." />
      </label>

      <div className="skill-drop" onClick={() => pick.current?.click()}>
        <b>📋 Ctrl+V to paste a screenshot</b> · drag files here · or click to pick
        <span className="muted"> — screenshots {imgCount}/{LIMITS.images} (5 MB each), attachments {fileCount}/{LIMITS.files} (10 MB each)</span>
        <input ref={pick} type="file" multiple hidden onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </div>

      {(keepImages.length > 0 || images.length > 0) && (
        <div className="skill-thumbs">
          {keepImages.map((f) => (
            <div key={f.id} className="thumb">
              <img src={`${BASE_PATH}/api/skills/file/${f.id}`} alt={f.name} />
              <button className="x" title="Remove" onClick={() => setKeepImages((a) => a.filter((x) => x.id !== f.id))}>✕</button>
            </div>
          ))}
          {images.map((i) => (
            <div key={i.key} className="thumb">
              <img src={i.url} alt={i.file.name} />
              <button className="x" title="Remove" onClick={() => setImages((a) => a.filter((x) => x.key !== i.key))}>✕</button>
            </div>
          ))}
        </div>
      )}
      {(keepFiles.length > 0 || files.length > 0) && (
        <ul className="skill-files">
          {keepFiles.map((f) => <li key={f.id}>📎 {f.name} <button className="linkbtn" onClick={() => setKeepFiles((a) => a.filter((x) => x.id !== f.id))}>remove</button></li>)}
          {files.map((i) => <li key={i.key}>📎 {i.file.name} <button className="linkbtn" onClick={() => setFiles((a) => a.filter((x) => x.key !== i.key))}>remove</button></li>)}
        </ul>
      )}

      <ErrorBox error={error} />
      <div className="filters" style={{ marginTop: 10 }}>
        <button className="btn primary" onClick={save} disabled={busy || !title.trim()}>{busy ? "Saving…" : edit ? "Save changes" : "Post"}</button>
        <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <span className="hint" style={{ margin: 0 }}>Posted under your Microsoft account. Only you (or Accounts) can edit or delete it.</span>
      </div>
    </div>
  );
}
