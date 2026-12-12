const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const parser = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "kakao-draft.js"), "utf8"), parser);

test("PDF issue and due dates are not receipt dates", () => {
  const quote = parser.parseClientQuotationRequest([
    "Client Quotation Request", "QR No: QR123", "QR Issue Date: 03/12/2026",
    "Quotation Due Date: 20/12/2026", "Strata Plan Number: 123",
    "Client Address and Contact Details", "Address: 12 Example St",
    "Special Instructions", "This is a Request for a Quotation only", "Garden Maintenance",
  ].join("\n"));
  assert.equal(quote.request_number, "QR123");
  assert.equal(quote.site, "SP 123 (12 Example St)");
  assert.equal(quote.service, "Gardening");
  assert.equal(quote.received_date, undefined);
  assert.equal(quote.due_date, undefined);
});

test("first receipt is explicit and signature addresses are ignored", () => {
  const quote = parser.parseChatQuote("SP 123 (12 Example St)\nRequest date: 03/12/2026\nDate received: 09/12/2026\nKind regards,\nAddress: 9 Office St");
  assert.equal(quote.site, "SP 123 (12 Example St)");
  assert.equal(quote.received_date, "2026-12-09");
});

test("Outlook OCR excludes the inbox and signature", async () => {
  const { readOutlookCapture } = await import("./outlook-capture.js");
  const lines = [];
  function row(x, y, text) {
    const words = text.split(" ").map(token => {
      const start = x;
      x += token.length * 8 + 7;
      return { text: token, confidence: 95, bbox: { x0: start, x1: x - 7, y0: y, y1: y + 14 } };
    });
    lines.push({ words });
  }
  row(5, 10, "All Unread"); row(5, 70, "Re: SP 999 Cleaning");
  row(400, 30, "FW: SP 123 Gardening"); row(400, 80, "From: Example");
  row(400, 110, "To: Test"); row(400, 140, "Address: 12 Example St");
  row(400, 170, "Kind regards"); row(400, 200, "Address: 9 Office St");
  const { draft } = readOutlookCapture(lines, 1200, 800);
  assert.equal(draft.site, "SP 123 (12 Example St)");
  assert.equal(draft.service, "Gardening");
  assert.equal(readOutlookCapture(lines.slice(0, 2), 1200, 800).draft.needsMailCrop, true);
});
