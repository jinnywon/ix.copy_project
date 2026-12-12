import { test } from "node:test";
import assert from "node:assert/strict";
import { leadingDots, templateCounts } from "../lib/template-counts.ts";

const t = (name: string, over = {}) => ({ Type: "ACCREC", Status: "AUTHORISED", Contact: { Name: name }, ...over });

test("leadingDots ignores spaces and a '- ' marker", () => {
  assert.equal(leadingDots("..83 Point St Pyrmont"), 2);
  assert.equal(leadingDots("- ..Emerge Fire"), 2);
  assert.equal(leadingDots("....OZ Education"), 4);
  assert.equal(leadingDots("Office Pty Ltd"), 0);
  assert.equal(leadingDots("- SP 123"), 0);
});

test("TPM/TCCS: '..' residential, '....' both, others commercial; deleted and bills excluded", () => {
  const rows = [
    t("Office A"), t("Office B"), t("..Home 1"), t("- ..Home 2"), t("....Mixed"),
    t("..Gone", { Status: "DELETED" }), t("Supplier", { Type: "ACCPAY" }), t("Draft Co", { Status: "DRAFT" }),
  ];
  assert.deepEqual(templateCounts("TPM", rows), { templates: 6, commercial: 4, residential: 3 });
});

test("SOR: '*' commercial, others strata", () => {
  assert.deepEqual(templateCounts("SOR", [t("*60 Elizabeth St"), t("SP 1"), t("- SP 2"), t("=Core Building")]), {
    templates: 4, commercial: 1, strata: 3,
  });
});

test("TF: '_' retail, '*' commercial, others strata", () => {
  assert.deepEqual(templateCounts("TF", [t("_IGA"), t("*Biomedica"), t("SP 88517"), t("(Old) SP")]), {
    templates: 4, retail: 1, commercial: 1, strata: 2,
  });
});

test("SOR FOC templates: FOC (Commercial) counts its cleaning lines; FOC (Residential) is left out", async () => {
  const { focCommercialSites } = await import("../lib/template-counts.ts");
  const line = (Description: string) => ({ Description });
  const focC = t("*- FOC (Commercial)", {
    LineItems: [
      line("-COMMERCIAL"),
      line("C2 | APRIL GROUP 606/50 Holt St Surry Hills"),
      line("C4 | Kennedy Learmont 208/354 Eastern Valley Way Weekly Fri"),
      line("C4 | Kennedy Learmont 208/354 Eastern Valley Way Sanitary bin x1, 19.00"),
      line("C4 | IB Property 75 Nelson St Annandale"),
    ],
  });
  assert.equal(focCommercialSites(focC), 3);
  const focR = t("- FOC (Residential)", { LineItems: [line("Gary 21/63 St Marks Rd"), line("Steffan 91 Woolwich Rd")] });
  assert.deepEqual(templateCounts("SOR", [focC, focR, t("*Office"), t("SP 1")]), { templates: 4, commercial: 4, strata: 1 });
});

test("templatesFromInvoices: one per generating template, others ignored", async () => {
  const { templatesFromInvoices } = await import("../lib/template-counts.ts");
  const tpl = templatesFromInvoices([
    { RepeatingInvoiceID: "a", Contact: { Name: "..Home" } },
    { RepeatingInvoiceID: "a", Contact: { Name: "..Home" } }, // same template twice in a month
    { RepeatingInvoiceID: "b", Contact: { Name: "Office" } },
    { Contact: { Name: "One-off job" } },
  ]);
  assert.equal(tpl.length, 2);
  assert.deepEqual(templateCounts("TPM", tpl), { templates: 2, commercial: 1, residential: 1 });
});

test("strata regular count from invoices: no * / _ contacts, no ww/www refs, live only", async () => {
  const { strataInvoiceCount } = await import("../lib/template-counts.ts");
  const inv = (name: string, ref = "S3 July 2026", Status = "AUTHORISED") => ({ Status, Reference: ref, Contact: { Name: name } });
  const rows = [
    inv("SP 1"), inv("SP 2", "S5 July", "PAID"), inv("SP 3", "ww5 WO#1"), inv("SP 4", "www urgent"),
    inv("*Office"), inv("_Shop"), inv("SP 5", "S3", "VOIDED"), inv("SP 6", "S3", "DRAFT"), inv("- FOC (Residential)"),
  ];
  assert.equal(strataInvoiceCount("SOR", rows), 3); // SP 1, SP 2, _Shop
  assert.equal(strataInvoiceCount("TF", rows), 3); // SP 1, SP 2, - FOC (Residential)
});
