// Read only the field which describes the worksite. A supplier, billing or
// signature address may be a perfectly valid street address on the same page.
const wordsText = words => words.map(w => w.text.trim()).join(" ").trim();
const streetType = /\b(?:street|st|road|rd|avenue|ave|way|drive|dr|lane|ln|court|ct|place|pl|parade|pde|crescent|cres|terrace|tce|boulevard|blvd|highway|hwy|circuit|cct|close|cl)\b/i;
const otherField = /@|\b(?:ABN|ACN|phone|mobile|email|supplier|invoice|billing|postal|attention|manager|contact|details|P\.?\s*O\.?\s+box)\b|\bc[\/\\]o\b|\bclo\b/i;
const houseNumber = /^\d+[a-z]?(?:[-/]\d+[a-z]?)*\b/i;

export function streetAddress(value) {
  const address = value.replace(/\s+/g, " ").replace(/^[\s:~]+|[,\s]+$/g, "");
  if (!houseNumber.test(address) || !streetType.test(address) || otherField.test(address) ||
      /[|<>;=]|\d{6,}/.test(address) || address.length > 250) return "";
  return address;
}

// The email may quote another email below it. Disagreeing subject addresses
// require review. Attachment names, signature lines and phone numbers are ignored.
export function subjectSite(lines) {
  const sites = new Set();
  for (const line of lines) {
    const subject = line.replace(/^(?:(?:subject|fw|fwd|re)\s*:\s*)+/i, "");
    if (subject === line) continue;
    const parts = subject.split(/\s*\|\s*/);
    const sp = parts[0].match(/^\s*SP\s*[#-]?\s*(\d+)\s*$/i);
    const property = /\bnew quotation request$/i.test(parts[1] ?? "") &&
      (parts[2] ?? "").match(/^(\d+)\s+(.+)$/);
    const address = streetAddress(sp ? parts[1] ?? "" : property ? property[2] : "");
    if (address) sites.add((sp ? "SP " + sp[1] : "Plan " + property[1]) + " (" + address + ")");
  }
  return sites.size > 1 ? { site: "", ambiguousSite: true } : { site: [...sites][0] ?? "" };
}

function planIn(text) {
  const match = text.match(/\bstrata\s+plan\s*(?:no\.?|number)?\s*[:#]?\s*(\d+)\b/i);
  return match ? "SP " + match[1] : "";
}

function site(plan, address) {
  return { site: plan && address ? plan + " (" + address + ")" : address || plan || "" };
}

// OCR can put both columns on a single line. Use the adjacent field's
// observed position, allowing for the header's inset inside its table cell.
function columnRows(rows, peer) {
  const right = peer.bbox.x0 - (peer.bbox.y1 - peer.bbox.y0);
  return rows.map(row => row.filter(w => w.bbox.x1 < right)).filter(row => row.length);
}

function trusted(words) {
  return words.length && words.every(w => w.confidence >= 45) ? wordsText(words) : "";
}

function addressValue(row) {
  const index = row?.findIndex(w => houseNumber.test(w.text)) ?? -1;
  return index < 0 ? [] : row.slice(index);
}

function ownerForm(rows, start) {
  const ownerRow = rows[start];
  const otherOwner = ownerRow.slice(1).find(w => /^the$/i.test(w.text));
  if (!otherOwner) return site("", "");
  const heading = rows.slice(Math.max(0, start - 4), start);
  const leftHeading = columnRows(heading, otherOwner).map(wordsText).join(" ");
  const rightText = rows.slice(Math.max(0, start - 3), start + 4)
    .map(row => wordsText(row.filter(w => w.bbox.x0 >= otherOwner.bbox.x0 - (otherOwner.bbox.y1 - otherOwner.bbox.y0)))).join(" ");
  // When the coloured section title is illegible, the adjacent invoice column
  // must be identifiable independently before the left column can be used.
  if (/invoice|billing/i.test(leftHeading) || /\bjob address\b/i.test(rightText) ||
      (!/\bjob address\b/i.test(leftHeading) && !/invoice|\bABN\b/i.test(rightText))) return site("", "");
  const left = columnRows(rows.slice(start), otherOwner);
  const plan = planIn(wordsText(left[0] ?? []));
  const street = streetAddress(trusted(left[1] ?? []));
  const suburb = trusted(left[2] ?? []);
  const locality = /^[a-z][a-z .'-]*\s+(?:NSW|ACT|VIC|QLD|SA|WA|TAS|NT)\s+\d{4}$/i.test(suburb) ? suburb : "";
  return site(plan, street && [street, locality].filter(Boolean).join(", "));
}

function buildingForm(rows, start) {
  const block = rows.slice(start);
  const end = block.findIndex(row => /^(?:suggested time|job manager|access contact|job details)/i.test(wordsText(row)));
  const fields = end < 0 ? block : block.slice(0, end);
  const peer = fields.flat().find(w => /^i?nvoice$/i.test(w.text));
  if (!peer) return site("", "");
  const left = columnRows(fields, peer);
  const field = pattern => left.find(row => pattern.test(wordsText(row))) ?? [];
  const plan = wordsText(field(/^plan number\b/i)).match(/^plan number\s*:\s*(\d+)\b/i);
  const street = streetAddress(trusted(addressValue(field(/^building address\b/i))));
  const suburb = trusted(field(/^suburb:/i)).replace(/^suburb:\s*/i, "");
  const postcode = trusted(field(/^postcode:/i)).match(/^postcode:\s*(\d{4})$/i);
  const locality = /^[a-z][a-z .'-]*$/i.test(suburb) && !otherField.test(suburb) ? suburb : "";
  return site(plan ? "Plan " + plan[1] : "", street && [street, [locality, postcode?.[1]].filter(Boolean).join(" ")].filter(Boolean).join(", "));
}

async function clientForm(rows, start, reread) {
  const block = rows.slice(start + 1);
  const end = block.findIndex(row => /special instructions|request for a quotation/i.test(wordsText(row)));
  const fields = end < 0 ? block : block.slice(0, end);
  const peer = fields.flat().find(w => /^site$/i.test(w.text));
  if (!peer) return site("", "");
  const left = columnRows(fields, peer);
  const plan = planIn(left.map(wordsText).join("\n"));
  const index = left.findIndex(row => /^address\b/i.test(wordsText(row)));
  const first = addressValue(left[index]);
  if (!first.length) return site(plan, "");
  const value = [...first];
  let previous = first[0].bbox;
  for (const row of left.slice(index + 1)) {
    const box = row[0].bbox;
    const height = previous.y1 - previous.y0;
    if (box.y0 < previous.y0 || box.y0 - previous.y1 > height * 2 ||
        Math.abs(box.x0 - first[0].bbox.x0) > height * 1.5 || otherField.test(wordsText(row))) break;
    value.push(...row);
    previous = box;
  }
  let address = trusted(value);
  if (!address) {
    // Retry only the value cell if the page-wide OCR was uncertain.
    const retry = await reread(value);
    if (retry && streetAddress(retry)) address = retry;
  }
  address = address.replace(/\bNew South Wales\b/gi, "NSW").replace(/,\s*Australia\b,?\s*/gi, " ");
  return site(plan, streetAddress(address));
}

export async function readCaptureSite(lines, reread) {
  const rows = lines.map(line => line.words).filter(row => row.length)
    .sort((a, b) => a[0].bbox.y0 - b[0].bbox.y0);
  const texts = rows.map(wordsText);
  const find = pattern => texts.findIndex(s => pattern.test(s));
  for (const heading of [/^client address and contact details/i, /^job address\b/i, /^property affected\b/i,
    /^(?:the )?owners.*strata plan.*(?:the )?owners.*strata plan/i]) {
    if (texts.filter(s => heading.test(s)).length > 1) return { site: "", ambiguousSite: true };
  }
  const client = find(/^Client Address and Contact Details/i);
  if (client >= 0) return clientForm(rows, client, reread);
  const owners = find(/^(?:the )?owners.*strata plan.*(?:the )?owners.*strata plan/i);
  if (owners >= 0) return ownerForm(rows, owners);
  const job = find(/^job address\b/i);
  if (job >= 0) return buildingForm(rows, job);

  const jobDetails = find(/^job details\b/i);
  if (jobDetails >= 0 && find(/^property affected\b/i) > jobDetails) {
    const end = texts.findIndex((s, i) => i > jobDetails && /^job description\b/i.test(s));
    const address = rows.slice(jobDetails + 1, end < 0 ? undefined : end).find(row => /^address\b/i.test(wordsText(row)));
    return site(planIn(texts.slice(0, jobDetails).join("\n")), streetAddress(trusted(addressValue(address))));
  }
  if (find(/^(?:subject|fw|fwd|re)\s*:/i) >= 0 || (find(/^from:/i) >= 0 && find(/^to:/i) >= 0)) {
    return subjectSite(rows.map(trusted));
  }
  // Recognisable form, unreadable field: keep it blank rather than filling
  // it from the supplier, invoice, site contact or footer.
  if (find(/quotation\s*request|quote request\s*[-/]|client address and contact|strata management company|^(?:billing address|postal address|invoice details|supplier\b|ABN\b|kind regards\b|best regards\b)/i) >= 0) return site("", "");
  return null;
}
