// SUV schedule → draft sales invoice (owner, 16 Nov 2026). Upload the SUV Excel → preview (read only) → confirm →
// one DRAFT invoice for "w Sydney University Village - Camperdown" in SOR → written to suv_invoices.jsonl →
// "Delete this draft" undoes it while it is still a draft. The server keeps the parsed file and builds the invoice
// itself; the browser only sends the preview token and the "Requested by" name.
import type { Express, Request, Response, RequestHandler } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import * as XLSX from "xlsx";
import { getXeroClient } from "./xero-client";
import { dataDir } from "./storage";
import { SUV_CONTACT_NAME, parseSuvGroups, suvGroupsInMonth, combineSuvGroups, suvHeaderLine, suvReference, suvRequester, type SuvGroup, type Cell } from "../shared/suvSchedule";

type Template = {
  accountCode?: string;
  taxType?: string;
  itemCode?: string;
  tracking?: unknown[];
  brandingThemeID?: string;
  dueDays: number;
  reference?: string;
  requester: string;
  lastNumber?: string;
};
type Pending = { groups: SuvGroup[]; dups: Record<number, string>; mode: string; contactId: string; template: Template; fileName: string; at: number };

const pending = new Map<string, Pending>();
const PENDING_MS = 60 * 60 * 1000;
const auditFile = () => path.join(dataDir(), "suv_invoices.jsonl");

function sydneyToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
}
function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function isoOf(v: unknown): string | undefined {
  if (!v) return undefined;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v);
  const ms = s.match(/\/Date\((\d+)/);
  if (ms) return new Date(Number(ms[1])).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : undefined;
}
function who(req: Request): string {
  return String(req.headers["x-ms-client-principal-name"] ?? "unknown");
}
function audit(entry: Record<string, unknown>) {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(auditFile(), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
  } catch (e) {
    console.error("[suv] audit not written:", e instanceof Error ? e.message : e);
  }
}
function createdByTool(invoiceId: string): boolean {
  try {
    return fs.readFileSync(auditFile(), "utf8").split("\n").some((l) => {
      try { const j = JSON.parse(l); return j.action === "create" && j.invoiceId === invoiceId; } catch { return false; }
    });
  } catch {
    return false;
  }
}

