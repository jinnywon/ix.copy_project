// Home (Sue & Jason weekly sheet) — owner, 18 Nov 2026: drop the photo of the handwritten week list → Claude reads it →
// the weekly Excel in the owner's 새형식 .xlsm (made from their checked file: tables, colour rules, guide sheet, macro) is
// downloaded. Names, addresses, Week and commission come from home_customers.json in the data folder (made from the
// earlier weekly files; dropping a weekly Excel on the same box adds to it). Nothing is written to Xero.
import type { Express, Request, Response, RequestHandler } from "express";
import fs from "fs";
import os from "os";
import { spawn } from "child_process";
import path from "path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import { dataDir } from "./storage";
import {
  buildHomeWeek, customerPromptList, homeFileName, mergeCustomers,
  type HomeCustomer, type HomeRow, type HomeWeek,
} from "../shared/homeWeek";

const MODEL = "claude-opus-5-5";
const customersFile = () => path.join(dataDir(), "home_customers.json");

export function loadCustomers(): HomeCustomer[] {
  try {
    return JSON.parse(fs.readFileSync(customersFile(), "utf8"));
  } catch {
    return [];
  }
}
function saveCustomers(cs: HomeCustomer[]) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(customersFile(), JSON.stringify(cs, null, 1));
}

// ---------------------------------------------------------------- reading the photo

const Entry = z.object({
  date: z.string().describe("YYYY-MM-DD of the day heading the line is under"),
  written_name: z.string().describe("the name as written (usually Korean), or the suburb if a place is written"),
  customer: z.number().int().nullable().describe("number of the matching customer in the list, or null if unsure"),
  customer_name: z.string().describe("that customer's name and address exactly as in the list (e.g. 'Tania — 1 Rushall St Pymble'), empty if none"),
  matched_by: z.enum(["name", "suburb", "none"]).describe("name = matched by the person's name, suburb = only a suburb was written, none = no match"),
  cash: z.number().nullable().describe("amount paid in cash (현금), else null"),
  invoice: z.number().nullable().describe("amount on invoice (인보이스), else null"),
  extra: z.number().nullable().describe("the N in 'price + N' (an extra on top of the clean), else null"),
  extra_invoice: z.boolean().describe("true when the extra is on invoice"),
  extra_note: z.string().describe("what the extra was for if written (e.g. 침대시트 = bed sheets, 오븐 = oven), empty if not written"),
  no_commission: z.boolean().describe("true when 노커미션 is written"),
  commission_percent: z.number().nullable().describe("a commission % written for this line (e.g. 15), else null"),
  note: z.string().describe("other words on the line, e.g. 미결, Acc, 다음번까지 입금; empty if none"),
});
const PhotoResult = z.object({
  entries: z.array(Entry),
  advance: z.number().nullable().describe("선지급 / 선지급금 amount in the bottom totals, else null"),
  written_totals: z.object({
    cash: z.number().nullable(),
    invoice: z.number().nullable(),
    commission: z.number().nullable(),
    settlement: z.number().nullable(),
  }).describe("totals written at the bottom (현금, 인보이스, 커미션, 정산), null when not written"),
});
type PhotoResult = z.infer<typeof PhotoResult>;

const SYSTEM = `You read a photo of a handwritten weekly list from a home-cleaning contractor (Korean handwriting) and return it as data.
Layout: a day heading like "11월 9(월)" (month 11, day 9, Monday), then one line per house: name, amount, how it was paid.
Rules:
- 현금 = cash, 인보이스 = invoice. "(Acc)" after 현금 means paid to the account: still cash, put "Acc" in note.
- "100 + 10" = price 100 plus an extra 10: cash or invoice is 100 (the price only) and extra is 10. Never add the extra into cash or invoice. The extra is paid the same way as the line unless written otherwise. If it says what the extra was (침대시트, 오븐 …), put that in extra_note.
- One name with two amounts on two lines joined by a bracket, each with its own payment word (e.g. 150 현금 / 70 인보이스) is one house: cash 150, invoice 70.
- 노커미션 = no commission. A percentage written on the line (e.g. 15%) is that line's commission: commission_percent 15. A ✓ tick means checked: ignore it. Keep other words (미결, 다음번까지 입금 …) in note.
- Names are English names written in Korean letters (마크 = Mark, 아담 = Adam, 레이첼 = Rachael), or a suburb for a house known by place (헌터스힐 = Hunters Hill, 칼링포드 = Carlingford). Choose the customer from the list by name and suburb; use null when no customer fits.
- Handwriting is messy: read the first word of a line as a name and compare it with the list by sound (칼리스티아 = Kallistia, 프란 = Fran). A suburb name is only used when it is written instead of a person's name.
- The bottom lines are the week's totals (현금 X + 인보이스 Y => Z, 커미션, 정산 A + 선지급 B => C). Your cash amounts plus cash extras must add up to the written cash total, and invoice amounts plus invoice extras to the written invoice total. If they do not, look again at unclear digits (3 and 7, 1 and 7, 5 and 6) and at the customer's usual price before answering.
- Read every line, in order. Use the year given. Do not invent lines or amounts.`;

