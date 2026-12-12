// Home (Sue & Jason weekly sheet) — owner, 18 Nov 2026: drop the photo of the handwritten week list and the weekly
// Excel (new format) downloads by itself. Dropping a weekly Excel on the same box adds its customers to the list the
// photo reader uses (server/home.ts).
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertCircle, CheckCircle2, Image as ImageIcon } from "lucide-react";

type Result = {
  fileName: string; xlsx: string; sunday: string; weekCode: string; number: number; lines: number; extras: number;
  cash: number; invoice: number; commission: number; advance: number | null;
  written: { cash: number | null; invoice: number | null; commission: number | null; settlement: number | null };
  warnings: string[];
  rows: { date: string; written: string; name: string; price: number; invoice: number | null; check: string; note: string }[];
};

const money = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 2 }));
const dmy = (iso: string) => iso.split("-").reverse().join("/");

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try { return JSON.parse(text).error ?? text; } catch { return text || res.statusText; }
}

/** Phone photos are large: send at most 2000 px on the long side as JPEG. */
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => bad(new Error("This photo cannot be opened here. Use a JPG or PNG."));
      i.src = url;
    });
    const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("Could not prepare the photo."))), "image/jpeg", 0.9));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function download(name: string, base64: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.ms-excel.sheet.macroEnabled.12" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function HomeWeek() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [list, setList] = useState<{ count: number; last: string | null } | null>(null);

  const loadList = () => fetch("/api/home/customers").then((r) => r.json()).then(setList).catch(() => undefined);
  useEffect(() => { loadList(); }, []);

  const handle = async (file: File) => {
    setError(""); setInfo(""); setResult(null);
    const isExcel = /\.(xlsx|xlsm)$/i.test(file.name);
    const isImage = file.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!isExcel && !isImage) { setError("Drop a photo (JPG / PNG) of the week list, or a weekly Excel file."); return; }
    try {
      const fd = new FormData();
      if (isExcel) {
        setBusy("Adding customers…");
        fd.append("file", file);
        const res = await apiFetch("/api/home/customers", { method: "POST", body: fd });
        if (!res.ok) throw new Error(await readError(res));
        const j = await res.json();
        setInfo(`${j.added} customers read from ${file.name} — the list now has ${j.count}.`);
        loadList();
      } else {
        setBusy("Reading the photo… (about 30–60 seconds)");
        fd.append("file", await shrink(file), "photo.jpg");
        const res = await apiFetch("/api/home/photo", { method: "POST", body: fd });
        if (!res.ok) throw new Error(await readError(res));
        const j: Result = await res.json();
        setResult(j);
        download(j.fileName, j.xlsx);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
      if (input.current) input.current.value = "";
    }
  };

  const differs = (a: number, b: number | null) => b != null && Math.abs(a - b) >= 1;
  const settlement = result ? result.invoice - result.commission - (result.advance ?? 0) : 0;

  return (
    <section className="space-y-4 border-t pt-8 mt-10">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Home</h2>
        <p className="text-muted-foreground text-sm">
          Drop the photo of the handwritten week list (Sue &amp; Jason). The weekly Excel in the new format downloads by itself —
          names and addresses come from the earlier weekly files. Check the pink lines before using it.
        </p>
      </div>

      <input ref={input} type="file" accept="image/*,.xlsx,.xlsm" className="hidden" onChange={(e) => e.target.files?.[0] && handle(e.target.files[0])} data-testid="input-home-file" />
      <div
        role="button"
        tabIndex={0}
        onClick={() => !busy && input.current?.click()}
        onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !busy) input.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f && !busy) handle(f); }}
        className={"flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center cursor-pointer transition-colors " +
          (drag ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/40")}
        data-testid="dropzone-home"
      >
        <ImageIcon className="h-8 w-8 text-muted-foreground" />
        <div className="font-semibold">{busy || "Drop the week photo here, or click to choose"}</div>
        <div className="text-sm text-muted-foreground">
          JPG / PNG photo → Excel. A weekly Excel (.xlsx / .xlsm) here updates the customer list
          {list ? ` (now ${list.count} customers${list.last ? `, newest file ${list.last.slice(0, 2)}/${list.last.slice(2, 4)}/${list.last.slice(4)}` : ""})` : ""}.
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {info && <p className="text-sm text-green-700">{info}</p>}

      {result && (
        <div className="space-y-3">
          <Alert className="bg-green-50 border-green-200">
            <CheckCircle2 className="h-4 w-4" />
            <AlertTitle>{result.fileName} downloaded</AlertTitle>
            <AlertDescription>
              Week ending {dmy(result.sunday)} ({result.weekCode}) · {result.lines} lines + {result.extras} extra ·{" "}
              <button className="underline" onClick={() => download(result.fileName, result.xlsx)}>download again</button>
            </AlertDescription>
          </Alert>

          <table className="text-sm border rounded-md">
            <thead className="bg-secondary/50"><tr><th className="text-left p-2"></th><th className="text-right p-2">Excel</th><th className="text-right p-2">On the photo</th></tr></thead>
            <tbody>
              {([["Cash", result.cash, result.written.cash], ["Invoice", result.invoice, result.written.invoice], ["Commission", result.commission, result.written.commission]] as const).map(([k, a, b]) => (
                <tr key={k} className={"border-t" + (differs(a, b) ? " bg-red-50 text-red-700 font-medium" : "")}>
                  <td className="p-2">{k}</td><td className="p-2 text-right">{money(a)}</td><td className="p-2 text-right">{money(b)}</td>
                </tr>
              ))}
              <tr className="border-t"><td className="p-2">Advance (선지급금)</td><td className="p-2 text-right">{money(result.advance)}</td><td /></tr>
              <tr className="border-t font-medium"><td className="p-2">This week (정산)</td><td className="p-2 text-right">{money(settlement)}</td><td className="p-2 text-right">{money(result.written.settlement)}</td></tr>
            </tbody>
          </table>

          {result.warnings.length > 0 && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Check these lines (pink in the Excel)</AlertTitle>
              <AlertDescription><ul className="list-disc pl-4">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul></AlertDescription>
            </Alert>
          )}

          <div className="overflow-x-auto border rounded-md">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50">
                <tr><th className="text-left p-2">Day</th><th className="text-left p-2">On the photo</th><th className="text-left p-2">Customer</th><th className="text-right p-2">Price</th><th className="text-right p-2">Invoice</th><th className="text-left p-2">Note</th></tr>
              </thead>
              <tbody>
                {result.rows.map((r, i) => (
                  <tr key={i} className={"border-t" + (r.check ? " bg-red-50" : "")}>
                    <td className="p-2">{dmy(r.date).slice(0, 5)}</td>
                    <td className="p-2">{r.written}</td>
                    <td className="p-2">{r.name}{r.check ? <span className="text-red-700"> — {r.check}</span> : null}</td>
                    <td className="p-2 text-right">{money(r.price)}</td>
                    <td className="p-2 text-right">{r.invoice ? money(r.invoice) : ""}</td>
                    <td className="p-2">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
