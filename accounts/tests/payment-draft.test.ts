import { test } from "node:test";
import assert from "node:assert/strict";
import {
  draftEmail, greetingName, signatureFor, signatureParts, monthList, monthOf, OWN_DOMAIN, pickOutstanding, recipients, recipientsFromXero, siteName, statementFile, teamMailbox, type DraftInvoice,
} from "../lib/payment-draft.ts";

const inv = (num: string, ref: string, date: string, due: string, owing: number, paid = false): DraftInvoice =>
  ({ id: num, num, ref, date, due, amount: owing || 450311, owing, paid });

// SP 80980 (owner's email of 20 Oct 2026): August unpaid, September paid
const SP80980 = "*SP 80980 (3 GLADSTONE ST NEWTOWN) c/- Mode Management";
const mode = [
  inv("INV-182751", "C4 September 2026", "2026-09-30", "2026-10-15", 0, true),
  inv("INV-179518", "C4 August 2026", "2026-08-30", "2026-09-14", 459634),
  inv("INV-176308", "C4 July 2026", "2026-07-30", "2026-08-14", 0, true),
];

test("payment draft: one older invoice unpaid while a newer one is paid", () => {
  const { older, paid } = pickOutstanding(mode);
  assert.deepEqual(older.map((i) => i.num), ["INV-179518"]);
  assert.equal(paid?.num, "INV-182751");
  const d = draftEmail(SP80980, "Mel", older, paid);
  assert.equal(d.subject, "SP 80980 (3 GLADSTONE ST NEWTOWN) – Outstanding invoice Aug 2026");
  assert.equal(d.text, [
    "Hi Mel,", "",
    "Please note that the invoice for August 2026 remains unpaid, while the September 2026 invoice has recently been paid.", "",
    "Invoice No | Month | Due Date | Amount Due", "INV-179518 | August 2026 | 14/09/2026 | $4,596.34", "Total: $4,596.34", "",
    "Could you please arrange payment for the older outstanding invoice, or would you prefer us to include this amount in the next invoice?", "",
    "Kind regards,", "Timeless Accounts", "",
  ].join("\n"));
  assert.match(d.html, /<th[^>]*>Invoice No<\/th>/);
  assert.match(d.html, /<b>\$4,596\.34<\/b>/);
  assert.doesNotMatch(d.html + d.text, /bring to your attention|currently outstanding/);
});

test("payment draft: several, plural; nothing newer paid; newer unpaid left out", () => {
  const L = [
    inv("INV-3", "S3 March 2026", "2026-03-30", "2026-04-14", 120000),
    inv("INV-4", "S3 April 2026", "2026-04-30", "2026-05-14", 130050),
    inv("INV-5", "S3 May 2026", "2026-05-30", "2026-06-14", 0, true),
    inv("INV-6", "S3 June 2026", "2026-06-30", "2026-07-14", 140000), // newer than the paid one: not in this email
  ];
  const { older, paid } = pickOutstanding(L);
  assert.deepEqual(older.map((i) => i.num), ["INV-3", "INV-4"]);
  const d = draftEmail("SP 3330 (31 Drumalbyn Rd Bellevue Hill) c/- Strata Choice", "", older, paid);
  assert.equal(d.subject, "SP 3330 (31 Drumalbyn Rd Bellevue Hill) – Outstanding invoice Mar and Apr 2026");
  assert.match(d.text, /^Hi there,\n\nPlease note that the invoices for March and April 2026 remain unpaid, while the May 2026 invoice has recently been paid\./);
  assert.match(d.text, /the older outstanding invoices, or would you prefer us to include these amounts in the next invoice\?/);
  assert.match(d.text, /Total: \$2,500\.50/);
  // nothing newer paid: every unpaid one, without the "recently been paid" part
  const none = pickOutstanding([L[0], L[1]]);
  assert.equal(none.paid, null);
  assert.match(draftEmail("X", "", none.older, null).text, /remain unpaid\.\n/);
});

