import assert from "node:assert/strict";
import { companySearchTerm, mostUsedEmail } from "../server/accounts-email";
import { pickQuoteEmail } from "../server/file-parser";

// the Jamesons quote: the Accounts line wins over the contact person's email
const q = "Client: Jamesons Strata\nContact: Janella Fermin <janellaf@jamesons.com.au>\nAccounts: invoices@jamesons.com.au\nSite Address: 36 Salisbury Rd Rose Bay NSW 2029";
assert.deepEqual(pickQuoteEmail(q), { email: "invoices@jamesons.com.au", fromAccounts: true });
assert.deepEqual(pickQuoteEmail("strata@timelesscommercial.com.au\nContact: Janella <janellaf@jamesons.com.au>"), { email: "janellaf@jamesons.com.au", fromAccounts: false });
assert.deepEqual(pickQuoteEmail("• Accounts Payable: ap@x.com.au"), { email: "ap@x.com.au", fromAccounts: true });
assert.deepEqual(pickQuoteEmail("Billing Details - accounts@y.com"), { email: "accounts@y.com", fromAccounts: true });
// "Accounts" in a sentence is not a label
assert.deepEqual(pickQuoteEmail("Our accounts team will contact sam@z.com"), { email: "sam@z.com", fromAccounts: false });

assert.equal(mostUsedEmail([{ emailAddress: "invoices@jamesons.com.au" }, { emailAddress: "Invoices@jamesons.com.au" }, { emailAddress: "janellaf@jamesons.com.au" }, { emailAddress: "" }]), "invoices@jamesons.com.au");
assert.equal(mostUsedEmail([{ emailAddress: "bob@x.com" }, { emailAddress: "accounts@x.com" }]), "accounts@x.com");
assert.equal(mostUsedEmail([{ emailAddress: "strata@timelesscommercial.com.au" }]), "");
assert.equal(companySearchTerm("c/- Jamesons Strata"), "Jamesons Strata");
assert.equal(companySearchTerm('Jamesons "Strata"'), "Jamesons Strata");
console.log("accounts email: 10 assertions passed");

// Reference: team 2 cleaning + gardening = "S2,G2" (owner, 12 Nov 2026)
import { teamReferenceCode } from "../shared/xeroSetupRules";
assert.equal(teamReferenceCode("S2", [{ itemCode: "Cleaning", accountCode: "200" }, { itemCode: "Gardening", accountCode: "212" }]), "S2,G2");
assert.equal(teamReferenceCode("S2", [{ itemCode: "Cleaning", accountCode: "200" }]), "S2");
assert.equal(teamReferenceCode("S4", [{ itemCode: "Gardening" }]), "S4,G4");
assert.equal(teamReferenceCode("S1", [{ itemCode: "Gardening", accountCode: "212" }]), "S1");
assert.equal(teamReferenceCode("G2", [{ itemCode: "Gardening", accountCode: "212" }]), "G2");
console.log("team reference: 5 assertions passed");
