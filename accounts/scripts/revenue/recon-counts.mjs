// Read-only: reconstruct monthly site counts from invoices that repeating templates generated in each month,
// using the same rules as lib/template-counts.ts (contact name of the invoice; FOC (Commercial) = its C1–C5 lines).
import fs from "node:fs";
process.chdir("C:/Users/dudeo/OneDrive/Document/GitHub/xero-accounts");
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const leadingDots = (n) => { const m = /^[\s-]*(\.+)/.exec(n); return m ? m[1].length : 0; };
const focSites = (lines) => lines.filter((l) => { const d = (l.Description ?? "").trim(); return /^c[1-5]\b/i.test(d) && !/sanitary|\bbins?\b|hygiene/i.test(d); }).length;

function classify(org, docs) {
  // one entry per repeating template that generated an invoice this month (first invoice seen)
  const byTpl = new Map();
  for (const d of docs) if (d.RepeatingInvoiceID && !byTpl.has(d.RepeatingInvoiceID)) byTpl.set(d.RepeatingInvoiceID, d);
  const out = { templates: byTpl.size };
  const add = (k, n = 1) => (out[k] = (out[k] ?? 0) + n);
  for (const d of byTpl.values()) {
    const name = (d.Contact?.Name ?? "").trim();
    if (org === "SOR") {
      if (/foc\s*\(commercial\)/i.test(name)) add("commercial", focSites(d.LineItems ?? []));
      else if (/foc\s*\(residential\)/i.test(name)) continue;
      else add(name.startsWith("*") ? "commercial" : "strata");
    } else if (org === "TF") {
      add(name.startsWith("_") ? "retail" : name.startsWith("*") ? "commercial" : "strata");
    } else {
      const dots = leadingDots(name);
      if (dots >= 4) { add("commercial"); add("residential"); } else if (dots >= 2) add("residential"); else add("commercial");
    }
  }
  return out;
}

for (const org of ["SOR", "TF", "TPM", "TCCS"]) {
  const tok = await fetch("https://identity.xero.com/connect/token", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(env[`XERO_${org}_CLIENT_ID`] + ":" + env[`XERO_${org}_CLIENT_SECRET`]).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  }).then((r) => r.json());
  const h = { Authorization: "Bearer " + tok.access_token, "xero-tenant-id": env[`XERO_${org}_TENANT_ID`], Accept: "application/json" };
  for (const m of [6, 7, 8]) {
    const last = new Date(Date.UTC(2026, m, 0)).getUTCDate();
    const inv = [];
    for (let p = 1; p <= 10; p++) {
      const u = new URL("https://api.xero.com/api.xro/2.0/Invoices");
      u.searchParams.set("where", `Type=="ACCREC" AND Date>=DateTime(2026,${m},1) AND Date<=DateTime(2026,${m},${last})`);
      u.searchParams.set("Statuses", "DRAFT,SUBMITTED,AUTHORISED,PAID");
      u.searchParams.set("page", String(p));
      u.searchParams.set("pageSize", "1000");
      let r = await fetch(u, { headers: h });
      if (r.status === 429) { await new Promise((s) => setTimeout(s, 5000)); r = await fetch(u, { headers: h }); }
      const j = await r.json();
      inv.push(...(j.Invoices ?? []));
      if ((j.Invoices ?? []).length < 1000) break;
    }
    console.log(org, `2026-0${m}`, JSON.stringify(classify(org, inv)));
  }
}
