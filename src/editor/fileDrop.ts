/**
 * Files dropped (or picked) for an element: PDFs and Touchstone files, mixed in one drop.
 *  - PDFs (recognised by the %PDF header) are stored in the datasheets folder through the local server and attached
 *    to `pdfTo` (model/attachments.ts); then the "Fill from PDF" review dialog is offered (pdfFillStore.ts).
 *  - A Touchstone file (*.sNp, or Touchstone 2 under any name, e.g. *.ts) is validated (parse, shape, port count vs the element's RF ports) and stored in the
 *    setup as `touchstoneTo`'s data (part: vendor / datasheet S-parameters; unit: its measurement). No server needed.
 *    Port-count mismatches and replacing existing data are confirmed by the user first.
 * Everything a drop changes is one undo step. Never throws; the result text is for the user.
 */
import { addAttachment, formatBytes, type AttachTarget } from '../model/attachments';
import { checkTouchstoneFor, CLASSIFY_HEAD_BYTES, classifyFile, currentTouchstone, formatFreqRange, touchstoneKey, setTouchstone } from '../model/touchstoneAttach';
import type { Attachment, Setup } from '../model/types';
import { datasheetServer, dirFor, NEEDS_SERVER, storePdf } from './datasheetApi';
import { openPdfFill, PDF_TEXT_AVAILABLE, PDF_TEXT_UNAVAILABLE } from './pdfFillStore';

type Update = (fn: (s: Setup) => Setup, coalesce?: string) => void;

export interface ReadFile { name: string; bytes: Uint8Array }

/** Store PDFs in the target's folder of the datasheets store. Returns the attachments and readable errors. */
export async function storePdfs(where: AttachTarget, pdfs: ReadFile[]): Promise<{ atts: Attachment[]; errors: string[] }> {
  const atts: Attachment[] = [], errors: string[] = [];
  for (const f of pdfs) {
    try {
      const r = await storePdf(dirFor(where), f.name, f.bytes);
      atts.push({ file: r.file, name: f.name, bytes: r.bytes, sha256: r.sha256 });
    } catch (e) { errors.push((e as Error).message); }
  }
  return { atts, errors };
}

/** "the part Example Corp XYZ" / "HEMT 1" for messages. */
export function targetName(setup: Setup, t: AttachTarget): string {
  if (t.kind === 'part') {
    const p = setup.parts.find((x) => x.id === t.id);
    return `the part ${p ? `${p.manufacturer ? `${p.manufacturer} ` : ''}${p.model}` : t.id}`;
  }
  const c = setup.components.find((x) => x.id === t.id);
  return c?.label || t.id;
}

export interface DropOptions {
  /** The document when the files were dropped (for checks; the change itself reads the current document). */
  setup: Setup;
  update: Update;
  /** The element the files were dropped on (its RF ports are checked against Touchstone data). */
  instId: string;
  files: File[];
  /** Where PDFs go. */
  pdfTo: AttachTarget;
  /** Where Touchstone data go (part: vendor data; unit: measured). */
  touchstoneTo: AttachTarget;
  /** Offer the "Fill from PDF" dialog for the PDFs (default true). */
  offerFill?: boolean;
}

export interface DropResult { ok: boolean; changed: boolean; text: string }

/** Dropped files sorted by kind (PDF by header, Touchstone by name or [Version] line; model/touchstoneAttach.ts). */
export async function readDropped(files: File[]): Promise<{ pdfs: ReadFile[]; touchstones: { name: string; text: string }[]; other: string[] }> {
  const pdfs: ReadFile[] = [], touchstones: { name: string; text: string }[] = [], other: string[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const kind = classifyFile(f.name, bytes.subarray(0, CLASSIFY_HEAD_BYTES));
    if (kind === 'pdf') pdfs.push({ name: f.name, bytes });
    else if (kind === 'touchstone') touchstones.push({ name: f.name, text: new TextDecoder().decode(bytes) });
    else other.push(f.name);
  }
  return { pdfs, touchstones, other };
}

/** Message for files that are neither PDFs nor Touchstone files. */
export const notAttachable = (names: string[]) =>
  `Not a PDF (no %PDF header) or Touchstone file (.s1p, .s2p, …, or Touchstone 2 starting with [Version]), not attached: ${names.join(', ')}.`;