export async function readPhoto(image: Buffer, mediaType: string, customers: HomeCustomer[], year: number): Promise<PhotoResult> {
  const client = new Anthropic(); // ANTHROPIC_API_KEY from the app settings
  const res = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "high", format: betaZodOutputFormat(PhotoResult) },
    system: SYSTEM,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: image.toString("base64") } },
        { type: "text", text: `Year: ${year}\n\nCustomer list (number. name — address (Week, usual price, last week on the sheet)); customers seen in recent weeks are the likely ones:\n${customerPromptList(customers)}` },
      ],
    }],
  });
  if (res.stop_reason === "refusal") throw new Error("The photo could not be read (declined). Try a clearer photo.");
  if (!res.parsed_output) throw new Error("The photo could not be read. Try a clearer photo.");
  return res.parsed_output;
}

// ---------------------------------------------------------------- the Excel (the owner's 새형식 .xlsm)

// The owner's checked file (18 Nov 2026: "너가 만들었어야 하는 방식") with the customer cells emptied is the template:
// home/home_xlsm.py (openpyxl, which the server's Python has for /compare) lays the week into it, so the file keeps
// the tables, colour rules, fonts, guide sheet and row-highlight macro exactly. exceljs cannot keep a macro.
function homeAssetDir(): string {
  const tries = [
    path.join(path.dirname(process.argv[1] ?? ""), "home"), // dist/index.cjs → dist/home
    path.join(process.cwd(), "dist", "home"),
    path.join(process.cwd(), "server", "home"), // npm run dev / tests
  ];
  const dir = tries.find((d) => fs.existsSync(path.join(d, "home_xlsm.py")));
  if (!dir) throw new Error("The Excel template is missing on the server.");
  return dir;
}

