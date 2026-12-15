import { test } from "node:test";
import assert from "node:assert/strict";
import { amountForms, hasAmount, invTokens, tokenHas } from "../lib/remittance-match.ts";

test("remittance: amounts, invoice numbers, glued digits", () => {
  assert.deepEqual(amountForms(160076), ["1,600.76", "1600.76"]);
  assert.equal(hasAmount("We are making a payment to you today of $275.00.", 27500), true);
  assert.equal(hasAmount("Total 1275.00", 27500), false);
  assert.equal(hasAmount("Amount 1,600.76 paid", 160076), true);
  assert.deepEqual(invTokens("INV-184647 | INV 184652 | INV1826943 | INV-12"), ["184647", "184652", "1826943"]);
  assert.equal(tokenHas(["184647"], "INV-184647"), true);
  assert.equal(tokenHas(["1826943"], "INV-182694"), true); // StrataChoice PDF glues a digit on
  assert.equal(tokenHas(["184647"], "INV-184506"), false);
  assert.equal(tokenHas(["18464"], "INV-184647"), false);
});

test("remittance: invoice lines that add up to the bank amount", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const assm = "DateReferenceDescriptionAmountPlan\nINV-40605158.0315/10/202634306Maintenance - Cleaning - Aug 26\nINV-39246158.0315/10/202634306Maintenance - Cleaning - July 26\n$316.06TotalDirect entry no. 00026222/10/2026";
  assert.deepEqual(remitItems(assm, 31606), [{ inv: "40605", a: 15803 }, { inv: "39246", a: 15803 }]);
  const benzat = [
    "30/09/26N 41731$6,043.44$0.00$6,043.440.00", "23/09/26S 40927$138.11$0.00$138.110.00",
    "30/09/26SH 41730$8,094.52$0.00$8,094.520.00", "30/09/26C 41728$5,310.50$0.00$5,310.500.00",
    "30/09/26S 41729$7,057.92$0.00$7,057.920.00", "30/09/26P 41732$5,139.00$0.00$5,139.000.00",
  ].join("\n");
  assert.deepEqual(remitItems(benzat, 3178349)?.map((x) => x.inv), ["41731", "40927", "41730", "41728", "41729", "41732"]);
  assert.equal(remitItems(benzat, 3178350), null); // a cent off: no answer
  assert.deepEqual(remitItems("Invoice INV-184647 for $275.00", 27500), [{ inv: "184647", a: 27500 }]);
  assert.equal(remitItems("no invoices here 275.00", 27500), null);
  // Strata Plus: invoice and plan number glued ("INV-42030" + plan "11611")
  const sp = "Direct Credit Remittance Plan Number: 11611\nINV-4203011611 323-325 Bondi Road BONDI NSW 202623/10/202622/10/202610814473$3,811.50\nTotal$3,811.50";
  assert.deepEqual(remitItems(sp, 381150), [{ inv: "42030", a: 381150 }]);
  const { invTokens } = await import("../lib/remittance-match.ts");
  assert.deepEqual(invTokens(sp), ["42030"]);
  // Jamesons: invoice glued to an amount with a thousands comma
  const jsm = "INV-1804573,911.2423/10/202694789Cleaning/ Bin Services & Gardening-30.08.26\n$3,911.24TotalDirect entry no. 00074123/10/2026";
  assert.deepEqual(remitItems(jsm, 391124), [{ inv: "180457", a: 391124 }]);
  // PropertyMe statement (Micro Housing / Exclusive RE): "(Ref:184327) … $890.99" lines, money in = the bank amount
  const pmS = [
    "Money In$1,128.58", "Maintenance to common area September 2026 (Ref:184327) - 000- 1 Loftus St, Ashfield, COMMON$890.99",
    "Maintenance to common area September 2026 (Ref:183980) - 000- 6 Gladys Avenue, Frenchs Forest NSW 2086$237.59",
    "Withdrawal by EFT to supplier Timeless Commercial Clean$1,128.58",
  ].join("\n");
  assert.deepEqual(remitItems(pmS, 112858), [{ inv: "184327", a: 89099 }, { inv: "183980", a: 23759 }]);
  assert.deepEqual(invTokens(pmS), ["184327", "183980"]);
  // PropertyTree creditor statement (Cohen Farquharson): Reference No. glued between description and amount
  const cf = [
    "PropertyDescriptionReference No.Amount", "Common/14-16 Furber Road, Centennial Park,", "NSW 2021 - Common Property",
    "Cleaning May 26170741$418.26", "Cleaning Jun 26173916$468.86", "Cleaning Jul 26177499$418.26",
    "CREDITOR PAYMENT", "EFT to account Timeless Commercial Cleaning", "$1,305.38",
  ].join("\n");
  assert.deepEqual(remitItems(cf, 130538)?.map((x) => x.inv), ["170741", "173916", "177499"]);
  assert.deepEqual(invTokens(cf), ["170741", "173916", "177499"]);
  // LITTLE Real Estate part payment: total, paid, outstanding glued together
  const { partPay } = await import("../lib/remittance-match.ts");
  const lre = "26/10/20263454543INV-184633Refresh clean of apartment,\nAmount: $1159.40 (Incl. GST\n$96.95)\n1159.401066.5092.90\nTotal1066.50";
  assert.deepEqual(partPay(lre, 106650), { total: 115940, owing: 9290 });
  assert.equal(remitItems(lre, 106650), null);
  assert.equal(partPay(lre, 106651), null);
  const pz = "INV-179558924.6809/09/202694539Cleaning - Aug 2026\n$924.68TotalDirect entry no. 00007222/10/2026";
  assert.deepEqual(remitItems(pz, 92468), [{ inv: "179558", a: 92468 }]);
});

