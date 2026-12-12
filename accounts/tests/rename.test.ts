import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRule, buildPlan, validateRule } from "../lib/rename.ts";
import { currentUser } from "../lib/identity.ts";

const rule = (match: "startsWith" | "contains" | "endsWith", find: string, replace = "") => ({ match, find, replace });

test("applyRule: startsWith removes a prefix, ignoring leading spaces and case", () => {
  assert.equal(applyRule("- 30 Curtin Ave Abbotsford c/- Conti - Eddy", rule("startsWith", "- ")), "30 Curtin Ave Abbotsford c/- Conti - Eddy");
  assert.equal(applyRule("  - FOC (Residential)", rule("startsWith", "- ")), "FOC (Residential)");
  assert.equal(applyRule("SP 123 Foo", rule("startsWith", "sp ", "SP")), "SP123 Foo");
  assert.equal(applyRule("No dash here", rule("startsWith", "- ")), null);
});

test("applyRule: contains replaces every occurrence and tidies spaces", () => {
  assert.equal(applyRule("A c/- B c/- C", rule("contains", "c/-", "C/-")), "A C/- B C/- C");
  assert.equal(applyRule("Foo  (old)  Bar", rule("contains", "(old)")), "Foo Bar");
  assert.equal(applyRule("Same", rule("contains", "same", "Same")), null); // no actual change
});

test("applyRule: endsWith", () => {
  assert.equal(applyRule("Acme Pty Ltd (DO NOT USE)", rule("endsWith", " (do not use)")), "Acme Pty Ltd");
  assert.equal(applyRule("Acme", rule("endsWith", "x")), null);
});

test("buildPlan flags clashes with existing contacts and between renamed rows", () => {
  const all = [
    { id: "1", name: "- Alpha" },
    { id: "2", name: "Alpha" }, // already exists → clash for #1
    { id: "3", name: "- Beta" },
    { id: "4", name: "-  beta" }, // both become "beta"-ish → duplicate
    { id: "5", name: "- Gamma" },
    { id: "6", name: "- " }, // becomes empty
  ];
  const plan = buildPlan(all, all, rule("startsWith", "-"));
  const by = Object.fromEntries(plan.map((p) => [p.contactId, p]));
  assert.equal(by["1"].status, "conflict");
  assert.equal(by["3"].status, "duplicate");
  assert.equal(by["4"].status, "duplicate");
  assert.equal(by["5"].status, "ok");
  assert.equal(by["5"].after, "Gamma");
  assert.equal(by["6"].status, "empty");
  assert.equal(by["2"], undefined); // not matched
});

test("buildPlan only touches candidates but checks clashes against everyone", () => {
  const all = [{ id: "1", name: "- Alpha" }, { id: "2", name: "- Beta" }, { id: "3", name: "Beta" }];
  const plan = buildPlan([all[0], all[1]], all, rule("startsWith", "- "));
  assert.deepEqual(plan.map((p) => [p.contactId, p.status]), [["1", "ok"], ["2", "conflict"]]);
});

test("validateRule rejects bad input", () => {
  assert.ok("error" in validateRule({ match: "regex", find: "x", replace: "" }));
  assert.ok("error" in validateRule({ match: "contains", find: "", replace: "" }));
  assert.ok("error" in validateRule(null));
  assert.ok("rule" in validateRule({ match: "contains", find: "- ", replace: "" }));
});

const h = (email?: string) => ({ get: (n: string) => (n === "x-ms-client-principal-name" ? email ?? null : null) });

test("currentUser: azure mode uses the Microsoft email and the Accounts list", () => {
  const env = { AUTH_MODE: "azure", ACCOUNTS_EMAILS: "aiden@timelesscommercial.com.au, Hanna@timelesscommercial.com.au" };
  assert.deepEqual(currentUser(h("hanna@timelesscommercial.com.au"), env), { email: "hanna@timelesscommercial.com.au", isAccounts: true, canSeeSales: true, canOneOff: false });
  assert.deepEqual(currentUser(h("AIDEN@timelesscommercial.com.au"), env)?.isAccounts, true);
  assert.equal(currentUser(h("staff@timelesscommercial.com.au"), env)?.isAccounts, false);
  assert.equal(currentUser(h(undefined), env), null);
});

test("currentUser: shared password is never Accounts; local dev is unless DEV_USER_EMAIL says otherwise", () => {
  assert.equal(currentUser(h("aiden@timelesscommercial.com.au"), { APP_PASSWORD: "x", ACCOUNTS_EMAILS: "aiden@timelesscommercial.com.au" })?.isAccounts, false);
  assert.equal(currentUser(h(), { NODE_ENV: "development" })?.isAccounts, true);
  assert.equal(currentUser(h(), { NODE_ENV: "development", DEV_USER_EMAIL: "staff@x.com", ACCOUNTS_EMAILS: "aiden@x.com" })?.isAccounts, false);
  assert.equal(currentUser(h(), { NODE_ENV: "production" })?.isAccounts, false);
});

test("Monthly sales: brian, aiden, hanna, catherine only (SALES_EMAILS overrides)", () => {
  const env = { AUTH_MODE: "azure", ACCOUNTS_EMAILS: "aiden@timelesscommercial.com.au" };
  for (const e of ["brian", "aiden", "hanna", "Catherine"]) {
    assert.equal(currentUser(h(`${e}@timelesscommercial.com.au`), env)?.canSeeSales, true, e);
  }
  assert.equal(currentUser(h("staff@timelesscommercial.com.au"), env)?.canSeeSales, false);
  assert.equal(currentUser(h("staff@x.com"), { ...env, SALES_EMAILS: "staff@x.com" })?.canSeeSales, true);
  assert.equal(currentUser(h("brian@timelesscommercial.com.au"), { ...env, SALES_EMAILS: "staff@x.com" })?.canSeeSales, false);
  assert.equal(currentUser(h("brian@timelesscommercial.com.au"), { APP_PASSWORD: "x" })?.canSeeSales, false);
});

test("Timeless Clean one-off invoices: claire, miae, jenny.j, brian only", () => {
  const env = { AUTH_MODE: "azure", ACCOUNTS_EMAILS: "aiden@timelesscommercial.com.au" };
  for (const e of ["claire", "miae", "jenny.j", "brian"]) {
    assert.equal(currentUser(h(`${e}@timelesscommercial.com.au`), env)?.canOneOff, true, e);
  }
  assert.equal(currentUser(h("aiden@timelesscommercial.com.au"), env)?.canOneOff, false);
  assert.equal(currentUser(h("claire@timelesscommercial.com.au"), { APP_PASSWORD: "x" })?.canOneOff, false);
});
