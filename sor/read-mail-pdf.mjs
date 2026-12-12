import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
const chunks = [];
for await (const part of process.stdin) chunks.push(part);
const pdf = await getDocument({data:new Uint8Array(Buffer.concat(chunks)), isEvalSupported:false, verbosity:0}).promise;
try {
  if (pdf.numPages > 10) throw Error("Page limit");
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const {items} = await page.getTextContent();
    const text = items.map(item => (item.str ?? "") + (item.hasEOL ? "\n" : " ")).join("");
    if (!text.trim()) throw Error("Scanned page needs review");
    process.stdout.write(text + "\n");
  }
} finally { await pdf.destroy(); }