test("XERO bar key: signed, expires, company emails only", async () => {
  const { signBarKey, verifyBarKey } = await import("../lib/bar-key.ts");
  const env = { BAR_KEY_SECRET: "test-secret" };
  const k = signBarKey("Mia@TimelessCommercial.com.au", 1_000, env)!;
  assert.equal(verifyBarKey(k, 2_000, env), "mia@timelesscommercial.com.au");
  assert.equal(verifyBarKey(k, 1_000 + 181 * 86400_000, env), null); // expired
  assert.equal(verifyBarKey(k, 2_000, { BAR_KEY_SECRET: "other" }), null);
  assert.equal(verifyBarKey(k.slice(0, -2) + "xx", 2_000, env), null);
  assert.equal(signBarKey("someone@gmail.com", 1_000, env), null);
  assert.equal(signBarKey("mia@timelesscommercial.com.au", 1_000, {}), null);
});

test("remitItems: one invoice in several lines, number and amount glued (C.F. Strata, 27 Oct 2026)", async () => {
  const { remitItems, invTokens } = await import("../lib/remittance-match.ts");
  const text = "DatePlanReferenceDescriptionAmount\n25/10/20262790INV-41011209.40Sep 2026\n25/10/20262790INV-41011171.51Sep 2026\n25/10/20262790INV-41011171.34Sep 2026\nDirect entry no. 00045126/10/2026Total$552.25";
  assert.deepEqual(remitItems(text, 55225), [{ inv: "41011", a: 55225 }]);
  assert.ok(invTokens(text).length >= 1);
});

test("remittance: Strata Central — invoice glued after the year, one invoice in two lines", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const text = "Please find attached the above.\n\n30/09/2026Sept 202641550$518.52\n30/09/2026Sept 202641550$327.92\nStrata Plan No. 3735\nTEAMFORCE SYDNEY PTY LTD\n27 October 2026\nF0000404\n$846.44\n08201005\nRemittance Advice\nDateDetailsInvoice ReferenceAmount\n";
  assert.deepEqual(invTokens(text), ["41550"]);
  assert.deepEqual(remitItems(text, 84644), [{ inv: "41550", a: 84644 }]);
});

