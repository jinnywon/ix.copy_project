// Read-only: every sales document line for a month, per org, with its account code — for revenue by account code.
// Usage: node scripts/revenue/by-account-gather.mjs 2026-08   → - growth/_inputs/by-account-2026-08.json
// Same documents as the Monthly sales total (lib/sales.ts): sales invoices AUTHORISED/PAID/VOIDED, minus credit notes,
// overpayments and prepayments (AUTHORISED/PAID), by document date.
import fs from "node:fs";
process.chdir(new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const month = process.argv[2] ?? "2026-08";
const [y, m] = month.split("-").map(Number);
const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
const range = `Date>=DateTime(${y},${m},1) AND Date<=DateTime(${y},${m},${last})`;
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));

async function getAll(h, path, key, params) {
  const out = [];
  for (let p = 1; p <= 30; p++) {
    const u = new URL(`https://api.xero.com/api.xro/2.0${path}`);
    for (const [k, v] of Object.entries({ ...params, page: String(p), pageSize: "1000" })) u.searchParams.set(k, v);
    let r;
    for (let t = 0; t < 5; t++) {
      r = await fetch(u, { headers: h });
      if (r.status !== 429) break;
      await new Promise((s) => setTimeout(s, 1000 * Number(r.headers.get("retry-after") ?? 5)));
    }
    if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
    const b = (await r.json())[key] ?? [];
    out.push(...b);
    if (b.length < 1000) break;
  }
  return out;
}

const out = { month, orgs: {} };
for (const org of ["TPM", "TCCS", "SOR", "TF"]) {
  const tok = await fetch("https://identity.xero.com/connect/token", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(env[`XERO_${org}_CLIENT_ID`] + ":" + env[`XERO_${org}_CLIENT_SECRET`]).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  }).then((r) => r.json());
  const h = { Authorization: "Bearer " + tok.access_token, "xero-tenant-id": env[`XERO_${org}_TENANT_ID`], Accept: "application/json" };
  const live = `(Status=="AUTHORISED" OR Status=="PAID")`;
  const accounts = (await getAll(h, "/Accounts", "Accounts", {})).map((a) => ({ code: a.Code ?? "", name: a.Name, type: a.Type }));
  const inv = await getAll(h, "/Invoices", "Invoices", { where: `Type=="ACCREC" AND ${range}`, Statuses: "AUTHORISED,PAID,VOIDED" });
  const cn = await getAll(h, "/CreditNotes", "CreditNotes", { where: `Type=="ACCRECCREDIT" AND ${live} AND ${range}` });
  const ov = await getAll(h, "/Overpayments", "Overpayments", { where: `Type=="RECEIVE-OVERPAYMENT" AND ${live} AND ${range}` });
  const pp = await getAll(h, "/Prepayments", "Prepayments", { where: `Type=="RECEIVE-PREPAYMENT" AND ${live} AND ${range}` });
  const lines = [];
  const add = (docs, kind, sign) => {
    for (const d of docs) {
      const date = (d.DateString ?? "").slice(0, 10);
      for (const l of d.LineItems ?? []) {
        const amt = Number(l.LineAmount ?? 0), tax = Number(l.TaxAmount ?? 0);
        const inclusive = d.LineAmountTypes === "Inclusive";
        lines.push({
          kind, sign, status: d.Status, date, number: d.InvoiceNumber ?? d.CreditNoteNumber ?? "", contact: d.Contact?.Name ?? "",
          reference: d.Reference ?? "", account: l.AccountCode ?? "", description: l.Description ?? "",
          net: inclusive ? amt - tax : amt, gross: inclusive ? amt : amt + tax,
        });
      }
    }
  };
  add(inv, "Invoice", 1);
  add(cn, "Credit note", -1);
  add(ov, "Overpayment", -1);
  add(pp, "Prepayment", -1);
  const sum = (docs, f) => docs.reduce((s, d) => s + Number(d[f] ?? 0), 0);
  out.orgs[org] = {
    accounts, lines,
    check: { gross: sum(inv, "Total") - sum([...cn, ...ov, ...pp], "Total"), net: sum(inv, "SubTotal") - sum([...cn, ...ov, ...pp], "SubTotal") },
  };
  console.log(org, "invoices", inv.length, "credits", cn.length + ov.length + pp.length, "lines", lines.length);
}
fs.writeFileSync(`- growth/_inputs/by-account-${month}.json`, JSON.stringify(out));
