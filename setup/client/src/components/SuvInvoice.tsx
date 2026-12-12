// SUV schedule → draft invoice (owner, 16 Nov 2026). Upload the SUV Excel (SUV tab only), tick this month's groups
// (one per green subtotal row), create one DRAFT invoice in SOR for "w Sydney University Village - Camperdown".
// The server rebuilds the invoice from the file (server/suv.ts); this screen sends the token, the ticked groups and
// "Requested by".
import { useRef, useState } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertCircle, CheckCircle2, FileSpreadsheet } from "lucide-react";

type Line = { row: number; description: string; hours: number; rate: number; amount: number; urgent: boolean; day: number; month: number; year: number };
type Group = {
  id: number; lines: Line[]; skipped: { row: number; text: string; why: string }[]; firstRow: number; lastRow: number;
  subtotal: number; hours: number; checkTotal: number | null; checkRow: number | null; from: string; to: string;
  workMonth: string; already: string | null;
};
type Preview = {
  token: string; sheet: string; contactName: string; requestedBy: string; referencePrefix: string; date: string; dueDate: string;
  lastInvoice: string | null; accountCode: string | null; groups: Group[];
};
type Created = { invoiceId: string; invoiceNumber: string; subTotal: number; total: number };

const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const r2 = (n: number) => Math.round(n * 100) / 100;
const dkey = (l: Line) => l.year * 10000 + l.month * 100 + l.day;
// same order as the server: urgent last, then date, then sheet row
const orderLines = (ls: Line[]) => [...ls].sort((a, b) => Number(a.urgent) - Number(b.urgent) || dkey(a) - dkey(b) || a.row - b.row);
const ymd = (s: string) => s.split("/").reverse().join("");
const groupOk = (g: Group) => g.checkTotal == null || Math.abs(g.checkTotal - g.subtotal) < 0.01;

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try { return JSON.parse(text).error ?? text; } catch { return text || res.statusText; }
}