test("remittance: StrataMax plan remittance, Uniting (day glued on), Active Strata service lines (30 Oct 2026)", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const sm = "Please find attached your remittance for Strata Plan 73839.\n1781712,750.0029/10/202673839August 2026\n181354231.0029/10/202673839September 2026\n$2,981.00TotalDirect entry no. 00033929/10/2026\n";
  assert.deepEqual(remitItems(sm, 298100), [{ inv: "178171", a: 275000 }, { inv: "181354", a: 23100 }]);
  const un = "S2108870\nPage1 of 1:\nINV-18413030/09/20261,212.371,212.37\nINV-18436130/09/2026445.21445.21\nTotal payments1,657.58\n";
  assert.deepEqual(invTokens(un), ["184130", "184361"]);
  assert.deepEqual(remitItems(un, 165758), [{ inv: "184130", a: 121237 }, { inv: "184361", a: 44521 }]);
  const ac = "22/10/2026Weekly bin service180732$286.62\n22/10/2026Lawn Maintenance180732$402.16\n23/10/2026Lawn Maintenance183967$402.16\n23/10/2026GARBAGE BIN SERVICE183967$286.62\nStrata Plan No. 13883\n$1,377.56\n";
  assert.deepEqual(invTokens(ac), ["180732", "183967"]);
  assert.deepEqual(remitItems(ac, 137756), [{ inv: "180732", a: 68878 }, { inv: "183967", a: 68878 }]);
});

test("remittance: Re-Leased — invoice and Amount Paid on separate lines (IB Property, 30 Oct 2026)", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const text = "Payment Amount:\n$572.04\n29/10/2026\nEFT\nInvoice Reference:\nINV-182079\nIssued:\n30/09/2026\nAmount Paid:\n$264.04\nProperty\n43 Robert Street, Willoughby East NSW 2068\nInvoice Reference:\nINV-184698\nIssued:\n20/10/2026\nAmount Paid:\n$308.00\nProperty\n172-174 Liverpool Street, Darlinghurst New\nSouth Wales 2010\n";
  assert.deepEqual(remitItems(text, 57204), [{ inv: "182079", a: 26404 }, { inv: "184698", a: 30800 }]);
  assert.equal(remitItems(text, 57200), null);
});

test("remittance: TF 5-digit PropertyTree refs, '#41394' + 41394 glued, cirrus8 street number glued (TF Discuss notes, 2 Nov 2026)", async () => {
  const { remitItems, invTokens, refDigits, invHead } = await import("../lib/remittance-match.ts");
  assert.equal(refDigits("4139441394"), "41394");
  assert.equal(refDigits("43024"), "43024");
  assert.equal(refDigits("26170741"), "170741");
  assert.equal(invHead("41738187"), "41738");
  assert.equal(invHead("18470055"), "184700");
  const ptH = "PropertyDescriptionReference No.Amount\nCommon Property 23 William Street, Double\nBay, NSW 2028 - Common Property\n";
  assert.deepEqual(remitItems(ptH + "Cleaning#4139441394$425.85\n", 42585), [{ inv: "41394", a: 42585 }]);
  assert.deepEqual(remitItems(ptH + "Cleaning - Cleaning43024$3,056.67\n", 305667), [{ inv: "43024", a: 305667 }]);
  const c8 = "DATEINVOICEPROPERTYDESCRIPTIONAMOUNT\n30/09/2026INV-41738187 - 191 Clarence StDaily Cleaning-Mon/Fri + supplies - Sept 2026$5,363.58\n30/09/2026INV-41737356 - 360 Oxford St Bondi JunctionWkly clean/Mon-Fri/bins/mnthly wash/supplies/ Sept$3,403.18\nTOTAL$8,766.76\n";
  assert.deepEqual(invTokens(c8), ["41738", "41737"]);
  assert.deepEqual(remitItems(c8, 876676), [{ inv: "41738", a: 536358 }, { inv: "41737", a: 340318 }]);
});

