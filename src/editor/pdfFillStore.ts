/**
 * Opening the "Fill from PDF" review dialog from anywhere (canvas drop, inspector): a request goes to the dialog
 * host in App.tsx. Kept tiny and free of pdf.js so the main bundle does not grow; the dialog and pdf.js load on demand.
 */
import type { AttachTarget } from '../model/attachments';

/**
 * Reading PDFs needs pdf.js and its worker as separate files. The single-file build (`npm run build:single`)
 * leaves them out: they would almost double the file, and that build cannot attach PDFs anyway (no local server).
 */
export const PDF_TEXT_AVAILABLE = import.meta.env.MODE !== 'single';
export const PDF_TEXT_UNAVAILABLE = 'Reading values from PDFs is not part of the single-file build; use the CryoSchem app or npm run serve.';

export interface PdfFillRequest {
  /** The element (unit) the values are for. */
  instId: string;
  files: { name: string; bytes: Uint8Array }[];
  /** Where the PDFs were attached; undefined when they were not (no local server). */
  attachedTo?: AttachTarget;
  /** Set by openPdfFill: a new number per request (the dialog's React key). */
  seq?: number;
}

const listeners = new Set<(r: PdfFillRequest) => void>();
let seq = 0;

/** Ask the host to open the review dialog (no-op without a host, or in the single-file build). */
export function openPdfFill(r: PdfFillRequest): void {
  if (!PDF_TEXT_AVAILABLE || !r.files.length) return;
  const req = { ...r, seq: ++seq };
  for (const l of listeners) l(req);
}

/** Subscribe (the dialog host); returns the unsubscribe function. */
export function onPdfFill(l: (r: PdfFillRequest) => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
