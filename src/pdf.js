// PDF bytes -> { title, markdown }, one section per page. Text comes from pdf.js (via unpdf);
// pages that are scanned images are rendered and read with Tesseract OCR.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractText, getDocumentProxy, getMeta, inspectPages, renderPageAsImage } from 'unpdf';

// Tesseract downloads each language's model on first use and keeps it here.
const OCR_CACHE = path.join(os.homedir(), '.cache', 'docs-harvester', 'tesseract');
const OCR_SCALE = 2; // render at 144 dpi; Tesseract needs ~150 dpi for body text
const SCANNED_MAX_CHARS = 20; // a page with less text than this...
const SCANNED_MIN_IMAGE = 0.3; // ...and images over this much of it is a scan

// --lang codes (as for YouTube captions) -> Tesseract language models.
const TESSERACT_LANGS = {
  ar: 'ara', de: 'deu', en: 'eng', es: 'spa', fr: 'fra', hi: 'hin', it: 'ita', ja: 'jpn', ko: 'kor',
  nl: 'nld', pl: 'pol', pt: 'por', ru: 'rus', sv: 'swe', tr: 'tur', uk: 'ukr', zh: 'chi_sim',
};

export function tesseractLang(lang) {
  const code = TESSERACT_LANGS[lang.split('-')[0].toLowerCase()];
  if (!code) throw new Error(`OCR does not support --lang ${lang}. Supported: ${Object.keys(TESSERACT_LANGS).join(', ')}.`);
  return code;
}

export const isPdf = (bytes) => new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';

/** Document title: the PDF's own Title (minus Word's "Microsoft Word - " export prefix), else the file name. */
export function pdfTitle(metaTitle, url) {
  const t = (metaTitle ?? '').replace(/^Microsoft Word - /, '').replace(/\.docx?$/i, '').trim();
  return t || decodeURIComponent(new URL(url).pathname.split('/').pop()).replace(/\.pdf$/i, '') || new URL(url).host;
}

/** Builds the Markdown document: title, source, then one "## Page N" section per page that has text. */
export function pdfToMarkdown({ title, url, pages }) {
  const out = [`# ${title}`, '', `- PDF: ${url}`, `- Pages: ${pages.length}`, ''];
  pages.forEach((text, i) => {
    const clean = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (clean) out.push(`## Page ${i + 1}`, '', clean, '');
  });
  return out.join('\n').trim();
}

/** Pages (1-based) that hold almost no text but are mostly images: scans that need OCR. */
export function scannedPages(inspections) {
  return inspections
    .map((p, i) => ({ ...p, page: i + 1 }))
    .filter((p) => p.textLength < SCANNED_MAX_CHARS && p.imageCoverage >= SCANNED_MIN_IMAGE)
    .map((p) => p.page);
}

async function ocrPages(pdf, pageNumbers, lang) {
  const { createWorker } = await import('tesseract.js');
  await fs.mkdir(OCR_CACHE, { recursive: true }); // tesseract.js skips caching when the folder is missing
  const worker = await createWorker(tesseractLang(lang), 1, { cachePath: OCR_CACHE });
  try {
    const out = new Map();
    for (const n of pageNumbers) {
      const png = await renderPageAsImage(pdf, n, { canvasImport: () => import('@napi-rs/canvas'), scale: OCR_SCALE });
      out.set(n, (await worker.recognize(Buffer.from(png))).data.text);
    }
    return out;
  } finally {
    await worker.terminate();
  }
}

/**
 * Reads a PDF's text, using OCR for scanned pages.
 * @param {Uint8Array} bytes the PDF file
 * @param {string} url where it came from (for the title fallback and the source line)
 * @param {{ lang?: string }} opts OCR language, as a --lang code (default "en")
 */
export async function pdfToDoc(bytes, url, { lang = 'en' } = {}) {
  let pdf;
  try {
    pdf = await getDocumentProxy(bytes);
  } catch (err) {
    throw new Error(`Could not read the PDF: ${err.message}`);
  }
  const { info } = await getMeta(pdf);
  const { text: pages } = await extractText(pdf, { mergePages: false });

  const scanned = scannedPages((await inspectPages(pdf)).pages);
  if (scanned.length) {
    for (const [n, text] of await ocrPages(pdf, scanned, lang)) pages[n - 1] = text;
  }
  if (!pages.some((p) => p.trim())) throw new Error('The PDF has no text, and OCR found none either.');

  const title = pdfTitle(info?.Title, url);
  return { title, markdown: pdfToMarkdown({ title, url, pages }), pages: pages.length, ocrPages: scanned.length };
}