test("remittance: SOR Discuss notes (2 Nov 2026) — Gunning street no., PropertyMe wrapped refs, Croll Reapit, Paspaley soft hyphen", async () => {
  const { remitItems, invTokens } = await import("../lib/remittance-match.ts");
  const gun = "20/10/2026INV-18470065-67 Foveaux Street, SURRY HILLSPlanting on Level 5 office terrace$3,993.00\n30/09/2026INV-18430765-67 Foveaux Street, SURRY HILLSCleaning - General$958.78\n02/10/2026INV-18456820 Pelican Street, SURRY HILLSCleaning - General 1106$616.00\nPlease allow 3 working days for this payment to be processedTOTAL$5,567.78\n";
  assert.deepEqual(invTokens(gun), ["184700", "184307", "184568"]);
  assert.deepEqual(remitItems(gun, 556778), [{ inv: "184700", a: 399300 }, { inv: "184307", a: 95878 }, { inv: "184568", a: 61600 }]);
  const pm = "Balance brought forward$0.00\nWeekly Bin Service (Ref:INV-187395) - 1/16 CLYDE STREET, GRANVILLE, 2142$114.40\nFortnightly Cleaning Services and Gardening/Lawn Maintenanc (Ref:INV-187409) - 1/13-15 RUSSELL STREET,\nSTRATHFIELD, 2135\n$184.80\nPayment\nWithdrawal by EFT to supplier Timeless Commercial Clean$299.20\n";
  assert.deepEqual(remitItems(pm, 29920), [{ inv: "187395", a: 11440 }, { inv: "187409", a: 18480 }]);
  const rp = "DateInvoice\tNo.PropertyDescriptionAmount\n30/10/26184752BLDG\t4,\tUnit\t999/10\tOrlando\tAv,\tMosman\tNSW\n2088\n10\tOrlando\tAv\t-\tInv\t184752\t-\tCleaning$104.06\n30/10/26184752BLDG\t4\n10\tOrlando\tAv\t-\tInv\t184752\t-\tGardening$113.81\n30/10/26184751Unit\t999/10\tRangers\tRd,\tCremorne\tNSW\t2090Timeless\tCommercial\tClean\t-\t10\tRangers\tRd\t-\tInv\n184751\t-\tGardening\n$286.90\n";
  assert.deepEqual(remitItems(rp, 50477), [{ inv: "184752", a: 21787 }, { inv: "184751", a: 28690 }]);
  const pas = "InvoiceInvoice dateInvoice amountDiscount usedPayment amountCurrency\nINV\u00ad18152030/09/262,771.660.002,771.66AUD\n2,771.66\n";
  assert.deepEqual(invTokens(pas), ["181520"]);
  assert.deepEqual(remitItems(pas, 277166), [{ inv: "181520", a: 277166 }]);
  assert.deepEqual(invTokens("30 Sep 2026INV-184113115.50115.500.00\n"), ["184113"]);
});

test("remittance: GK Strata — month + year glued onto the invoice ('Oct26186668', SP 8898, 4 Nov 2026)", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const gk = "Remittance Advice\nStrata Plan No. 8898\nTIMELESS COMMERCIAL CLEAN\nPO Box 20305\n04 November 2026\nF0000887\n$357.50\n08202781\nDateDetailsInvoice ReferenceAmount\n02/11/2026Clean Bins Oct26186668$357.50\n";
  assert.deepEqual(invTokens(gk), ["186668"]);
  assert.deepEqual(remitItems(gk, 35750), [{ inv: "186668", a: 35750 }]);
  // spaced, and a 4-digit year
  assert.deepEqual(invTokens("02/11/2026 Clean Bins Oct26 186668 $357.50"), ["186668"]);
  assert.deepEqual(invTokens("02/11/2026Clean Bins October 2026186668$357.50"), ["186668"]);
  // TF 5-digit invoice after the year
  assert.deepEqual(invTokens("02/11/2026Clean Bins Oct2641550$357.50"), ["41550"]);
});

test("remittance: MRI cloud Payment Advice — '185404 for: 2,037.19' lines (April Manage, 5 Nov 2026)", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const am = "This email is to advise that payment to Timeless Commercial Clean for 2,941.83 has been processed on 05/11/2026.\nThis payment is for invoice(s):\n185404 for: 2,037.19\n187504 for: 244.64\n187910 for: 660.00\n\nThis payment has been made using the following details:\nAccount Name: Timeless Commercial Clean\nBSB: 062-016\nAccount: 11235758\nOur reference: 22183\n";
  assert.deepEqual(invTokens(am), ["185404", "187504", "187910"]);
  assert.deepEqual(remitItems(am, 294183), [{ inv: "185404", a: 203719 }, { inv: "187504", a: 24464 }, { inv: "187910", a: 66000 }]);
});

