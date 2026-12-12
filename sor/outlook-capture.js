import { streetAddress, subjectSite } from "./capture-site.js";

const mailPrefix = /^(?:fw|fwd|re):$/i;
const headerLabel = /^(?:from|sent|to|subject):$/i;
const centreY = word => (word.bbox.y0 + word.bbox.y1) / 2;
const wordHeight = word => Math.max(1, word.bbox.y1 - word.bbox.y0);

// OCR lines can span the inbox and the message, even in the middle of a word
// sequence. Locate the open subject using a second, independently aligned header.
function readingPane(words, width, height) {
  const top = words.filter(w => w.bbox.y0 < height * 0.22);
  const unread = top.find(w => /^unread$/i.test(w.text));
  const sortControl = top.find(w => /^by(?:flag|date)\W*v?$/i.test(w.text));
  const toolbar = Boolean(sortControl || (unread &&
    top.some(w => /^(?:a[lti]l?|by|followup)$/i.test(w.text))));
  const subjects = words.filter(w => mailPrefix.test(w.text) && w.confidence >= 45);
  const headers = words.filter(w => headerLabel.test(w.text) && w.confidence >= 55);
  const aligned = (a, b) => Math.abs(a.bbox.x0 - b.bbox.x0) <= wordHeight(a);
  const repeatedColumn = group => group.find(a =>
    a.bbox.x0 < width / 2 && group.filter(b => aligned(a, b)).length >= 3);
  // A vertically cropped inbox can lose its toolbar. Original messages may
  // also lack forwarding prefixes, while sender labels repeat down the list.
  const listColumn = repeatedColumn(subjects) ?? repeatedColumn(headers.filter(w => /^from:$/i.test(w.text)));
  const listVisible = toolbar || Boolean(listColumn);
  const leftEvidence = Math.max(listColumn?.bbox.x1 ?? 0, unread?.bbox.x1 ?? 0, sortControl?.bbox.x1 ?? 0);
  const candidates = subjects.filter(subject =>
    subject.bbox.y0 < height * 0.22 &&
    (!listVisible || subject.bbox.x0 > leftEvidence + 3 * wordHeight(subject)) &&
    new Set(headers.filter(h => h.bbox.y0 > subject.bbox.y1 && aligned(subject, h))
      .map(h => h.text.toLowerCase())).size >= 2);
  if (!listVisible && !candidates.length) return null;
  if (candidates.length !== 1) return { needsCrop: true };

  const subject = candidates[0];
  const left = subject.bbox.x0 - wordHeight(subject) / 2;
  return { words: words.filter(w => w.bbox.x0 >= left && centreY(w) >= subject.bbox.y0) };
}

// Table labels and values are often in different OCR blocks. Pair them by
// their vertical position after excluding all words outside the reading pane.
function messageRows(words) {
  const rows = [];
  for (const word of words.sort((a, b) => centreY(a) - centreY(b))) {
    let row = rows[rows.length - 1];
    const y = centreY(word), height = wordHeight(word);
    if (!row || y - row.y > 0.6 * Math.min(row.height, height)) {
      row = { y, height, words: [] };
      rows.push(row);
    }
    row.words.push(word);
  }
  return rows.map(({ words }) => words.sort((a, b) => a.bbox.x0 - b.bbox.x0));
}

