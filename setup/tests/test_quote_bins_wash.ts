import { parseQuoteText } from "../server/file-parser";

let passed = 0;
function ok(condition: boolean, message: string) {
  if (!condition) { console.error(`FAIL: ${message}`); process.exit(1); }
  passed++;
}

const quote = `
Quote No: S51402
Service Proposal Details
Client: Strata One
Site Address: 71 Example Ave Newport NSW 2106
Service Frequency: Fortnightly Cleaning | 6-Monthly Bins Wash Service
Cost of Fortnightly Cleaning Service:
$78.26+gst per service / $2,034.76+gst per annum = $2,238.24 incl GST per annum
Cost of 6-Monthly Bins Wash Service:
$78.00+gst per service / $156.00= $171.60 incl GST per annum
*Bins out/in- Sun/Mon, R-W, Y-W2, G&B-W1 | 6-Monthly Bins wash & disinfect clean
*Units: 10 | Bins: R (240L x 3), Y (240L x 2)
*Please note that the bin out/in service is excluded.
*Additional cost of initial deep clean $250+gst

Recommended Services
*Additional cost of Internal Tile Floor Scrub Machine Clean: (as required) $1,000+gst
`;

(async () => {
  const d = await parseQuoteText(quote);
  const items = d.lineItems.filter((l) => l.id !== "date-code" && l.id !== "separator");
  const wash = items.find((l) => /Bins wash/i.test(l.description) && l.itemCode === "BM");
  ok(!!wash, "6-monthly bins wash line is there");
  ok(wash!.unitAmount === 13, `bins wash per month 78*2/12 = 13 (got ${wash!.unitAmount})`);
  console.log(`Bins wash: ${passed} assertions passed`);
})();
