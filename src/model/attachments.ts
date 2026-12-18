/**
 * PDF attachments (datasheets, manuals, calibration reports) on parts and physical units. Pure helpers,
 * Setup → Setup.
 *
 * Where an attachment belongs: a datasheet or manual describes the catalogue model, so a file dropped on an
 * element goes to its Part when it has one (shared by every element of that part), else to the Instance.
 * The inspector can move it between the two (e.g. a calibration report of one unit).
 *
 * Storage: the PDF is a file in the project's `datasheets/` folder (model/datasheetPath.ts for the layout; written
 * by the dev-server middleware, server/datasheets.ts). The setup keeps only `{file: relative path, name, bytes,
 * sha256}`. Setups from before (v0.5) embedded the bytes in Setup.files under `docs/…` as data URLs; those are
 * still readable and are moved to the folder on load when the server is available (planMigration /
 * applyMigration).
 */
import type { Attachment, Instance, Setup } from './types';
import { isDatasheetPath } from './datasheetPath';

export const PDF_DATA_PREFIX = 'data:application/pdf;base64,';

/** Where an attachment lives. */
export type AttachTarget = { kind: 'part' | 'unit'; id: string };

/** True if the bytes start with the PDF header "%PDF" (ISO 32000: the file begins with "%PDF-n.m"). */
export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Bytes of an embedded (legacy) PDF (Setup.files value), or undefined if the value is not a PDF data URL. */
export function pdfBytes(value: string | undefined): Uint8Array | undefined {
  if (!value?.startsWith(PDF_DATA_PREFIX)) return undefined;
  return base64ToBytes(value.slice(PDF_DATA_PREFIX.length));
}

/** "1.2 MB", "340 kB", "512 B" (SI units, as file managers on most systems show them). */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)} kB`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
}

/** The attachment list of a target (empty if the target does not exist). */
export function attachmentsAt(setup: Setup, t: AttachTarget): Attachment[] {
  const owner = t.kind === 'part' ? setup.parts.find((p) => p.id === t.id) : setup.components.find((c) => c.id === t.id);
  return owner?.attachments ?? [];
}

/** Attachments shown for an element: its part's and its own. */
export function elementAttachments(inst: Instance, setup: Setup): { part: Attachment[]; unit: Attachment[] } {
  const part = inst.part ? setup.parts.find((p) => p.id === inst.part) : undefined;
  return { part: part?.attachments ?? [], unit: inst.attachments ?? [] };
}

/** True if the attachment is a file in the datasheets folder (not an embedded legacy PDF). */
export const isStored = (a: Attachment) => isDatasheetPath(a.file);

/** True if any part, unit or measurement still refers to the file key. */
export function fileUsed(setup: Setup, key: string): boolean {
  return setup.components.some((c) => c.measured?.file === key || c.measured?.noiseFile === key || c.attachments?.some((a) => a.file === key))
    || setup.parts.some((p) => p.touchstone === key || p.attachments?.some((a) => a.file === key));
}

function setList(setup: Setup, t: AttachTarget, fn: (list: Attachment[]) => Attachment[]): Setup {
  const apply = <O extends { id: string; attachments?: Attachment[] }>(o: O): O => {
    if (o.id !== t.id) return o;
    const list = fn(o.attachments ?? []);
    const out: O = { ...o, attachments: list };
    if (!list.length) delete out.attachments;
    return out;
  };
  return t.kind === 'part' ? { ...setup, parts: setup.parts.map(apply) } : { ...setup, components: setup.components.map(apply) };
}

const exists = (setup: Setup, t: AttachTarget) =>
  t.kind === 'part' ? setup.parts.some((p) => p.id === t.id) : setup.components.some((c) => c.id === t.id);

/**
 * Add an attachment (the file is already on disk) to a part or unit. The same path twice on one owner is one
 * entry (the same file dropped again is reused). Returns the same setup if the target does not exist. Never throws.
 */
export function addAttachment(setup: Setup, t: AttachTarget, att: Attachment): Setup {
  if (!exists(setup, t)) return setup;
  if (attachmentsAt(setup, t).some((a) => a.file === att.file)) return setup;
  return setList(setup, t, (l) => [...l, att]);
}

/**
 * Remove an attachment from its owner. A stored file stays on disk (delete it by hand; Undo needs it). An embedded
 * legacy file is dropped from Setup.files unless something else still refers to it.
 */
export function removeAttachment(setup: Setup, t: AttachTarget, file: string): Setup {
  if (!attachmentsAt(setup, t).some((a) => a.file === file)) return setup;
  const out = setList(setup, t, (l) => l.filter((a) => a.file !== file));
  if (!(file in out.files) || fileUsed(out, file)) return out;
  const files = { ...out.files };
  delete files[file];
  return { ...out, files };
}

/**
 * Move an attachment from one owner to another (e.g. unit → part). `newFile`/`newSha` are the path of the copy
 * the caller stored in the destination's folder; without `newFile` the path is kept (embedded legacy files).
 * No-op if either owner or the attachment is missing.
 */
export function moveAttachment(setup: Setup, from: AttachTarget, to: AttachTarget, file: string, newFile?: string, newSha?: string): Setup {
  const a = attachmentsAt(setup, from).find((x) => x.file === file);
  if (!a || !exists(setup, to) || (from.kind === to.kind && from.id === to.id)) return setup;
  const moved: Attachment = newFile ? { ...a, file: newFile, ...(newSha ? { sha256: newSha } : {}) } : a;
  const removed = setList(setup, from, (l) => l.filter((x) => x.file !== file));
  return setList(removed, to, (l) => (l.some((x) => x.file === moved.file) ? l : [...l, moved]));
}

/** Embedded PDFs still referenced by attachments: `{ key, owner, name }`. */
export function embeddedAttachments(setup: Setup): { key: string; owner: AttachTarget; name: string }[] {
  const out: { key: string; owner: AttachTarget; name: string }[] = [];
  const scan = (kind: 'part' | 'unit', id: string, list?: Attachment[]) => {
    for (const a of list ?? []) if (!isStored(a) && setup.files[a.file]?.startsWith(PDF_DATA_PREFIX)) out.push({ key: a.file, owner: { kind, id }, name: a.name });
  };
  for (const p of setup.parts) scan('part', p.id, p.attachments);
  for (const c of setup.components) scan('unit', c.id, c.attachments);
  return out;
}

/** Result of storing one embedded PDF in the folder: the new path and checksum. */
export type MigratedFile = { file: string; sha256: string };

/**
 * Rewrite attachments whose embedded key is in `done` to the stored path (+ sha256) and drop those keys from
 * Setup.files. Idempotent; returns the same setup when nothing applies. Pure.
 */
export function applyMigration(setup: Setup, done: ReadonlyMap<string, MigratedFile>): Setup {
  if (!done.size) return setup;
  let changed = false;
  const fix = <O extends { attachments?: Attachment[] }>(o: O): O => {
    if (!o.attachments?.some((a) => done.has(a.file))) return o;
    changed = true;
    return { ...o, attachments: o.attachments.map((a) => { const m = done.get(a.file); return m ? { ...a, file: m.file, sha256: m.sha256 } : a; }) };
  };
  const out: Setup = { ...setup, parts: setup.parts.map(fix), components: setup.components.map(fix) };
  if (!changed) return setup;
  const files = { ...out.files };
  for (const k of done.keys()) if (!fileUsed(out, k)) delete files[k];
  return { ...out, files };
}
