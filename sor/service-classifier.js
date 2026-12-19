// Both the browser and Outlook ingestion use the same bilingual vocabulary.
import rules from "./service-rules.json" with { type: "json" };

const pattern = parts => new RegExp(parts.join("|"), "i");
const services = Object.entries(rules.services).map(([name, parts]) => [name, pattern(parts)]);
const uncertain = pattern(rules.uncertain);
const metadata = pattern(rules.metadata);
const address = new RegExp(rules.address.join("|"), "gi");
const combined = "Cleaning & Gardening";
const start = /^(?:this is a request for a quotation only|(?:job|quote) description\b)/i;
const end = /^(?:job issued by|contact us|notes?\s*[:|~]|all invoices|work health|operational protocols|Q\.?R\.? issued by|site contact\s*[-:]|disclaimer\b)/i;

// Keep just the job scope on portal forms. Contact blocks, invoice text and
// contractor names elsewhere on the page are not descriptions of the job.
export function serviceFromLines(lines) {
  const form = lines.some(line => start.test(line));
  const found = new Set();
  let inScope = !form;
  for (const raw of lines) {
    if (start.test(raw)) inScope = true;
    if (end.test(raw)) inScope = false;
    if (!inScope && !/^(?:(?:job )?title|service|서비스|subject)\s*:/i.test(raw)) continue;
    const line = raw.normalize("NFKC").replace(address, " ").replace(/[-‐‑–—\s]+/g, " ").trim();
    if (!line || metadata.test(line)) continue;
    const labelled = /^(?:서비스|작업\s*종류|service)\s*:\s*/i;
    const value = line.replace(labelled, "");
    if (labelled.test(line) && /^both$/i.test(value)) {
      found.add("Cleaning");
      found.add("Gardening");
      continue;
    }
    const hits = services.filter(([, regex]) => regex.test(value)).map(([name]) => name);
    if (/^(?:garden|garden & plants)$/i.test(value)) hits.push("Gardening");
    if (!hits.length && !labelled.test(line)) continue;
    if (!hits.length || uncertain.test(value) ||
        (value.includes("?") && !/견적|요청|quote|quotation|price|estimate|could|would|please|can you/i.test(value))) {
      return { service: "", serviceReview: true };
    }
    for (const name of hits) found.add(name);
  }
  if (found.size === 2 && found.has("Cleaning") && found.has("Gardening")) return { service: combined };
  if (found.size > 1) return { service: "", serviceReview: true };
  return { service: [...found][0] || "" };
}
