// One-time Azure setup for ix.timelesscommercial.com.au/accounts. Run it yourself (needs `az login` as an admin):
//
//   node scripts/azure-setup.mjs
//
// 1. Copies the Xero keys + ACCOUNTS_EMAILS (+ ANTHROPIC_API_KEY if set) from .env.local into the web app's App settings
//    (values are never printed; the web app restarts once).
// 2. Lets this repo's GitHub Actions deploy (federated credential on the Entra app "github-xero-margin-check").
// Safe to re-run: existing settings are overwritten with the same values, existing credentials are skipped.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const RG = "xero-margin-check-rg";
const APP = "timeless-xero-margin";
const ENTRA_APP_ID = "e68f441d-2f6a-4fa8-ac3a-3ae2b2325bab"; // github-xero-margin-check
const SUBJECTS = {
  "xero-accounts-main": "repo:Timeless15000/xero-accounts:ref:refs/heads/main",
  "xero-accounts-main-id": "repo:Timeless15000@260382411/xero-accounts@1385136286:ref:refs/heads/main",
};

const az = (args, opts = {}) =>
  execFileSync("az", args, { encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "inherit"], ...opts });

// ---- 1. App settings ----
const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const names = ["SOR", "TCCS", "TPM", "TF"].flatMap((o) => ["CLIENT_ID", "CLIENT_SECRET", "TENANT_ID"].map((k) => `XERO_${o}_${k}`));
names.push("ACCOUNTS_EMAILS");
if (env.ANTHROPIC_API_KEY) names.push("ANTHROPIC_API_KEY"); // Ask AI (optional)
if (env.XERO_OAUTH_CLIENT_ID) names.push("XERO_OAUTH_CLIENT_ID", "XERO_OAUTH_CLIENT_SECRET"); // extra orgs (optional)
const missing = names.filter((n) => !env[n]);
if (missing.length) {
  console.error("Missing in .env.local:", missing.join(", "));
  process.exit(1);
}
const file = path.join(tmpdir(), `xa-settings-${process.pid}.json`);
writeFileSync(file, JSON.stringify(names.map((name) => ({ name, value: env[name], slotSetting: false }))));
try {
  az(["webapp", "config", "appsettings", "set", "-g", RG, "-n", APP, "--settings", `@${file}`, "--output", "none"]);
} finally {
  rmSync(file, { force: true });
}
console.log(`✔ App settings: ${names.length} values set on ${APP} (not shown)`);

// ---- 2. Federated credentials ----
const existing = JSON.parse(az(["ad", "app", "federated-credential", "list", "--id", ENTRA_APP_ID, "-o", "json"])).map((c) => c.name);
for (const [name, subject] of Object.entries(SUBJECTS)) {
  if (existing.includes(name)) {
    console.log(`✔ Federated credential ${name} already exists`);
    continue;
  }
  const fc = path.join(tmpdir(), `xa-fc-${process.pid}.json`);
  writeFileSync(fc, JSON.stringify({ name, issuer: "https://token.actions.githubusercontent.com", subject, audiences: ["api://AzureADTokenExchange"] }));
  try {
    az(["ad", "app", "federated-credential", "create", "--id", ENTRA_APP_ID, "--parameters", fc, "--output", "none"]);
  } finally {
    rmSync(fc, { force: true });
  }
  console.log(`✔ Federated credential ${name} created`);
}
console.log("\nDone. Tell Claude to run the deploy.");