test("remittance: Re-Leased with a bare invoice number (Coutts Blacktown, 5 Nov 2026)", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const ct = "REMITTANCE ADVICE (ORIGINAL)\nRemittance Advice No:\n25212\nPayment Amount:\n$2,369.28\nPayment Date:\n5/11/2026\nInvoice Payments / Refunds\nInvoice Reference:\n185397\nIssued:\n30/10/2026\nAmount Paid:\n$978.65\nProperty\n24 Main Street, BLACKTOWN NSW 2148\nInvoice Reference:\n185395\nIssued:\n30/10/2026\nAmount Paid:\n$1,390.63\nProperty\n234 Prospect Highway, SEVEN HILLS NSW 2147\n";
  assert.deepEqual(remitItems(ct, 236928), [{ inv: "185397", a: 97865 }, { inv: "185395", a: 139063 }]);
  // the same, glued together by the PDF reader
  assert.deepEqual(remitItems(ct.replace(/\n/g, ""), 236928), [{ inv: "185397", a: 97865 }, { inv: "185395", a: 139063 }]);
  // Knight Frank (6 Nov 2026): street number glued onto the invoice, amount with no "$"
  const kf = "Invoice DateInvoice No.PropertyAmount Paid\n30/09/2026INV-184414341 George Street (002990)9,519.86\n26/10/2026INV-184766341 George Street (002990)165.00\nTotal Payment$9,684.86\n";
  assert.deepEqual(remitItems(kf, 968486), [{ inv: "184414", a: 951986 }, { inv: "184766", a: 16500 }]);
  assert.deepEqual(remitItems(kf.replace(/(INV-\d{6})(\d)/g, "$1 $2").replace(/\)(\d)/g, ") $1"), 968486), [{ inv: "184414", a: 951986 }, { inv: "184766", a: 16500 }]);
  // Knight Frank as the server read it (INV-18441434): the street in capitals
  const kfU = kf.replace(/George Street/g, "GEORGE STREET");
  assert.deepEqual(invTokens(kfU), ["184414", "184766"]);
  assert.deepEqual(remitItems(kfU, 968486), [{ inv: "184414", a: 951986 }, { inv: "184766", a: 16500 }]);
  // HillCo (6 Nov 2026): street number glued on, the description glued after the street, one invoice in two lines
  const hc = "DATEINVOICEPROPERTYDESCRIPTIONAMOUNT\n30/10/2026INV-187270120 Bourke StreetCleaning - Toilet Requisites$288.20\n30/10/2026INV-187270120 Bourke StreetCleaning services - Oct 2026$2,233.00\n12/10/2026INV-184622535 Crown Street,One-off cleaning of G floors$242.00\n30/10/2026INV-18528757-59 Renwick Street, LeichhardtCleaning - Toilet Requisites$133.10\n30/10/2026INV-18528757-59 Renwick Street, LeichhardtCleaning - Oct 26$380.18\n30/10/2026INV-186207Level 1, 26-30 Spring StreetCleaning services - Oct 2026$356.54\nTOTAL$3,633.02\n";
  const hcWant = [{ inv: "187270", a: 252120 }, { inv: "184622", a: 24200 }, { inv: "185287", a: 51328 }, { inv: "186207", a: 35654 }];
  assert.deepEqual(invTokens(hc), ["187270", "184622", "185287", "186207"]);
  assert.deepEqual(remitItems(hc, 363302), hcWant);
  assert.deepEqual(remitItems(hc.replace(/(INV-\d{6})/g, " $1 ").replace(/Street/g, "Street "), 363302), hcWant);
  // Thomas Home Units (CT 305046, 6 Nov 2026): one invoice in two lines, "Oct 2026" glued onto each amount
  const th = "DatePlanReferenceDescriptionAmount\n04/11/2026305046INV-185334Oct 2026762.19\n04/11/2026305046INV-185334Oct 2026659.22\nDirect entry no. 00005906/11/2026Total$1,421.41\n";
  assert.deepEqual(remitItems(th, 142141), [{ inv: "185334", a: 142141 }]);
  // still reads "INV-182079" (IB Property)
  assert.deepEqual(remitItems("Invoice Reference:\nINV-182079\nIssued:\n30/09/2026\nAmount Paid:\n$264.04\n", 26404), [{ inv: "182079", a: 26404 }]);
});

