/**
 * Text of a PDF in the browser, with pdf.js (pdfjs-dist, Apache-2.0), loaded on demand: neither pdf.js nor its
 * worker is part of the editor's start-up. The worker is a separate file (`?url`, emitted into dist/assets/), served
 * by the dev server, `npm run serve`, the standalone app and the static web demo alike. If a module worker cannot be
 * started, pdf.js itself falls back to parsing on the main thread (slower, same result).
 * The single-file build leaves pdf.js out entirely (pdfFillStore.ts PDF_TEXT_AVAILABLE).
 *
 * Only the text layer is read (no rendering, no OCR): a scanned PDF has none. A PDF that needs a password to open
 * (a "user" password) cannot be read; one with only an owner password (restrictions on printing / copying) opens.
 */
import { itemsToLines, type PdfPage, type TextRun } from '../model/pdfFill';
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
      const tc = await page.getTextContent();
      const runs: TextRun[] = [];
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        const [a, b, c, d, x, y] = it.transform as number[];
        runs.push({ str: it.str, x, y, width: it.width || 0, height: it.height || Math.hypot(c, d) || Math.hypot(a, b) });
      }
      pages.push({ page: i, lines: itemsToLines(runs) });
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
