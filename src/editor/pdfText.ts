/**
 * Text of a PDF in the browser, with pdf.js (pdfjs-dist, Apache-2.0), loaded on demand: neither pdf.js nor its
 * worker is part of the editor's start-up. The worker is a separate file (`?url`, emitted into dist/assets/), served
 * by the dev server, `npm run serve`, the standalone app and the static web demo alike. If a module worker cannot be
 * started, pdf.js itself falls back to parsing on the main thread (slower, same result).
 * The single-file build leaves pdf.js out entirely (pdfFillStore.ts PDF_TEXT_AVAILABLE).
 *
 * Only the text layer and vector line charts are read (no rendering, no OCR): a scanned PDF has neither. Charts are
 * looked for on pages with stroked paths (model/pdfCharts.ts, paths collected by pdfGraphics.ts).
 * A PDF that needs a password to open (a "user" password) cannot be read; one with only an owner password
 * (restrictions on printing / copying) opens.
 */
import { findCharts, type Chart } from '../model/pdfCharts';
import { itemsToLines, type PdfPage, type TextRun } from '../model/pdfFill';
import { pageStrokes, pageTexts, type PdfOps, type PdfPageLike } from './pdfGraphics';
import { PDF_TEXT_AVAILABLE, PDF_TEXT_UNAVAILABLE } from './pdfFillStore';

/** Pages read at most (test reports and datasheets put the key values first; manuals can be hundreds of pages). */
export const MAX_PAGES = 30;

export type PdfTextResult =
  | { ok: true; pages: PdfPage[]; nPages: number }
  | { ok: false; kind: 'password' | 'invalid' | 'unavailable' | 'error'; message: string };

type PdfJs = typeof import('pdfjs-dist');

/** Loader (undefined in the single-file build, so pdf.js is not bundled there). */
const loadLib: (() => Promise<PdfJs>) | undefined = PDF_TEXT_AVAILABLE
  ? () => Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  })
  : undefined;

let lib: Promise<PdfJs> | undefined;
function load(): Promise<PdfJs> {
  if (!loadLib) return Promise.reject(new Error(PDF_TEXT_UNAVAILABLE));
  lib ??= loadLib().catch((e) => { lib = undefined; throw e; });
  return lib;
}

/** Text of the first `maxPages` pages, one string per visual line. Never throws. */
export async function readPdfText(bytes: Uint8Array, maxPages = MAX_PAGES): Promise<PdfTextResult> {
  if (!loadLib) return { ok: false, kind: 'unavailable', message: PDF_TEXT_UNAVAILABLE };
  let pdfjs: PdfJs;
  try { pdfjs = await load(); } catch (e) {
    return { ok: false, kind: 'error', message: `Could not load the PDF reader (pdf.js): ${(e as Error).message || String(e)}` };
  }
  // pdf.js transfers the buffer to its worker: give it a copy.
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, disableFontFace: true });
  try {
    const doc = await task.promise;
    const n = Math.min(doc.numPages, maxPages);
    const pages: PdfPage[] = [];
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const texts = await pageTexts(page as unknown as PdfPageLike);
      // Lines from horizontal text only: a rotated axis title would join the tick labels beside it ("Gain [dB] 20").
      const runs: TextRun[] = texts.filter((t) => Math.abs(t.angle) < 1).map((t) => ({ str: t.str, x: t.x, y: t.y, width: t.w, height: t.h }));
      let charts: Chart[] = [];
      try {
        const strokes = await pageStrokes(page as unknown as PdfPageLike, pdfjs.OPS as unknown as PdfOps);
        if (strokes.length) charts = findCharts(i, texts, strokes);
      } catch { /* charts are extra: never lose the text because of them */ }
      pages.push({ page: i, lines: itemsToLines(runs), ...(charts.length ? { charts } : {}) });
      page.cleanup();
    }
    return { ok: true, pages, nPages: doc.numPages };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === 'PasswordException') {
      return { ok: false, kind: 'password', message: 'The PDF is protected by a password needed to open it, so its text cannot be read here. Enter the values by hand (or remove the protection with the password in a PDF tool and attach that copy).' };
    }
    if (name === 'InvalidPDFException') return { ok: false, kind: 'invalid', message: 'The file is not a valid PDF (pdf.js could not open it).' };
    return { ok: false, kind: 'error', message: `Could not read the PDF: ${(e as Error)?.message || String(e)}` };
  } finally {
    void task.destroy();
  }
}