export function SuvInvoice({ mode, connected }: { mode: string; connected: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [requestedBy, setRequestedBy] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [dupOk, setDupOk] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [deleted, setDeleted] = useState("");
  const [drag, setDrag] = useState(false);

  const reset = () => { setPreview(null); setCreated(null); setDeleted(""); setError(""); setDupOk(false); setPicked([]); if (input.current) input.current.value = ""; };

  // what the draft will hold (the server builds it again from the file)
  const sel = preview ? preview.groups.filter((g) => picked.includes(g.id)) : [];
  const subtotal = r2(sel.reduce((s, g) => s + g.subtotal, 0));
  const hours = r2(sel.reduce((s, g) => s + g.hours, 0));
  const lineCount = sel.reduce((s, g) => s + g.lines.length, 0);
  const totalOk = sel.every(groupOk);
  const anyDup = sel.some((g) => g.already);
  const from = sel.map((g) => g.from).sort((a, b) => ymd(a).localeCompare(ymd(b)))[0] ?? "";
  const to = sel.map((g) => g.to).sort((a, b) => ymd(b).localeCompare(ymd(a)))[0] ?? "";
  const workMonth = sel.length ? sel.reduce((a, g) => (ymd(g.to) > ymd(a.to) ? g : a)).workMonth : "";
  const skipped = sel.flatMap((g) => g.skipped);
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const upload = async (file: File) => {
    reset();
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiFetch("/api/suv/parse", { method: "POST", body: fd, headers: { "X-App-Mode": mode } });
      if (!res.ok) throw new Error(await readError(res));
      const p: Preview = await res.json();
      setPreview(p);
      setRequestedBy(p.requestedBy);
      setPicked(p.groups.filter((g) => !g.already).map((g) => g.id)); // the groups not invoiced yet
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!preview || !sel.length) return;
    if (!window.confirm(`Create a DRAFT invoice in Xero (SOR) for ${preview.contactName}: ${lineCount} lines, ${money(subtotal)} + GST?`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/suv/create", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-App-Mode": mode },
        body: JSON.stringify({ token: preview.token, requestedBy, groupIds: picked, confirmDuplicate: dupOk }),
      });
      if (!res.ok) throw new Error(await readError(res));
      setCreated(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!created || !window.confirm(`Delete draft ${created.invoiceNumber} in Xero?`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/suv/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-App-Mode": mode },
        body: JSON.stringify({ invoiceId: created.invoiceId }),
      });
      if (!res.ok) throw new Error(await readError(res));
      setDeleted((await res.json()).deleted);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 border-t pt-8 mt-10">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Invoice Draft</h2>
        <p className="text-muted-foreground text-sm">
          Upload the SUV schedule Excel (SUV tab). Tick this month&apos;s groups (one per green subtotal row) to put on one
          draft invoice for w Sydney University Village - Camperdown (SOR).
        </p>
      </div>

      {mode !== "SOR" ? (
        <p className="text-sm text-muted-foreground">Choose SOR at the top to use this.</p>
      ) : !connected ? (
        <p className="text-sm text-muted-foreground">Connect SOR to Xero first.</p>
      ) : (
        <div className="space-y-2">
          <input ref={input} type="file" accept=".xlsx,.xlsm,.xls" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} data-testid="input-suv-file" />
          {/* drop the Excel here or click (owner, 16 Nov 2026) */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => !busy && input.current?.click()}
            onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !busy) input.current?.click(); }}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (!f || busy) return;
              if (!/\.(xlsx|xlsm|xls)$/i.test(f.name)) { setError("Drop an Excel file (.xlsx)."); return; }
              upload(f);
            }}
            className={"flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center cursor-pointer transition-colors " +
              (drag ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/40")}
            data-testid="dropzone-suv"
          >
            <FileSpreadsheet className="h-8 w-8 text-muted-foreground" />
            <div className="font-semibold">{busy && !preview ? "Reading…" : "Drop the SUV Excel here, or click to choose"}</div>
            <div className="text-sm text-muted-foreground">.xlsx — SUV tab, this month&apos;s groups</div>
          </div>
          {preview && !created && <Button variant="ghost" onClick={reset}>Clear</Button>}
        </div>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {preview && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div><div className="text-muted-foreground">Contact</div><div className="font-medium">{preview.contactName}</div></div>
            <div><div className="text-muted-foreground">Issue / due date</div><div className="font-medium">{dmy(preview.date)} / {dmy(preview.dueDate)}</div></div>
            <div><div className="text-muted-foreground">Reference</div><div className="font-medium">{preview.referencePrefix}{workMonth ? ` [${workMonth}]` : ""}</div></div>
            <div><div className="text-muted-foreground">Copied from</div><div className="font-medium">{preview.lastInvoice ?? "—"}{preview.accountCode ? ` (account ${preview.accountCode})` : ""}</div></div>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-medium">This month&apos;s groups on the SUV tab — tick the ones for this invoice</div>
            {preview.groups.map((g) => (
              <label key={g.id} className={"flex flex-wrap items-center gap-x-3 gap-y-1 border rounded-md px-3 py-2 text-sm cursor-pointer" + (picked.includes(g.id) ? " border-primary bg-primary/5" : "")}>
                <input type="checkbox" checked={picked.includes(g.id)} onChange={() => toggle(g.id)} disabled={!!created} data-testid={`check-suv-group-${g.id}`} />
                <b>{g.from === g.to ? g.from : `${g.from} ~ ${g.to}`}</b>
                <span>{g.lines.length} lines · {g.hours} hrs · {money(g.subtotal)} + GST</span>
                <span className="text-muted-foreground">rows {g.firstRow}–{g.lastRow}</span>
                {g.checkTotal == null
                  ? <span className="text-amber-700">no subtotal row yet</span>
                  : groupOk(g)
                    ? <span className="text-green-700">matches sheet total</span>
                    : <span className="text-red-700 font-medium">sheet total {money(g.checkTotal)} — does not match</span>}
                {g.already && <span className="text-red-700 font-medium">already invoiced: {g.already}</span>}
              </label>
            ))}
          </div>

          {skipped.length > 0 && (
            <p className="text-sm text-amber-700">Left out (no hours): {skipped.map((s) => `row ${s.row} ${s.text}`).join(" · ")}</p>
          )}
          {anyDup && (
            <label className="flex items-center gap-2 text-sm text-red-700">
              <input type="checkbox" checked={dupOk} onChange={(e) => setDupOk(e.target.checked)} disabled={!!created} /> A ticked group is already invoiced — make the draft anyway
            </label>
          )}

          <label className="text-sm flex items-center gap-2">
            Requested by
            <input className="border rounded px-2 py-1 w-64" value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} disabled={!!created} />
          </label>

          {sel.length > 0 && (
            <div className="overflow-x-auto border rounded-md">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50">
                  <tr><th className="text-left p-2">Description</th><th className="text-right p-2">Qty</th><th className="text-right p-2">Price</th><th className="text-right p-2">Amount</th><th className="text-right p-2 text-muted-foreground">Row</th></tr>
                </thead>
                <tbody>
                  <tr className="border-t"><td className="p-2 whitespace-pre-line text-muted-foreground" colSpan={5}>{requestedBy.trim() ? `Requested by ${requestedBy.trim()}\n` : ""}({from}~{to})</td></tr>
                  {orderLines(sel.flatMap((g) => g.lines)).map((l) => (
                    <tr key={l.row} className={"border-t" + (l.urgent ? " bg-amber-50" : "")}>
                      <td className="p-2 whitespace-pre-line">{l.description}</td>
                      <td className="p-2 text-right">{l.hours}</td>
                      <td className="p-2 text-right">{l.rate.toFixed(2)}</td>
                      <td className="p-2 text-right">{l.amount.toFixed(2)}</td>
                      <td className="p-2 text-right text-muted-foreground">{l.row}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-medium"><td className="p-2">Subtotal ({lineCount} lines)</td><td className="p-2 text-right">{hours}</td><td /><td className="p-2 text-right">{subtotal.toFixed(2)}</td><td /></tr>
                </tbody>
              </table>
            </div>
          )}

          {!created ? (
            <Button onClick={create} disabled={busy || !sel.length || !totalOk || (anyDup && !dupOk)} data-testid="button-suv-create">
              {busy ? "Creating…" : `Create draft invoice in Xero${sel.length ? ` — ${money(subtotal)} + GST` : ""}`}
            </Button>
          ) : (
            <Alert className={deleted ? "" : "bg-green-50 border-green-200"}>
              <CheckCircle2 className="h-4 w-4" />
              <AlertTitle>{deleted ? `${deleted} deleted` : `Draft ${created.invoiceNumber} created — ${money(created.total)} incl. GST`}</AlertTitle>
              <AlertDescription className="flex gap-2 mt-2">
                {!deleted && <Button size="sm" variant="outline" onClick={undo} disabled={busy}>Delete this draft</Button>}
                <Button size="sm" variant="ghost" onClick={reset}>New file</Button>
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}
    </section>
  );
}
