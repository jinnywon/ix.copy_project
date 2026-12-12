import { parseQuoteText, normalizeStantonBillingAddress } from "../server/file-parser";
import {
  buildGeneratedContactName,
  resolveBillingEmailAfterXeroSelection,
} from "../shared/xeroSetupRules";
import { buildXeroContactPayload } from "../server/xero-contact-payload";

let passed = 0;
function ok(condition: boolean, message: string) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
  passed++;
}

const workOrder = `
STANTON HILLIER PARKER
Work Order WORKORDER006081
Job Address:
Suite 109, 17 Warners Avenue, Bondi Beach
Agency:
Stanton Hillier Parker
Agency Contact:
Mrinaal Duggal
mrinaal.duggal@hillierparker.com
Site Contact:
Guus Lakerveld
0400 000 000
guus.lakerveld@gmail.com
Description:
Cleaning service
`;

const parsed = await parseQuoteText(workOrder);

ok(parsed.isStantonHillierParkerWorkOrder === true, "Stanton work order is narrowly identified");
ok(parsed.spNumber === "", "missing SP number remains empty");
ok(parsed.companyName === "Stanton Hillier Parker", "Agency supplies the company name");
ok(
  parsed.address === "Suite 109/17 Warners Ave Bondi Beach c/- Stanton Hillier Parker",
  "job address and agency form the normalized Xero billing address",
);
ok(
  parsed.email === "mrinaal.duggal@hillierparker.com",
  "Agency Contact email wins over Site Contact email",
);
ok(parsed.quoteNumber === "WORKORDER006081", "work order number is retained");
ok(
  buildGeneratedContactName(parsed) === "Stanton Hillier Parker",
  "no-SP contact name is company only, without sp or empty parentheses",
);
ok(
  !/[()]|^sp\b/i.test(buildGeneratedContactName(parsed)),
  "no-SP contact name never contains sp ()",
);
ok(
  normalizeStantonBillingAddress(
    "Suite 109, 17 Warners Avenue, Bondi Beach",
    "Stanton Hillier Parker",
  ) === "Suite 109/17 Warners Ave Bondi Beach c/- Stanton Hillier Parker",
  "Suite, street suffix, punctuation and c/- normalization are stable",
);
ok(
  resolveBillingEmailAfterXeroSelection(
    parsed.email,
    "guus.lakerveld@gmail.com",
    true,
  ) === "mrinaal.duggal@hillierparker.com",
  "selecting a Xero contact cannot replace Stanton Agency email with Site Contact email",
);
ok(
  resolveBillingEmailAfterXeroSelection(
    "old@example.com",
    "accounts@example.com",
    false,
  ) === "accounts@example.com",
  "other supplier Xero-selection behavior remains unchanged",
);
ok(
  buildGeneratedContactName({
    spNumber: "",
    address: "1 Test Street Sydney",
    companyName: "Other Strata",
  }) === "sp (1 Test Street Sydney) Other Strata",
  "other supplier no-SP naming remains unchanged",
);
ok(
  buildGeneratedContactName({
    spNumber: "",
    address: "1 Test Street Sydney",
    companyName: "Other Strata",
    isTeamForce: true,
  }) === "sp (1 Test Street Sydney) c/- Other Strata",
  "TeamForce no-SP naming remains unchanged",
);
ok(
  buildGeneratedContactName({
    spNumber: "54042",
    address: "58 Broughton St Mortdale",
    companyName: "Neighbourly Strata",
  }) === "SP 54042 (58 Broughton St Mortdale) Neighbourly Strata",
  "numbered-SP contact naming remains unchanged",
);
{
  const payload = buildXeroContactPayload({
    name: parsed.companyName,
    email: parsed.email,
    address: parsed.address,
    isStantonHillierParkerWorkOrder: true,
  });
  ok(
    JSON.stringify(payload) === JSON.stringify({
      name: "Stanton Hillier Parker",
      emailAddress: "mrinaal.duggal@hillierparker.com",
      addresses: [{
        addressType: "POBOX",
        addressLine1: "Suite 109/17 Warners Ave Bondi Beach c/- Stanton Hillier Parker",
      }],
    }),
    "Stanton new-contact payload includes the normalized billing address",
  );
}
{
  const payload = buildXeroContactPayload({
    name: "Other Strata",
    email: "accounts@other.test",
    address: "1 Test Street Sydney",
    isStantonHillierParkerWorkOrder: false,
  });
  ok(!("addresses" in payload), "other supplier contact payload remains address-free");
}

const missingAgencyEmail = await parseQuoteText(`
Stanton Hillier Parker
Work Order WORKORDER006082
Job Address: Suite 2, 20 Other Avenue, Sydney
Agency: Stanton Hillier Parker
Agency Contact: Mrinaal Duggal
Site Contact:
Guus Lakerveld
guus.lakerveld@gmail.com
`);
ok(
  missingAgencyEmail.email === "",
  "Site Contact email is never used when Agency Contact email is absent",
);

console.log(`stanton-work-order: ${passed} assertions passed`);