export async function dropFiles(o: DropOptions): Promise<DropResult> {
  const { setup, update, files } = o;
  const inst = setup.components.find((c) => c.id === o.instId);
  if (!inst || !files.length) return { ok: false, changed: false, text: inst ? '' : 'The element no longer exists.' };
  const { pdfs, touchstones, other } = await readDropped(files);
  const done: string[] = [], problems: string[] = [];

  // Touchstone: one data set per part / unit.
  let ts: { key: string; text: string } | undefined;
  if (touchstones.length > 1) {
    problems.push(`Several Touchstone files dropped (${touchstones.map((t) => t.name).join(', ')}): a part or unit holds one data set. Drop them one at a time; none attached.`);
  } else if (touchstones.length === 1) {
    const t = touchstones[0];
    const r = checkTouchstoneFor(t.name, t.text, inst, setup);
    const what = o.touchstoneTo.kind === 'part' ? `vendor / datasheet S-parameters of ${targetName(setup, o.touchstoneTo)}` : `measured S-parameters of ${targetName(setup, o.touchstoneTo)}`;
    if (!r.ok) problems.push(`Not attached: ${r.error}`);
    else {
      const prev = currentTouchstone(setup, o.touchstoneTo);
      const key = touchstoneKey(o.touchstoneTo, t.name);
      let go = true;
      if (r.mismatch) go = window.confirm(`Port count does not match.\n\n${r.mismatch}\n\nAttach ${t.name} anyway?`);
      if (go && prev) {
        go = window.confirm(prev === key
          ? `Replace the ${what} (${prev.split('/').pop()}) with the new content of ${t.name}?`
          : `Replace the ${what} (${prev.split('/').pop()}) with ${t.name}?`);
      }
      if (go) {
        ts = { key, text: t.text };
        done.push(`Set the ${what} to ${t.name} (${r.nPorts} port${r.nPorts > 1 ? 's' : ''}, ${r.points} points, ${formatFreqRange(r.fMinHz, r.fMaxHz)}).${r.refNote ? ` Note: ${r.refNote}` : ''}${r.mismatch ? ' Port count differs from the element (see inspector).' : ''}`);
      } else problems.push(`${t.name} not attached.`);
    }
  }

  // PDFs: stored through the local server.
  let atts: Attachment[] = [];
  if (pdfs.length) {
    if (await datasheetServer(true)) {
      const r = await storePdfs(o.pdfTo, pdfs);
      atts = r.atts;
      problems.push(...r.errors);
      if (atts.length) done.push(`Attached ${atts.map((a) => `${a.name} (${formatBytes(a.bytes)})`).join(', ')} to ${targetName(setup, o.pdfTo)} (datasheets folder).`);
    } else problems.push(`${NEEDS_SERVER} PDF not attached: ${pdfs.map((p) => p.name).join(', ')}.`);
  }
  if (other.length) problems.push(notAttachable(other));

  const changed = !!ts || atts.length > 0;
  if (changed) {
    update((s) => {
      let out = atts.reduce((acc, a) => addAttachment(acc, o.pdfTo, a), s);
      if (ts) out = setTouchstone(out, o.touchstoneTo, ts.key, ts.text);
      return out;
    });
  }

  if (pdfs.length && o.offerFill !== false) {
    if (PDF_TEXT_AVAILABLE) {
      // Read values from the PDFs that were attached, or from all of them when none could be stored (no server).
      const stored = new Set(atts.map((a) => a.name));
      const read = atts.length ? pdfs.filter((p) => stored.has(p.name)) : pdfs;
      openPdfFill({ instId: inst.id, files: read, attachedTo: atts.length ? o.pdfTo : undefined });
    } else problems.push(PDF_TEXT_UNAVAILABLE);
  }
  return { ok: !problems.length, changed, text: [...done, ...problems].join(' ') };
}

/** Open a file picker; resolves with the chosen files (empty when cancelled). */
export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.onchange = () => resolve(Array.from(i.files ?? []));
    i.click();
  });
}

/** File-picker filter for Touchstone files (.ts: Touchstone 2; recognised by its [Version] line). */
export const TOUCHSTONE_ACCEPT = '.s1p,.s2p,.s3p,.s4p,.s5p,.s6p,.s7p,.s8p,.s9p,.s10p,.s11p,.s12p,.ts';
