// Isolated attachment reader. Input is the file itself, never a path or a remote URL.
import { copyFile, mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createWorker } from "tesseract.js";
import eng from "@tesseract.js-data/eng";
import kor from "@tesseract.js-data/kor";
import { readCaptureSite } from "./capture-site.js";
import { readOutlookCapture } from "./outlook-capture.js";

const maxPixels = 6_000_000;
const maxBytes = 15 * 1024 ** 2;
let worker;

function scaleFor(width, height, preferred) {
  if (!(width > 0 && height > 0)) throw Error("Invalid image dimensions");
  return Math.min(preferred, 3600 / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
}

// Reject oversized images before allocating a full native bitmap.
function dimensions(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  if (bytes.readUInt16BE(0) === 0xffd8) {
    let pos = 2;
    while (bytes[pos] === 0xff) {
      while (bytes[pos] === 0xff) pos++;
      const marker = bytes[pos++];
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        return [bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3)];
      }
      const length = bytes.readUInt16BE(pos);
      if (length < 2 || marker === 0xda) break;
      pos += length;
    }
  }
  throw Error("Expected PNG or JPEG");
}

async function ocr(canvas) {
  if (!worker) {
    // Tesseract expects both packaged language files under one local path.
    const langPath = await mkdtemp(join(tmpdir(), "ix-languages-"));
    const copies = [];
    try {
      for (const lang of [eng, kor]) {
        const name = lang.code + ".traineddata.gz";
        await copyFile(join(lang.langPath, name), join(langPath, name));
        copies.push(join(langPath, name));
      }
      worker = await createWorker("eng+kor", 1, {langPath, cacheMethod: "none"});
    } finally {
      await Promise.all(copies.map(path => unlink(path)));
      await rmdir(langPath);
    }
  }
  const image = canvas.toBuffer("image/png");
  const recognise = async options => {
    const {data} = await worker.recognize(image, options, {text: true, blocks: true});
    const lines = (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines));
    return {data, lines};
  };
  const {data, lines} = await recognise({});
  const mail = readOutlookCapture(lines, canvas.width, canvas.height);
  if (mail) return {text: mail.parseText, ocr: true, layout: mail.draft, confidence: data.confidence};
  const layout = await readCaptureSite(lines, async words => {
    const left = Math.max(0, Math.min(...words.map(w => w.bbox.x0)) - 4);
    const top = Math.max(0, Math.min(...words.map(w => w.bbox.y0)) - 4);
    const width = Math.min(canvas.width, Math.max(...words.map(w => w.bbox.x1)) + 4) - left;
    const height = Math.min(canvas.height, Math.max(...words.map(w => w.bbox.y1)) + 4) - top;
    const retry = await recognise({rectangle:{left, top, width, height}});
    return retry.lines.every(l => l.confidence >= 65 && l.words.every(w => w.confidence >= 45))
      ? retry.lines.map(l => l.text.trim()).join(" ") : "";
  });
  let text = data.text.trim();
  // On some scans page segmentation skips the large reference above the issue date.
  if (/Q\.?\s*R\.?\s*Issue Date/i.test(text) && !/\bQR\d{4,}\b/i.test(text)) {
    const header = await recognise({rectangle: {
      left: 0, top: 0, width: Math.ceil(canvas.width * .55), height: Math.ceil(canvas.height * .13)
    }});
    const ref = header.data.text.match(/\bQR\d{4,}\b/i);
    if (ref) text = ref[0] + "\n" + text;
  }
  return {text, ocr: true, layout, confidence: data.confidence};
}

async function readImage(bytes) {
  const [width, height] = dimensions(bytes);
  if (width * height > 32_000_000) throw Error("Too many pixels");
  const scale = scaleFor(width, height, 2);
  const image = await loadImage(bytes);
  const canvas = createCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return [await ocr(canvas)];
}

async function readPdf(bytes) {
  const task = getDocument({data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0,
    maxImageSize: 32_000_000, useSystemFonts: true});
  const pages = [];
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 10) throw Error("Page limit");
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const {items} = await page.getTextContent();
      const text = items.map(item => (item.str ?? "") + (item.hasEOL ? "\n" : " ")).join("").trim();
      if (text.replace(/\s/g, "").length >= 40) {
        pages.push({text});
      } else {
        const size = page.getViewport({scale: 1});
        const viewport = page.getViewport({scale: scaleFor(size.width, size.height, 2.5)});
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({canvas, canvasContext: canvas.getContext("2d"), viewport}).promise;
        const result = await ocr(canvas);
        if (!result.text) result.text = text;
        pages.push(result);
      }
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

try {
  const chunks = [];
  let size = 0;
  for await (const part of process.stdin) {
    size += part.length;
    if (size > maxBytes) throw Error("Attachment too large");
    chunks.push(part);
  }
  const bytes = Buffer.concat(chunks);
  const pages = bytes.subarray(0, 5).toString() === "%PDF-" ? await readPdf(bytes) : await readImage(bytes);
  if (pages.some(page => page.text.length > 100000)) throw Error("Too much text");
  process.stdout.write(JSON.stringify(pages));
} finally {
  if (worker) await worker.terminate();
}
