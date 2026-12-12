#!/usr/bin/env node
/**
 * IDs 45/46 — Route-level regression test for extractAddrFromContact (paren-number fix).
 *
 * This script extracts the actual normalizeAddr, extractAddrFromContact, and
 * addressMatches function bodies from server/routes.ts (stripping TypeScript
 * annotations), then executes them in Node.js to verify the paren-number fix
 * works with the SAME code that runs inside the production route handler.
 *
 * Usage: node tests/test_extract_addr_from_contact.js
 *        (also called by tests/test_regression.py)
 */

const fs = require("fs");
const path = require("path");

// ── 1. Load routes.ts ────────────────────────────────────────────────────────
const routesPath = path.resolve(
  __dirname, "..", "server", "routes.ts"
);
if (!fs.existsSync(routesPath)) {
  console.error("SKIP: server/routes.ts not found at", routesPath);
  process.exit(0);
}
const src = fs.readFileSync(routesPath, "utf8");

// ── 2. Extract function bodies ───────────────────────────────────────────────
function extractFunction(source, funcName) {
  const lines = source.split("\n");
  const results = [];
  let inFn = false;
  let depth = 0;
  let buf = [];

  for (const line of lines) {
    if (!inFn) {
      if (line.includes(`function ${funcName}(`)) {
        inFn = true;
        buf = [line];
        depth = (line.match(/{/g) || []).length - (line.match(/}/g) || []).length;
      }
    } else {
      buf.push(line);
      depth += (line.match(/{/g) || []).length - (line.match(/}/g) || []).length;
      if (depth === 0) {
        results.push(buf.join("\n"));
        inFn = false;
        buf = [];
      }
    }
  }
  return results[0] || null; // return first match
}

function stripTypeAnnotations(code) {
  // Remove parameter type annotations: param: Type
  code = code.replace(/(\w)\s*:\s*(string|boolean|number|void|RegExpExecArray|RegExpMatchArray|Set<[^>]+>)/g, "$1");
  // Remove return type annotation ): ReturnType {
  code = code.replace(/\)\s*:\s*[\w<>\[\]| ]+\s*\{/g, ") {");
  return code;
}

const needed = ["normalizeAddr", "extractAddrFromContact", "addressMatches"];
const fns = {};
for (const name of needed) {
  const raw = extractFunction(src, name);
  if (!raw) {
    console.error(`FAIL: could not extract function '${name}' from routes.ts`);
    process.exit(1);
  }
  fns[name] = stripTypeAnnotations(raw);
}

// ── 3. Build executable JS context ──────────────────────────────────────────
const jsCode = Object.values(fns).join("\n\n");
// eslint-disable-next-line no-new-func
const ctx = new Function(jsCode + "\nreturn { normalizeAddr, extractAddrFromContact, addressMatches };")();
const { extractAddrFromContact, addressMatches } = ctx;

// ── 4. Test cases ────────────────────────────────────────────────────────────
// Format: [extra_address, xero_contact_name, expected_match, description]
const CASES = [
  // Paren-number format — was broken before fix
  ["131 York St Sydney",   "(131) York St Sydney Management",    true,  "paren-number: (131) York St Sydney"],
  ["61 Market St Sydney",  "(61) Market St Sydney c/- TGC",      true,  "paren-number: (61) Market St Sydney c/-"],
  ["131 York St",          "(131) York St c/- Yorkay Pty Ltd",   true,  "paren-number: (131) York St c/- stripped"],
  ["5a George St",         "(5A) George St Sydney Management",   true,  "paren-number: letter suffix like 5A"],
  // Standard SP format — must still work after fix
  ["1 Corona Ave Roseville","SP 108536 (1 Corona Ave Roseville) NetStrata", true,  "standard SP format"],
  ["95 Milson Rd Cremorne", "SP 52284 (95 Milson Rd Cremorne) Strata Plus", true,  "standard SP format"],
  ["6 Mowbray St Sylvania", "SP 67303 (6 Mowbray St Sylvania)",              true,  "standard SP, no manager name"],
  // Must NOT cross-match different addresses
  ["131 York St Sydney",   "(131) Market St Sydney Management",  false, "paren-number: different street no match"],
  ["1 Corona Ave Roseville","SP 52284 (95 Milson Rd Cremorne) Strata Plus",  false, "different SP address no match"],
];

let passed = 0;
let failed = 0;

for (const [extra, contact, expected, desc] of CASES) {
  const addr = extractAddrFromContact(contact);
  const result = addressMatches(extra, addr);
  const ok = result === expected;
  if (ok) {
    passed++;
    console.log(`✅ PASS [${desc}]`);
    console.log(`   contact="${contact}" → addr="${addr}" → match=${result}`);
  } else {
    failed++;
    console.error(`❌ FAIL [${desc}]`);
    console.error(`   extra="${extra}" contact="${contact}"`);
    console.error(`   extracted addr="${addr}" → match=${result} (expected ${expected})`);
  }
}

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