/** Runs the Python step; resolves with what it printed. */
function runPython(args: string[], input: string): Promise<string> {
  const bins = process.env.HOME_PYTHON ? [process.env.HOME_PYTHON] : process.platform === "win32" ? ["python", "py"] : ["python", "python3"]; // "python" = the one startup.sh pip-installs openpyxl into
  const attempt = (i: number): Promise<string> => new Promise((ok, bad) => {
    const p = spawn(bins[i], args, { stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    const out: Buffer[] = [];
    p.stdout.on("data", (d: Buffer) => out.push(d));
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", (e: NodeJS.ErrnoException) => (e.code === "ENOENT" && i + 1 < bins.length ? attempt(i + 1).then(ok, bad) : bad(e)));
    p.on("close", (code) => (code === 0 ? ok(Buffer.concat(out).toString("utf8")) : bad(new Error(`Excel step failed: ${err.trim().split("\n").pop()}`))));
    p.stdin.end(input);
  });
  return attempt(0);
}

export async function homeWorkbook(w: HomeWeek): Promise<Buffer> {
  const dir = homeAssetDir();
  const sun = Date.UTC(+w.sunday.slice(0, 4), +w.sunday.slice(5, 7) - 1, +w.sunday.slice(8, 10));
  const offset = (date: string) => Math.round((sun - Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10))) / 86400000);
  const rowOut = (r: HomeRow) => ({ name: r.name, address: r.address, week: r.week, price: r.price, invoice: r.invoice, rate: r.rate, check: r.check, excelNote: r.excelNote, offset: offset(r.date) });
  const job = {
    sheet: `Week ${w.weekCode === "W2" ? 2 : 1}`, number: w.number, sunday: w.sunday, advance: w.advance,
    days: w.days.map((d) => ({ offset: offset(d.date), rows: d.rows.map(rowOut) })),
    extras: w.extras.map(rowOut),
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  const out = path.join(tmp, "week.xlsm");
  try {
    await runPython([path.join(dir, "home_xlsm.py"), path.join(dir, "home_template.xlsm"), out], JSON.stringify(job));
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- customers from a weekly Excel

// exceljs cannot open the 새형식 .xlsm (tables + comments), so the same Python reads it (openpyxl).
export async function customersFromWorkbook(buf: Buffer, fileName: string): Promise<HomeCustomer[]> {
  const last = (fileName.match(/^(\d{8})/) ?? [])[1] ?? "";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  const file = path.join(tmp, /\.xlsm$/i.test(fileName) ? "week.xlsm" : "week.xlsx");
  try {
    fs.writeFileSync(file, buf);
    const rows: { name: string; address: string; week: string; price: number | null; kFormula: string; kValue: number | null }[] =
      JSON.parse(await runPython([path.join(homeAssetDir(), "home_xlsm.py"), "--customers", file], ""));
    return rows.map((r) => {
      let rate = 0.2;
      if (r.kFormula) rate = Number((r.kFormula.match(/\*\s*([\d.]+)/) ?? [])[1] ?? 0.2);
      else if (r.kValue != null && r.price) rate = Math.round((r.kValue / r.price) * 100) / 100;
      else if (r.kValue == null) rate = 0;
      const address = r.address.replace(/\s*,\s*/g, " ").replace(/\s+/g, " ");
      return { name: r.name, address, week: r.week, price: r.price, rate, last };
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- routes

export function registerHomeRoutes(app: Express, upload: { single(name: string): RequestHandler }) {
  app.get("/api/home/customers", (_req: Request, res: Response) => {
    const cs = loadCustomers();
    res.json({ count: cs.length, last: cs.map((c) => c.last).sort((a, b) => (a.slice(4) + a.slice(2, 4) + a.slice(0, 2)).localeCompare(b.slice(4) + b.slice(2, 4) + b.slice(0, 2))).pop() ?? null });
  });

  // a weekly Excel (.xlsx / .xlsm): add its customers to the list
  app.post("/api/home/customers", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const file = (req as any).file as { buffer: Buffer; originalname: string } | undefined;
      if (!file) return res.status(400).json({ error: "Drop a weekly Excel file." });
      const more = await customersFromWorkbook(file.buffer, file.originalname);
      if (!more.length) return res.status(400).json({ error: "No customer rows (이름 / 주소 columns) found in that file." });
      const merged = mergeCustomers(loadCustomers(), more);
      saveCustomers(merged);
      res.json({ added: more.length, count: merged.length });
    } catch (e: any) {
      console.error("[home] customers:", e?.message ?? e);
      res.status(500).json({ error: "Could not read that Excel file." });
    }
  });

  // the photo: read it and return the weekly Excel
  app.post("/api/home/photo", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const file = (req as any).file as { buffer: Buffer; mimetype: string } | undefined;
      if (!file) return res.status(400).json({ error: "Drop a photo of the week list." });
      if (!/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) return res.status(400).json({ error: "Use a JPG or PNG photo." });
      if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "AI is not set up on ix." });
      const customers = loadCustomers();
      if (!customers.length) return res.status(400).json({ error: "No customer list yet. Drop last week's Excel on the box first." });
      const year = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric" }).format(new Date()));
      const read = await readPhoto(file.buffer, file.mimetype, customers, year);
      const week = buildHomeWeek(read.entries, customers, read.advance);
      const xlsx = await homeWorkbook(week);
      res.json({
        fileName: homeFileName(week),
        xlsx: xlsx.toString("base64"),
        sunday: week.sunday, weekCode: week.weekCode, number: week.number,
        lines: week.days.reduce((s, d) => s + d.rows.length, 0), extras: week.extras.length,
        cash: week.cash, invoice: week.invoice, commission: week.commission, advance: week.advance,
        written: read.written_totals, warnings: week.warnings,
        rows: [...week.days.flatMap((d) => d.rows), ...week.extras].map((r) => ({ date: r.date, written: r.written, name: r.name, price: r.price, invoice: r.invoice, check: r.check, note: r.note })),
      });
    } catch (e: any) {
      console.error("[home] photo:", e?.message ?? e);
      const msg = e instanceof Anthropic.APIError ? `AI error (${e.status})` : e?.message ?? "error";
      res.status(500).json({ error: "Could not make the Excel: " + msg });
    }
  });
}
