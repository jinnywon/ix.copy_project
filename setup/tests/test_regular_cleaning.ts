// "Cost of Regular Cleaning Service: N Visits per Week" quotes (owner, 4 Nov 2026). Synthetic text, no customer file.
import { parseQuoteText } from "../server/file-parser";

let passed = 0;
function ok(condition: boolean, message: string) {
  if (!condition) { console.error(`FAIL: ${message}`); process.exit(1); }
  passed++;
}

const quote = `
Service Proposal Details
Client: Your Building Services
Site Address: 1 Example St Sydney NSW 2000
Service Frequency: Cleaning – 3 Visits per Week | Bin Service – Weekly
Cost of Regular Cleaning Service: 3 Visits per Week
$234.35+gst per week / $12,186.20+gst per annum = $13,404.82 inc GST per annum
Tuesday – 9:30 am | Wednesday – 7:00 am | Friday – 10:30 am
(Arrival times have been scheduled as requested/discussed)
Cost of Weekly Bins Service:
$39.00+gst per week / $2,028.00+gst per annum = $2,230.80 inc GST per annum
Bins out/in: Tue/ Wed
`;

(async () => {
  const d = await parseQuoteText(quote);
  const items = d.lineItems.filter((l) => l.itemCode && l.itemCode !== ".");
  const clean = items.find((l) => l.itemCode === "Cleaning");
  ok(!!clean, "cleaning line is there");
  ok(clean!.unitAmount === 1015.52, `cleaning per month 234.35*52/12 = 1015.52 (got ${clean!.unitAmount})`);
  ok(/3 Visits per week/.test(clean!.description), "description says 3 visits per week");
  ok(/Tue, Wed, Fri/.test(clean!.description), "days Tue, Wed, Fri");
  ok(/234\.35 \/ week/.test(clean!.description), "weekly price in the description, as '234.35 / week' (owner, 12 Nov 2026)");
  ok(!/\d per (week|service|month)/.test(d.lineItems.map((l) => l.description).join("\n")), "no '<price> per …' left in the descriptions");
  const bins = items.find((l) => l.itemCode === "BM");
  ok(!!bins && bins.unitAmount === 169, "bins line still there (39*52/12 = 169)");
  console.log(`regular cleaning: ${passed} assertions passed`);
})();