test("remittance: CSV attachment rows → 'INV-n $amount' (Colliers RemittanceInvoice_5000209.csv, 11 Nov 2026)", async () => {
  const { csvLines, remitItems } = await import("../lib/remittance-match.ts");
  const csv = "﻿Payment Number,Payment Date,Invoice Number,Invoice Date,Amount\r\n5000209,11/11/2026,INV-185901,30/10/2026,\"3,126.10\"\r\n5000209,11/11/2026,186120,30/10/2026,2000.00\r\n";
  const t = csvLines(csv);
  assert.equal(t.split("\n")[1], "INV-185901 $3126.10");
  assert.equal(t.split("\n")[2], "INV-186120 $2000.00");
  assert.deepEqual(invTokens(t), ["185901", "186120"]);
  assert.deepEqual(remitItems(t, 512610), [{ inv: "185901", a: 312610 }, { inv: "186120", a: 200000 }]);
  // Whelan Property (SP 69320, 11 Nov 2026): "Sep 26" (2-digit year) glued onto the amount
  const wp = "DatePlanReferenceDescriptionAmount\n09/10/202669320INV-182125Cleaning & Bin Services - Sep 26604.07\nDirect entry no. 00024011/11/2026Total$604.07\nStrata Plan 69320: 31 Railway Parade, EASTWOOD NSW 2122\n";
  assert.deepEqual(invTokens(wp), ["182125"]);
  assert.deepEqual(remitItems(wp, 60407), [{ inv: "182125", a: 60407 }]);
  // TGC Property (Ronali, 12 Nov 2026): the day glued onto the invoice, a service row and a GST row per invoice
  const tgc = [
    "2639A Gibbons St, Redfern305341INV-18477427/10/2026LD Cleaning250.00", "2639A Gibbons St, Redfern900000INV-18477427/10/2026GST25.00",
    "167360-362 KENT STREET305100INV-18481430/10/2026Cleaning +consumable1,987.16", "167360-362 KENT STREET900000INV-18481430/10/2026GST198.72",
    "3117-19 SYDNEY ROAD305100INV-18481530/10/2026Cleaning Oct 261,502.31", "3117-19 SYDNEY ROAD900000INV-18481530/10/2026GST150.23",
    "07TOWER COURT305100INV-18481630/10/2026Cleaning Oct 263,050.99", "07TOWER COURT900000INV-18481630/10/2026GST305.10",
    "1021 OXFORD STREET305100INV-18481831/10/2026Cleaning Oct 261,674.55", "1021 OXFORD STREET900000INV-18481831/10/2026GST167.45",
    "115-11 HARRIS STREET305100INV-18493030/10/2026Cleaning Oct 26672.48", "115-11 HARRIS STREET900000INV-18493030/10/2026GST67.25",
    "242332 Kent St, Sydney305100INV-18501530/10/2026Cleaning Common Area2,559.77", "242332 Kent St, Sydney900000INV-18501530/10/2026GST255.98",
    "19520-40 MEAGHER STREET305100INV-18638530/10/2026Common Area cleaning1,856.52", "19520-40 MEAGHER STREET900000INV-18638530/10/2026GST185.65",
    "242332 Kent St, Sydney305100INV-18645730/10/2026Toilet Requisites O10.00", "242332 Kent St, Sydney900000INV-18645730/10/2026GST1.00",
    "19520-40 MEAGHER STREET305140INV-18645930/10/2026Toilet Requisites Oc176.40", "19520-40 MEAGHER STREET900000INV-18645930/10/2026GST17.64",
    "167360-362 KENT STREET305100INV-18684130/10/2026Toilet requisites O468.00", "167360-362 KENT STREET900000INV-18684130/10/2026GST46.80",
  ].join("\n");
  assert.deepEqual(remitItems("REMITTANCE ADVICE\nEntityNameAccount NoInvoiceDateReferenceAmount\n" + tgc + "\n", 1562900), [
    { inv: "184774", a: 27500 }, { inv: "184814", a: 218588 }, { inv: "184815", a: 165254 }, { inv: "184816", a: 335609 },
    { inv: "184818", a: 184200 }, { inv: "184930", a: 73973 }, { inv: "185015", a: 281575 }, { inv: "186385", a: 204217 },
    { inv: "186457", a: 1100 }, { inv: "186459", a: 19404 }, { inv: "186841", a: 51480 },
  ]);
  // Colliers' real layout: "Invoice,Entity,Amount,TaxAmount", amounts with one decimal — never the tax column
  const co = csvLines("Invoice,Entity,Amount,TaxAmount\r\nINV-184824,Surry Hills,3638.9,330.81\r\nINV-185501,Surry Hills,1487.2,135.2\r\n");
  assert.equal(co, "Invoice ; Entity ; Amount ; TaxAmount\nINV-184824 $3638.90\nINV-185501 $1487.20");
  assert.deepEqual(remitItems("Payment Advice from Colliers for 5,126.10\n" + co, 512610), [{ inv: "184824", a: 363890 }, { inv: "185501", a: 148720 }]);
  // the same saved as UTF-16 (with / without a byte-order mark) or tab separated (Excel "Unicode text")
  const { csvDecode } = await import("../lib/remittance-match.ts");
  const raw = "Invoice,Entity,Amount,TaxAmount\r\nINV-184824,Surry Hills,3638.9,330.81\r\nINV-185501,Surry Hills,1487.2,135.2\r\n";
  const want = "Invoice ; Entity ; Amount ; TaxAmount\nINV-184824 $3638.90\nINV-185501 $1487.20";
  assert.equal(csvLines(csvDecode(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(raw, "utf16le")]))), want);
  assert.equal(csvLines(csvDecode(Buffer.from(raw, "utf16le"))), want);
  assert.equal(csvLines(csvDecode(Buffer.from(raw, "utf8"))), want);
  assert.equal(csvLines(raw.replace(/,/g, "\t")), want);
  // the payment number alone is not an invoice; a header row stays plain text
  assert.equal(csvLines("Payment Number,Total\n5000209,5126.10"), "Payment Number ; Total\n5000209 ; 5126.10");
});