test("payment draft: names, months, team mailbox, statement file", () => {
  assert.deepEqual(monthOf({ ref: "wwc4 4927068", date: "2026-09-23" }), [2026, 9]);
  assert.deepEqual(monthOf({ ref: "C2 Sept 2026", date: "2026-01-01" }), [2026, 9]);
  assert.equal(monthList([[2025, 12], [2026, 1]]), "December 2025 and January 2026");
  assert.equal(greetingName("Accounts"), "there");
  assert.equal(greetingName("Steve"), "Steve");
  assert.equal(siteName("*The Salvation Army (NSW) Property Trust c/- TGC (140 Elizabeth St Sydney)"), "The Salvation Army (NSW) Property Trust");
  assert.equal(teamMailbox("C4 August 2026"), "info@timelesscommercial.com.au");
  assert.equal(teamMailbox("S2 [Month Year]"), "strata2@timelesscommercial.com.au");
  assert.equal(teamMailbox("RA August 2026"), "");
  assert.equal(statementFile("SOR", SP80980), "SOR_SP80980_statement.png");
  assert.equal(statementFile("SOR", "*The Salvation Army (NSW) Property Trust c/- TGC"), "SOR_Salvation_Army_NSW_Property_Trust_statement.png");
});

test("payment draft: who it goes to (Xero for TCCS / TPM / SOR * / TF * _, else Google's manager)", () => {
  const g = [
    { name: "SP 54321 Smith St", org: "", email: "jane.doe@strataco.com.au", label: "Jane Doe (Strata Manager)" },
    { name: "Salvation Army", org: "140 Elizabeth St Sydney", email: "propertyadmin@salvationarmy.org.au", label: "" },
    { name: "Biomedica", org: "", email: "accounts@biomedica.com.au", label: "Kim Lee" },
  ];
  assert.equal(recipientsFromXero("TCCS", "Anything"), true);
  assert.equal(recipientsFromXero("SOR", "*Biomedica (18/34-36 Ralph St Alexandria)"), true);
  assert.equal(recipientsFromXero("TF", "_Blaxland Arcade c/- Stone Real Estate"), true);
  assert.equal(recipientsFromXero("SOR", "SP54321 - 1 Smith St Sydney"), false);
  // strata: the plan number finds the manager
  assert.deepEqual(recipients("SOR", "SP54321 - 1 Smith St Sydney", ["info@timelesscommercial.com.au"], "", g),
    { to: ["jane.doe@strataco.com.au"], first: "Jane", from: "Google", xero: [] });
  // commercial, but Xero only has our own address: Google by name
  const s = recipients("SOR", "*The Salvation Army (NSW) Property Trust c/- TGC (140 Elizabeth St Sydney)", ["info@timelesscommercial.com.au"], "", g);
  assert.deepEqual(s.to, ["propertyadmin@salvationarmy.org.au"]);
  assert.equal(s.from, "Google");
  // commercial: Xero, the greeting from Google when the email is the same
  assert.deepEqual(recipients("SOR", "*Biomedica (Ralph St)", ["Accounts@biomedica.com.au", undefined], "", g),
    { to: ["accounts@biomedica.com.au"], first: "Kim", from: "Xero", xero: ["accounts@biomedica.com.au"] });
  // nothing in Google: Xero's emails (ours never)
  assert.deepEqual(recipients("TF", "Unknown Body Corp", ["a@client.com.au", "x@teamforce.net.au"], "", []).to, ["a@client.com.au"]);
  assert.equal(OWN_DOMAIN.test("remittance@teamforce.net.au"), true);
});

test("payment draft: full signature by organisation — SOR Aiden, others Hanna", () => {
  assert.equal(signatureFor("SOR").lines[0], "Aiden Kim | accounts | 0488 619 595");
  for (const o of ["TCCS", "TPM", "TF"]) assert.equal(signatureFor(o).lines[0], "Hanna Jalem | Accounts | 0483 919 545");
  const sig = signatureParts(signatureFor("SOR"), { width: 290, height: 91 });
  assert.match(sig.html, /<b>Cleaning \| Gardening \| Property Care<\/b>/);
  assert.match(sig.html, /src="cid:siglogo"/);
  const d = draftEmail("X", "", [inv("INV-1", "TF September 2026", "2026-09-30", "2026-10-15", 1000)], null, signatureParts(signatureFor("TF"), { width: 294, height: 84 }));
  assert.match(d.html, /Kind regards,<\/p>\n<p style="margin:0">Hanna Jalem \| Accounts \| 0483 919 545/);
  assert.match(d.text, /Kind regards,\nHanna Jalem \| Accounts \| 0483 919 545\n439\/311 Castlereagh St/);
  assert.match(d.text, /Google Review: https:\/\/g\.page\//);
});
