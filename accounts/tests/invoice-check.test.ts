import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSuggestion, nameMatches, type InvLite } from "../lib/invoice-check.ts";
import { orgFromName } from "../lib/orgs.ts";

const inv = (o: Partial<InvLite> = {}): InvLite => ({ num: "INV-185552", type: "ACCREC", status: "AUTHORISED", date: "2026-10-30", owing: 68903, contact: "SP 32913 (61-63 Virginia St Harris Park) Ace Body Corporate", ...o });
const q = { a: 68903, d: "2026-10-30", name: "SP 32913 (61-63 Virginia St Harris Park) Ace Body Corporate" };

test("invoice-check: the bank's invoice is the suggestion only when open, same contact, date, amount and the only one", () => {
  assert.deepEqual(checkSuggestion(inv(), [inv()], q), { match: true, why: "INV-185552 = suggestion" });
  assert.equal(checkSuggestion(null, [], q).match, false);
  assert.equal(checkSuggestion(inv({ status: "PAID" }), [], q).match, false);
  assert.equal(checkSuggestion(inv({ owing: 68900 }), [inv()], q).match, false);
  assert.equal(checkSuggestion(inv({ date: "2026-09-30" }), [inv()], q).match, false);
  assert.equal(checkSuggestion(inv(), [inv()], { ...q, d: "" }).match, false);
  assert.equal(checkSuggestion(inv({ contact: "SP 8898 (31 Prince St Randwick)" }), [inv()], q).match, false);
  // a second open invoice of this contact with the same date and amount: can't tell which one Xero suggests
  assert.equal(checkSuggestion(inv(), [inv(), inv({ num: "INV-185553" })], q).match, false);
  // other open invoices (other months / amounts) don't matter
  assert.equal(checkSuggestion(inv(), [inv(), inv({ num: "INV-183000", date: "2026-09-30" })], q).match, true);
});

test("invoice-check: contact name in the suggestion text; organisation by name", () => {
  assert.equal(nameMatches("SP 64546 (164 Glebe Point Rd Glebe) Whelan Property", "SP 64546 (164 Glebe Point Rd Glebe) Whelan Property"), true);
  assert.equal(nameMatches("SP 64546 (164 Glebe Point Rd Glebe) Whelan Property", "SP 32913 (61-63 Virginia St Harris Park)"), false);
  assert.equal(orgFromName("SOR Services Pty Ltd"), "SOR");
  assert.equal(orgFromName("TeamForce Sydney Pty Ltd"), "TF");
  assert.equal(orgFromName(""), null);
});
