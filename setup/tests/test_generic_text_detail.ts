// 주소도 항목도 없는 짧은 견적 글: 붙여 넣은 내용이 그대로 인보이스 설명이 돼야 한다 ("Service as quoted" 가 아니라).
// 2026-09-23 실제 사례: "Three letterbox broken repaired / $250+GST" → Xero 에 'Service as quoted' 로 들어감.
import { parseQuoteText, genericDetailLines } from "../server/file-parser";

let passed = 0;
function ok(condition: boolean, message: string) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
  passed++;
}

const a = await parseQuoteText("Three letterbox broken repaired\n$250+GST");
ok(a.lineItems.length >= 1, "one billable line");
const item = a.lineItems.find((l) => l.unitAmount === 250)!;
ok(!!item, "amount 250 parsed");
ok(item.description === "Three letterbox broken repaired", `description is the pasted detail (got: ${item.description})`);

const b = await parseQuoteText("Hi Brian,\nRepair of two bin room doors and repaint $480 + GST\nRegards\nJake");
const ib = b.lineItems.find((l) => l.unitAmount === 480)!;
ok(!!ib, "amount at end of the line parsed");
ok(ib.description === "Repair of two bin room doors and repaint", `greeting/signature dropped, amount stripped (got: ${ib.description})`);

ok(genericDetailLines("$250+GST").length === 0, "amount-only text gives no detail");
const c = await parseQuoteText("$250+GST");
ok(c.lineItems.find((l) => l.unitAmount === 250)!.description === "Service as quoted", "no detail → Service as quoted");

console.log(`generic text detail: ${passed} assertions passed`);
