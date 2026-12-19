const assert = require("node:assert/strict");
const test = require("node:test");
let parser;
test.before(async () => { parser = await import("./kakao-draft.js"); });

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

test("combined chat services match the quote picker", () => {
  for (const label of ["Both", "Cleaning + Gardening", "Cleaning & Gardening"]) {
    assert.equal(parser.parseChatQuote("SP 123\nService: " + label).service, "Cleaning & Gardening");
  }
});

test("KakaoTalk classifies English and Korean work requests without a service label", () => {
  for (const [service, examples] of [
    ["Handyman", ["핸디맨 견적 부탁드려요", "출입문 손잡이 교체 요청", "Handy-man work", "Please fix the broken gate latch."]],
    ["Hard rubbish", ["대형 폐기물 수거 견적", "폐가구 처리", "Can you collect an old mattress?", "Bulky waste pick-up"]],
    ["Tree services", ["수목 작업 견적", "나무 가지치기 요청", "RFQ - Tree works outside U3", "Please prune the palm trees.", "Stump grinding"]],
    ["Gardening", ["Please quote for hedge trimming and lawn mowing.", "정원 관리 견적"]],
    ["Cleaning", ["Cleaning of the bin area", "Please quote for carpet cleaning.",
      "Cleaning of common areas\nRemove junk mail and collect rubbish from bins"]],
  ]) {
    for (const request of examples) {
      const draft = parser.parseChatQuote("[Handyman] [9:20 AM] SP 123 (7 Tree Services Lane)\n" + request);
      assert.equal(draft.site, "SP 123 (7 Tree Services Lane)");
      assert.equal(draft.service, service, request);
    }
  }
});

test("mixed or excluded jobs require review and generic words do not select a trade", () => {
  for (const text of ["No tree removal please", "핸디맨 제외", "Hard rubbish or tree works",
    "Handyman\nTree pruning", "수목 작업 및 청소 견적", "Hard rubbish removal not required", "대형 폐기물 수거 취소"]) {
    const draft = parser.parseChatQuote("SP 442\n" + text);
    assert.equal(draft.service, "", text);
    assert.ok(draft.serviceReview, text);
  }
  for (const text of ["SP 334 (15 Handyman Road)", "Service: TBD", "A tree in the courtyard", "Common area maintenance",
    "Weekly rubbish collection", "Please inspect bins.", "From: Tree Services\nSite: SP 334\nKind regards,\nLocal Handyman"]) {
    assert.equal(parser.parseChatQuote(text).service, "", text);
  }
});

test("client PDF reads the scope and preserves the request number without using supplier details", () => {
  for (const [description, service] of [
    ["Please replace a faulty door lock.", "Handyman"], ["Hard-waste collection", "Hard rubbish"],
    ["Tree works outside U3\nReduce the crown of the tree", "Tree services"], ["Tree removal\nHard rubbish", ""],
  ]) {
    const draft = parser.parseClientQuotationRequest([
      "CLIENT QUOTATION REQUEST", "Q.R. No. QR1234", "Issued to", "Example Cleaning", "ABN: 123456", "Strata Plan No: 123",
      "This is a Request for a Quotation only", "Common property", description, "Contact Us", "Example Gardening",
    ].join("\n"));
    assert.equal(draft.service, service, description);
    assert.equal(draft.request_number, "QR1234");
    assert.equal(draft.site, "SP 123");
  }
});

test("Outlook capture picks the open message only and treats conflicting scopes as review", async () => {
  const { readOutlookCapture } = await import("./outlook-capture.js");
  const row = (x, y, text, confidence=95) => ({words: text.split(" ").map((text, i) => ({
    text, confidence, bbox: { x0: x + i*55, x1: x + i*55 + 46, y0: y, y1: y+14 },
  }))});
  for (const [subject, work, service] of [
    ["Tree works", "Please remove the fallen tree", "Tree services"],
    ["Quote request", "Title: Hard rubbish collection", "Hard rubbish"],
    ["Quote request", "Please quote for minor repairs", "Handyman"],
    ["Tree pruning", "Please quote for minor repairs", ""],
  ]) {
    const { draft } = readOutlookCapture([
      row(2, 12, "All Unread"), row(2, 66, "Re: Cleaning"), row(410, 25, "FW: SP 234 " + subject),
      row(410, 60, "From: Example Gardening"), row(410, 95, "To: Test"), row(410, 125, work),
      row(410, 170, "Hard rubbish", 23), row(410, 220, "Regards"), row(410, 250, "Example Cleaning"),
    ], 1310, 800);
    assert.equal(draft.site, "SP 234");
    assert.equal(draft.service, service, subject);
  }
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
