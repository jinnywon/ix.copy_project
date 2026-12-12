import { test } from "node:test";
import assert from "node:assert/strict";
import { orgCredentials, parseOrg } from "../lib/orgs.ts";
import { buildWhere, daysOverdue, sydneyToday, toRow } from "../lib/invoices.ts";
import { createSession, passwordMatches, verifySession, authDisabled } from "../lib/session.ts";

test("parseOrg accepts the four codes case-insensitively", () => {
  assert.equal(parseOrg("sor"), "SOR");
  assert.equal(parseOrg("TF"), "TF");
  assert.equal(parseOrg("XYZ"), null);
  assert.equal(parseOrg(undefined), null);
});

test("orgCredentials needs id, secret and tenant", () => {
  const env = { XERO_TPM_CLIENT_ID: "id", XERO_TPM_CLIENT_SECRET: "s", XERO_TPM_TENANT_ID: "t" };
  assert.deepEqual(orgCredentials("TPM", env), { clientId: "id", clientSecret: "s", tenantId: "t" });
  assert.equal(orgCredentials("TPM", { ...env, XERO_TPM_CLIENT_SECRET: " " }), null);
  assert.equal(orgCredentials("SOR", env), null);
});

test("daysOverdue only counts past-due invoices with money owing", () => {
  assert.equal(daysOverdue("2026-09-01", 100, "2026-09-24"), 23);
  assert.equal(daysOverdue("2026-09-30", 100, "2026-09-24"), 0);
  assert.equal(daysOverdue("2026-09-01", 0, "2026-09-24"), 0);
  assert.equal(daysOverdue("", 100, "2026-09-24"), 0);
});

test("toRow maps Xero invoice fields", () => {
  const row = toRow(
    {
      InvoiceID: "abc", InvoiceNumber: "INV-1", Type: "ACCREC", Status: "AUTHORISED",
      Contact: { ContactID: "c1", Name: "SP 123" },
      DateString: "2026-08-01T00:00:00", DueDateString: "2026-08-15T00:00:00",
      Total: 110, AmountDue: 110, AmountPaid: 0,
    },
    "2026-09-24",
  );
  assert.equal(row.number, "INV-1");
  assert.equal(row.contact, "SP 123");
  assert.equal(row.date, "2026-08-01");
  assert.equal(row.dueDate, "2026-08-15");
  assert.equal(row.daysOverdue, 40);
});

test("buildWhere composes filters", () => {
  assert.equal(buildWhere({ type: "ACCREC" }), 'Type=="ACCREC"');
  assert.equal(
    buildWhere({ type: "ACCPAY", contactId: "11111111-2222-3333-4444-555555555555", dateFrom: "2026-07-01", dateTo: "2026-09-30" }),
    'Type=="ACCPAY" AND Contact.ContactID==guid("11111111-2222-3333-4444-555555555555") AND Date>=DateTime(2026,7,1) AND Date<=DateTime(2026,9,30)',
  );
});

test("sydneyToday uses Sydney time", () => {
  // 2026-09-24 15:00 UTC is already 25 Sep in Sydney (AEST, UTC+10)
  assert.equal(sydneyToday(new Date("2026-09-24T15:00:00Z")), "2026-09-25");
});

test("session tokens verify and expire", async () => {
  const now = 1_700_000_000_000;
  const token = await createSession("secret", now);
  assert.equal(await verifySession(token, "secret", now), true);
  assert.equal(await verifySession(token, "other", now), false);
  assert.equal(await verifySession(token, "secret", now + 8 * 86_400_000), false);
  const tampered = token.slice(0, -1) + (token.endsWith("0") ? "1" : "0");
  assert.equal(await verifySession(tampered, "secret", now), false);
  assert.equal(await verifySession(undefined, "secret", now), false);
});

test("password check and dev-only auth bypass", async () => {
  assert.equal(await passwordMatches("pw1", "pw1"), true);
  assert.equal(await passwordMatches("pw2", "pw1"), false);
  assert.equal(await passwordMatches("", ""), false);
  assert.equal(authDisabled({ NODE_ENV: "development" }), true);
  assert.equal(authDisabled({ NODE_ENV: "production" }), false);
  assert.equal(authDisabled({ NODE_ENV: "development", APP_PASSWORD: "x" }), false);
});