test("remittance: Strata Plus — the plan number only in the subject, glued onto the invoice (TF plan 371, 23 Nov 2026)", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const pdf = "Invoice NumberPayeeDate PaidInvoice DateOur Ref.Amount $\nINV-41214371 14 Bona Vista Avenue MAROUBRA NSW 203523/11/202630/09/202610809421$668.10\nDescriptionSeptember 2026 - Cleaning & Bin Management Services\nInvoice NumberPayeeDate PaidInvoice DateOur Ref.Amount $\nINV-42314371 14 Bona Vista Avenue MAROUBRA NSW 203523/11/202630/10/202610817548$817.68\nTotal$1,485.78\n";
  const st = "FW: Direct Credit Remittance Plan Number: 371\n" + pdf;
  assert.deepEqual(invTokens(st), ["41214", "42314"]);
  assert.deepEqual(remitItems(st, 148578), [{ inv: "41214", a: 66810 }, { inv: "42314", a: 81768 }]);
});
test("remittance: Lifetime Care / iCare PDF (Westpac PaymentsPlus), two invoices with the same amount (TPM, 14 Dec 2026)", async () => {
  const { remitItems } = await import("../lib/remittance-match.ts");
  const head = "FW: Remittance Advice 14 Dec 2026 from LIFETIME CARE AND SUPPORT AUTHORITY OF NEW SOUTH WALES - 779025503\nPayer Ref:01-100915000134492027\nReference No:1500013449\nDateInvoiceAmount Paid(AUD)\n";
  const want = [{ inv: "33591", a: 12650 }, { inv: "33585", a: 12650 }];
  assert.deepEqual(remitItems(head + "14 Dec 2026INV-33591126.50\n14 Dec 2026INV-33585126.50\n253.00\n", 25300), want);
  assert.deepEqual(remitItems(head + "14 Dec 2026 INV-33591 126.50\n14 Dec 2026 INV-33585 126.50\n253.00\n", 25300), want);
});