function parseMailDetails(lines, rows) {
  const plans = new Set(), addresses = new Set(), services = new Set();
  const titleSite = subjectSite(lines);
  const subjectReferences = new Set();
  const trustedLines = new Set(lines);
  let strataPlan = false;
  let lastPlanField = -Infinity;
  for (const [i, line] of lines.entries()) {
    const subject = /^(?:fw:|fwd:|re:|subject:)/i.test(line);
    const plan = line.match(/\bstrata plan (?:no\.?|number)\s*:\s*(\d+)\b/i);
    if (plan) {
      plans.add(plan[1]);
      strataPlan = true;
    }
    const planNumber = line.match(/^plan number\s*:\s*(\d+)\b/i);
    if (planNumber) plans.add(planNumber[1]);
    if (/^(?:strata plan|p[li]an number|job address)\b/i.test(line)) lastPlanField = i;
    if (/^(?:thanks|thank you|invoice|billing|supplier|postal address)\b/i.test(line)) lastPlanField = -Infinity;
    // From, Sent and To can separate a subject's SP number from its first address line.
    if (lastPlanField === i - 1 && /^(?:from|sent|to|cc):/i.test(line)) lastPlanField = i;
    if (subject) {
      const reference = line.match(/\bquote request for (\d+)\b/i);
      if (reference) subjectReferences.add(reference[1]);
      for (const match of line.matchAll(/\bSP\s*[#-]?\s*(\d+)\b/gi)) {
        plans.add(match[1]);
        strataPlan = true;
        lastPlanField = i;
      }
      const property = line.match(/\bnew quotation request\s*\|\s*(\d+)\s+(\d[\w/-]*\s+[^|]+?)\s*\|/i);
      if (property) {
        plans.add(property[1]);
        const address = streetAddress(property[2]);
        if (address) addresses.add(address);
      }
    }
    const address = line.match(/^Address\s*:\s*(\d[\w/-]*\s+.+)$/i);
    if (address && i - lastPlanField <= 2) {
      const street = streetAddress(address[1]);
      if (street) addresses.add(street);
    }
    // Use a service in a request title, never a signature or another message.
    if ((subject || /^Title\s*:/i.test(line)) && !/\b(?:not|no|except|excluding|cancelled|or)\b/i.test(line)) {
      if (/\bcleaning\b/i.test(line)) services.add("Cleaning");
      if (/\b(?:gardening|garden (?:maintenance|& plants))\b/i.test(line)) services.add("Gardening");
    }
  }
  // At small sizes OCR may confuse "l" and "I" in the table label. Only use
  // that row if its legible number is repeated in a trusted message subject.
  for (const [i, row] of rows.entries()) {
    const text = row.map(word => word.text).join(" ");
    const field = text.match(/^p[li]an\s+number\s*:\s*(\d+)$/i);
    if (field && subjectReferences.has(field[1]) &&
        row.some(word => word.text === field[1] && word.confidence >= 80)) {
      plans.add(field[1]);
      const next = (rows[i + 1] ?? []).map(word => word.text).join(" ");
      const adjacent = next.match(/^Address\s*:\s*(\d[\w/-]*\s+.+)$/i);
      if (adjacent && trustedLines.has(next) && streetAddress(adjacent[1])) {
        addresses.add(streetAddress(adjacent[1]));
      }
    }
  }
  if (plans.size > 1 || addresses.size > 1 || titleSite.ambiguousSite) return { ambiguousSite: true };
  const [plan] = plans, [address] = addresses;
  const site = plan ? (strataPlan ? "SP " : "Plan ") + plan + (address ? " (" + address + ")" : "") : address || "";
  // A pipe-delimited subject can contain the complete site for that plan.
  return { site: address ? (site.length <= 300 ? site : "") : titleSite.site || site,
    service: services.size === 1 ? [...services][0] : "" };
}

export function readOutlookCapture(lines, width, height) {
  const pane = readingPane(lines.flatMap(line => line.words), width, height);
  if (!pane) return null;
  if (pane.needsCrop) return { text: "", parseText: "", draft: { needsMailCrop: true } };
  const rows = messageRows(pane.words);
  const rowText = row => row.map(word => word.text).join(" ");
  const signature = rows.findIndex(row =>
    /^(?:(?:kind regards|best regards|regards|cheers|warm regards|thanks and regards)\b|--|ABN\s*[:#]?\s*\d)/i.test(rowText(row)));
  const body = signature === -1 ? rows : rows.slice(0, signature);
  const reliable = body.filter(row => row.every(w => w.confidence >= 45) &&
    row.reduce((sum, w) => sum + w.confidence, 0) >= 65 * row.length).map(rowText);
  return { text: rows.map(rowText).join("\n"), parseText: reliable.join("\n"), draft: parseMailDetails(reliable, body) };
}