export function registerSuvRoutes(app: Express, requireXeroAuth: RequestHandler, excelUpload: { single(name: string): RequestHandler }) {
  // Preview (reads Xero, writes nothing).
  app.post("/api/suv/parse", requireXeroAuth, excelUpload.single("file"), async (req: Request, res: Response) => {
    try {
      const mode = (req as any).appMode as string;
      if (mode !== "SOR") return res.status(400).json({ error: "SUV invoices are made in SOR. Choose SOR at the top first." });
      const file = (req as any).file as { buffer: Buffer; originalname: string } | undefined;
      if (!file) return res.status(400).json({ error: "Upload the SUV Excel file." });
      const wb = XLSX.read(file.buffer, { type: "buffer", cellDates: true });
      // SUV tab only (owner, 16 Nov 2026 — other tabs such as Sheet1 are scratch)
      const sheetName = wb.SheetNames.find((n) => /^suv$/i.test(n.trim()));
      if (!sheetName) return res.status(400).json({ error: 'No "SUV" tab in this file.' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null, raw: true }) as Cell[][];
      const today = sydneyToday();
      // groups (job rows up to each subtotal row) with a job this month — staff tick which go on the draft
      const groups = suvGroupsInMonth(parseSuvGroups(rows, Number(today.slice(0, 4))), today.slice(0, 7)).filter((g) => g.lines.length);
      if (!groups.length) return res.status(400).json({ error: `No SUV jobs for this month on the SUV tab (column E like "2811/ 1.75hr /14-Nov").` });

      const token = (req as any).xeroToken;
      const xero = getXeroClient();
      const contacts = (await xero.accountingApi.getContacts(token.tenantId, undefined, `Name=="${SUV_CONTACT_NAME}"`)).body.contacts ?? [];
      const contact = contacts.find((c: any) => c.contactStatus !== "ARCHIVED") ?? contacts[0];
      if (!contact?.contactID) return res.status(400).json({ error: `Contact "${SUV_CONTACT_NAME}" not found in SOR.` });

      // Last SUV invoices: copy account, tax, tracking, branding, due days, reference and "Requested by" from the newest;
      // and look for one that already has these jobs.
      const recent: any[] = (await xero.accountingApi.getInvoices(token.tenantId, undefined, 'Type=="ACCREC"', "Date DESC", undefined, undefined,
        [contact.contactID], ["DRAFT", "SUBMITTED", "AUTHORISED", "PAID"], 1)).body.invoices ?? [];
      const last = recent[0];
      const priced = (last?.lineItems ?? []).find((l: any) => Number(l.quantity) > 0 && Number(l.unitAmount) > 0);
      const lastDate = isoOf(last?.date), lastDue = isoOf(last?.dueDate);
      const template: Template = {
        accountCode: priced?.accountCode,
        taxType: priced?.taxType,
        itemCode: priced?.itemCode,
        tracking: priced?.tracking?.length ? priced.tracking.map((t: any) => ({ name: t.name, option: t.option })) : undefined,
        brandingThemeID: last?.brandingThemeID,
        dueDays: lastDate && lastDue ? Math.max(0, Math.round((Date.parse(lastDue) - Date.parse(lastDate)) / 86400000)) : 15,
        reference: last?.reference,
        requester: suvRequester(last?.lineItems?.[0]?.description),
        lastNumber: last?.invoiceNumber,
      };
      // a group whose jobs are already on an invoice (at least half of its lines)
      const dups: Record<number, string> = {};
      for (const g of groups) {
        const want = new Set(g.lines.map((l) => l.description.replace(/\s+/g, " ")));
        const dup = recent.find((inv) => {
          const have = (inv.lineItems ?? []).map((l: any) => String(l.description ?? "").replace(/\s+/g, " "));
          return have.filter((d: string) => want.has(d)).length >= Math.max(1, Math.ceil(want.size / 2));
        });
        if (dup) dups[g.id] = `${dup.invoiceNumber} (${dup.status})`;
        else if (g.invoiced) dups[g.id] = `${g.invoiced} (on the sheet)`;
      }

      const id = crypto.randomUUID();
      for (const [k, v] of pending) if (Date.now() - v.at > PENDING_MS) pending.delete(k);
      pending.set(id, { groups, dups, mode, contactId: contact.contactID, template, fileName: file.originalname, at: Date.now() });

      res.json({
        token: id,
        sheet: sheetName,
        contactName: contact.name,
        requestedBy: template.requester,
        referencePrefix: suvReference(template.reference, ""),
        date: today,
        dueDate: addDays(today, template.dueDays),
        lastInvoice: template.lastNumber ?? null,
        accountCode: template.accountCode ?? null,
        groups: groups.map((g) => ({ ...g, already: dups[g.id] ?? null })),
      });
    } catch (e: any) {
      console.error("[suv] parse:", e?.message ?? e);
      res.status(500).json({ error: "Could not read the SUV file or Xero: " + (e?.response?.body?.Message ?? e?.message ?? "error") });
    }
  });

  // Create the draft (the only write). Rebuilt here from the saved preview.
  app.post("/api/suv/create", requireXeroAuth, async (req: Request, res: Response) => {
    try {
      const { token: id, requestedBy, groupIds, confirmDuplicate } = req.body ?? {};
      const p = pending.get(String(id ?? ""));
      if (!p || Date.now() - p.at > PENDING_MS) return res.status(400).json({ error: "The preview has expired. Upload the file again." });
      if ((req as any).appMode !== p.mode) return res.status(400).json({ error: "The organisation changed since the preview. Upload the file again." });
      const ids = new Set(Array.isArray(groupIds) ? groupIds.map(Number) : []);
      const chosen = p.groups.filter((g) => ids.has(g.id));
      if (!chosen.length) return res.status(400).json({ error: "Tick at least one group." });
      const bad = chosen.find((g) => g.checkTotal != null && Math.abs(g.checkTotal - g.subtotal) >= 0.01);
      if (bad) return res.status(409).json({ error: `Rows ${bad.firstRow}–${bad.lastRow} do not add up to the sheet total. Check the sheet.` });
      const dupNote = chosen.map((g) => p.dups[g.id]).filter(Boolean);
      if (dupNote.length && confirmDuplicate !== true) return res.status(409).json({ error: `Already invoiced: ${dupNote.join(", ")}. Tick the box to make another one anyway.` });
      const parse = combineSuvGroups(chosen);

      const token = (req as any).xeroToken;
      const xero = getXeroClient();
      const t = p.template;
      const today = sydneyToday();
      const header = suvHeaderLine(String(requestedBy ?? t.requester ?? "").slice(0, 80), parse);
      const line = (description: string, quantity?: number, unitAmount?: number) => {
        const li: any = { description };
        if (quantity != null) {
          li.quantity = quantity;
          li.unitAmount = unitAmount;
          if (t.itemCode) li.itemCode = t.itemCode;
          if (t.accountCode) li.accountCode = t.accountCode;
          if (t.taxType) li.taxType = t.taxType;
          if (t.tracking) li.tracking = t.tracking;
        }
        return li;
      };
      const invoice: any = {
        type: "ACCREC",
        contact: { contactID: p.contactId },
        date: today,
        dueDate: addDays(today, t.dueDays),
        reference: suvReference(t.reference, parse.workMonth),
        lineAmountTypes: "Exclusive",
        status: "DRAFT",
        lineItems: [...(header ? [line(header)] : []), ...parse.lines.map((l) => line(l.description, l.hours, l.rate))],
      };
      if (t.brandingThemeID) invoice.brandingThemeID = t.brandingThemeID;

      const created = (await xero.accountingApi.createInvoices(token.tenantId, { invoices: [invoice] }, undefined, undefined, `suv-${id}`)).body.invoices?.[0];
      if (!created?.invoiceID) return res.status(500).json({ error: "Xero did not return the invoice." });
      pending.delete(id);
      audit({ action: "create", user: who(req), mode: p.mode, invoiceId: created.invoiceID, number: created.invoiceNumber, total: created.total, subtotal: created.subTotal, lines: parse.lines.length, rows: `${parse.firstRow}-${parse.lastRow}`, file: p.fileName });
      res.json({ invoiceId: created.invoiceID, invoiceNumber: created.invoiceNumber, subTotal: created.subTotal, total: created.total, status: created.status });
    } catch (e: any) {
      console.error("[suv] create:", e?.message ?? e);
      res.status(500).json({ error: "Xero did not create the draft: " + (e?.response?.body?.Elements?.[0]?.ValidationErrors?.[0]?.Message ?? e?.response?.body?.Message ?? e?.message ?? "error") });
    }
  });

  // Undo: delete a draft this tool made, only while it is still a draft.
  app.post("/api/suv/delete", requireXeroAuth, async (req: Request, res: Response) => {
    try {
      const invoiceId = String(req.body?.invoiceId ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(invoiceId) || !createdByTool(invoiceId)) return res.status(400).json({ error: "Only drafts made by this SUV tool can be deleted here." });
      const token = (req as any).xeroToken;
      const xero = getXeroClient();
      const inv = (await xero.accountingApi.getInvoice(token.tenantId, invoiceId)).body.invoices?.[0];
      if (!inv) return res.status(404).json({ error: "Invoice not found in Xero." });
      if (String(inv.status) !== "DRAFT") return res.status(409).json({ error: `${inv.invoiceNumber} is ${inv.status}, not a draft any more — change it in Xero.` });
      await xero.accountingApi.updateInvoice(token.tenantId, invoiceId, { invoices: [{ status: "DELETED" as any }] });
      audit({ action: "delete", user: who(req), invoiceId, number: inv.invoiceNumber });
      res.json({ deleted: inv.invoiceNumber });
    } catch (e: any) {
      console.error("[suv] delete:", e?.message ?? e);
      res.status(500).json({ error: "Could not delete the draft: " + (e?.response?.body?.Message ?? e?.message ?? "error") });
    }
  });
}
