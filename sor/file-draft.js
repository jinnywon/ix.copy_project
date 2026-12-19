import { readOutlookCapture } from "./outlook-capture.js";
import { readCaptureSite } from "./capture-site.js";
import { parseChatQuote, parseClientQuotationRequest } from "./kakao-draft.js";
import { serviceFromLines } from "./service-classifier.js";

const readerURL = new URL("/sor/reader/", location.origin).href;
const maxPages = 10;
const maxPixels = 6_000_000;

export function parseFileDraft(source) {
  if (source.mailDraft) return source.mailDraft;
  const text = source.documentText || source.parseText;
  const client = parseClientQuotationRequest(text);
  const draft = client ?? parseChatQuote(source.parseText);
  // An ABN can precede the job on supplier forms. It ends a chat signature,
  // but must not cut off the description in a structured PDF or scan.
  if (!client && !draft.ambiguousSite && /^[ \t]*(?:job|quote)\s+description\b/im.test(text)) {
    const scope = serviceFromLines(text.split("\n").map(line => line.trim().replace(/\s+/g, " ")));
    draft.service = scope.service;
    draft.serviceReview = scope.serviceReview;
  }
  if (source.imageSite && !draft.ambiguousRequest) {
    draft.site = source.imageSite.site;
    draft.ambiguousSite = Boolean(source.imageSite.ambiguousSite);
  }
  return draft;
}

async function fileType(file) {
  if (!file.size || file.size > 15 * 1024 * 1024) throw new Error("Choose a file between 1 byte and 15 MB.");
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (String.fromCharCode(...header.slice(0, 5)) === "%PDF-") return "application/pdf";
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte)) return "image/png";
  if (header[0] === 255 && header[1] === 216 && header[2] === 255) return "image/jpeg";
  throw new Error("Choose a PDF, PNG or JPEG file.");
}

function canvasFor(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  return canvas;
}

function pageText(items) {
  let text = "";
  for (const item of items) {
    if (typeof item.str === "string") text += item.str + (item.hasEOL ? "\n" : " ");
  }
  return text.trim();
}

export async function readQuoteFile(file, status) {
  const mime = await fileType(file);
  const original = [], reliable = [], documentPages = [];
  let worker, pdfTask, mailDraft, imageSite;

  async function rereadAddress(canvas, words) {
    const left = Math.max(0, Math.min(...words.map(w => w.bbox.x0)) - 4);
    const top = Math.max(0, Math.min(...words.map(w => w.bbox.y0)) - 4);
    const right = Math.min(canvas.width, Math.max(...words.map(w => w.bbox.x1)) + 4);
    const bottom = Math.min(canvas.height, Math.max(...words.map(w => w.bbox.y1)) + 4);
    const { data } = await worker.recognize(canvas, {
      rectangle: { left, top, width: right - left, height: bottom - top }
    }, { text: true, blocks: true });
    const lines = (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines));
    return lines.length && lines.every(l => l.confidence >= 65 && l.words.every(w => w.confidence >= 45))
      ? lines.map(l => l.text.trim()).join(" ") : "";
  }

  async function readPixels(canvas, inspectMailbox = false) {
    if (!worker) {
      const { default: ocr } = await import("/sor/reader/ocr.mjs");
      // Language-loading errors are also reported through the library's error handler.
      worker = await new Promise((resolve, reject) => {
        ocr.createWorker("eng+kor", ocr.OEM.LSTM_ONLY, {
          workerPath: readerURL + "worker.min.js", corePath: readerURL, langPath: readerURL, errorHandler: reject,
        }).then(resolve, reject);
      });
    }
    const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
    const lines = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines));
    if (inspectMailbox) {
      const mail = readOutlookCapture(lines, canvas.width, canvas.height);
      if (mail) {
        original.push(mail.text);
        reliable.push(mail.parseText);
        mailDraft = mail.draft;
        return;
      }
      imageSite = await readCaptureSite(lines, words => rereadAddress(canvas, words));
    }
    original.push(data.text.trim());
    // Keep uncertain lines available for review, but don't use them to fill the form.
    for (const line of lines) {
      if (line.confidence >= 65 && line.words.every(word => word.confidence >= 45)) {
        reliable.push(line.text.trim());
      }
    }
  }

  try {
    if (mime === "application/pdf") {
      const pdfjs = await import("/sor/reader/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = readerURL + "pdf.worker.mjs";
      pdfTask = pdfjs.getDocument({
        data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false,
        cMapUrl: readerURL + "cmaps/", cMapPacked: true,
        standardFontDataUrl: readerURL + "standard_fonts/", wasmUrl: readerURL + "wasm/",
      });
      const pdf = await pdfTask.promise;
      if (pdf.numPages > maxPages) throw new Error("Choose a PDF with up to 10 pages.");
      for (let n = 1; n <= pdf.numPages; n++) {
        status("Reading page " + n + " of " + pdf.numPages + "…");
        const page = await pdf.getPage(n);
        const text = pageText((await page.getTextContent()).items);
        const firstLine = reliable.length;
        if (text) {
          original.push(text);
          reliable.push(text);
        }
        const imageOps = [pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject,
          pdfjs.OPS.paintInlineImageXObjectGroup, pdfjs.OPS.paintImageXObjectRepeat, pdfjs.OPS.paintImageMaskXObject];
        if (!text || (await page.getOperatorList()).fnArray.some(op => imageOps.includes(op))) {
          const size = page.getViewport({ scale: 1 });
          const scale = Math.min(2.5, 3600 / Math.max(size.width, size.height), Math.sqrt(maxPixels / (size.width * size.height)));
          const viewport = page.getViewport({ scale });
          const canvas = canvasFor(viewport.width, viewport.height);
          await page.render({ canvas, viewport }).promise;
          await readPixels(canvas);
        }
        // Prefer embedded form data to a second OCR reading of the same page.
        const hasFormText = /Q\.?\s*R\.?\s*(?:No\.?|Issue Date)|Client Address and Contact Details/i.test(text);
        documentPages.push(hasFormText ? text : reliable.slice(firstLine).join("\n"));
        page.cleanup();
      }
    } else {
      status("Reading image text…");
      const bitmap = await createImageBitmap(file);
      try {
        const scale = Math.min(2, 3600 / Math.max(bitmap.width, bitmap.height), Math.sqrt(maxPixels / (bitmap.width * bitmap.height)));
        const canvas = canvasFor(bitmap.width * scale, bitmap.height * scale);
        const context = canvas.getContext("2d");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        await readPixels(canvas, true);
      } finally {
        bitmap.close();
      }
    }
    return { file, mime, text: original.filter(Boolean).join("\n"), parseText: reliable.join("\n"),
      documentText: documentPages.join("\n"), mailDraft, imageSite };
  } catch (err) {
    if (err.name === "PasswordException") throw new Error("Choose an unlocked copy of this PDF.");
    if (err.message === "Choose a PDF with up to 10 pages.") throw err;
    throw new Error("This file could not be read. Try a clearer image or another copy of the PDF.");
  } finally {
    if (worker) await worker.terminate();
    if (pdfTask) await pdfTask.destroy();
  }
}
