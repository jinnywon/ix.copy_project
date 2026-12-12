// Read-only: references on repeating invoices and awaiting-payment (AUTHORISED) sales invoices, per org.
import fs from "node:fs";
process.chdir("C:/Users/dudeo/OneDrive/Document/GitHub/xero-accounts");
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const out = {};
for (const org of ["TPM", "TCCS", "SOR", "TF"]) {
  const tok = await fetch("https://identity.xero.com/connect/token", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(env[`XERO_${org}_CLIENT_ID`] + ":" + env[`XERO_${org}_CLIENT_SECRET`]).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  }).then((r) => r.json());
  const h = { Authorization: "Bearer " + tok.access_token, "xero-tenant-id": env[`XERO_${org}_TENANT_ID`], Accept: "application/json" };
  const rep = (await fetch("https://api.xero.com/api.xro/2.0/RepeatingInvoices", { headers: h }).then((r) => r.json())).RepeatingInvoices ?? [];
  const repeating = rep.filter((r) => r.Type === "ACCREC" && r.Status !== "DELETED").map((r) => ({ ref: r.Reference ?? "", contact: r.Contact?.Name ?? "" }));
  const inv = [];
  for (let p = 1; p <= 10; p++) {
    const u = new URL("https://api.xero.com/api.xro/2.0/Invoices");
    u.searchParams.set("where", 'Type=="ACCREC"');
    u.searchParams.set("Statuses", "AUTHORISED");
    u.searchParams.set("summaryOnly", "true");
    u.searchParams.set("page", String(p));
    u.searchParams.set("pageSize", "1000");
    let r = await fetch(u, { headers: h });
    if (r.status === 429) { await new Promise((s) => setTimeout(s, 5000)); r = await fetch(u, { headers: h }); }
    const b = (await r.json()).Invoices ?? [];
    inv.push(...b);
    if (b.length < 1000) break;
  }
  const awaiting = inv.map((d) => ({ ref: d.Reference ?? "", contact: d.Contact?.Name ?? "", number: d.InvoiceNumber ?? "" }));
  out[org] = { repeating, awaiting };
  console.log(org, "repeating", repeating.length, "awaiting", awaiting.length);
}
fs.writeFileSync("- growth/_inputs/xa-refs.json", JSON.stringify(out));
