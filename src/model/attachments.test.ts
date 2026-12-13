import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import {
  addAttachment, applyMigration, base64ToBytes, elementAttachments, embeddedAttachments, fileUsed, formatBytes, isPdf,
  isStored, moveAttachment, pdfBytes, removeAttachment, PDF_DATA_PREFIX,
} from './attachments';
import { diffSetups } from './diff';
import { parseSetup, serializeSetup } from './serialize';
import type { Attachment, Setup } from './types';
import { readFileSync } from 'node:fs';

const att = (file: string, name = 'ds.pdf'): Attachment => ({ file, name, bytes: 1000, sha256: 'ab'.repeat(32) });

/** the example setup with one catalogue part used by its first component. */
function withPart(): { s: Setup; inst: string; part: string } {
  const inst = exampleSetup.components[0];
  const s: Setup = {
    ...exampleSetup,
    parts: [...exampleSetup.parts, { id: 'p-test', type: inst.type, model: 'Test model' }],
    components: exampleSetup.components.map((c) => (c.id === inst.id ? { ...c, part: 'p-test' } : c)),
  };
  return { s, inst: inst.id, part: 'p-test' };
}

describe('PDF attachments (paths in the setup, files on disk)', () => {
  it('recognises a PDF by its header, not by its name', () => {
    expect(isPdf(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(true);
    expect(isPdf(new TextEncoder().encode('! Touchstone'))).toBe(false);
    expect(isPdf(new Uint8Array([0x25, 0x50]))).toBe(false);
  });

  it('stores only the path, no bytes, in the setup; survives save/open byte-identically', () => {
    const { s, inst, part } = withPart();
    const a = att('parts/p-test/manual.pdf');
    const setup = addAttachment(s, { kind: 'part', id: part }, a);
    expect(isStored(a)).toBe(true);
    expect(elementAttachments(setup.components.find((c) => c.id === inst)!, setup).part).toEqual([a]);
    expect(Object.keys(setup.files)).toEqual(Object.keys(s.files));
    const text = serializeSetup(setup);
    expect(text).not.toContain('data:application/pdf');
    expect(serializeSetup(parseSetup(text))).toBe(text);
    expect(s).not.toBe(setup); // pure
  });

  it('the same path twice on one owner is one entry (file reused)', () => {
    const { s, part } = withPart();
    const a = addAttachment(s, { kind: 'part', id: part }, att('parts/p-test/ds.pdf'));
    expect(addAttachment(a, { kind: 'part', id: part }, att('parts/p-test/ds.pdf'))).toBe(a);
  });

  it('removing unlinks only; moving switches owner and path', () => {
    const { s, inst, part } = withPart();
    const from = { kind: 'unit' as const, id: inst }, to = { kind: 'part' as const, id: part };
    const setup = addAttachment(s, from, att(`units/${inst}/cal.pdf`, 'cal.pdf'));
    const moved = moveAttachment(setup, from, to, `units/${inst}/cal.pdf`, 'parts/p-test/cal.pdf', 'cd'.repeat(32));
    expect(moved.components.find((c) => c.id === inst)!.attachments).toBeUndefined();
    expect(moved.parts.find((p) => p.id === part)!.attachments).toEqual([{ file: 'parts/p-test/cal.pdf', name: 'cal.pdf', bytes: 1000, sha256: 'cd'.repeat(32) }]);
    const removed = removeAttachment(moved, to, 'parts/p-test/cal.pdf');
    expect(removed.parts.find((p) => p.id === part)!.attachments).toBeUndefined();
  });

  it('a missing target is a no-op, never a throw', () => {
    expect(addAttachment(exampleSetup, { kind: 'part', id: 'nope' }, att('parts/nope/x.pdf'))).toBe(exampleSetup);
  });

  it('attaching to a unit shows in the diff like notes', () => {
    const { s, inst } = withPart();
    const setup = addAttachment(s, { kind: 'unit', id: inst }, att(`units/${inst}/cal.pdf`));
    expect(diffSetups(s, setup).components[inst]?.fields?.map((f) => f.field)).toEqual(['attachments']);
  });

  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(3_400_000)).toBe('3.4 MB');
  });
});

describe('migration of embedded PDFs', () => {
  const b64 = btoa('%PDF-1.7 test');
  function legacy() {
    const { s, inst, part } = withPart();
    const kP = `docs/part/${part}/manual.pdf`, kU = `docs/unit/${inst}/cal.pdf`;
    const setup: Setup = {
      ...s,
      files: { ...s.files, [kP]: PDF_DATA_PREFIX + b64, [kU]: PDF_DATA_PREFIX + b64 },
      parts: s.parts.map((p) => (p.id === part ? { ...p, attachments: [{ file: kP, name: 'manual.pdf', bytes: 13 }] } : p)),
      components: s.components.map((c) => (c.id === inst ? { ...c, attachments: [{ file: kU, name: 'cal.pdf', bytes: 13 }] } : c)),
    };
    return { setup, kP, kU, inst, part };
  }

  it('finds embedded PDFs and decodes them', () => {
    const { setup, kP, kU } = legacy();
    expect(embeddedAttachments(setup).map((e) => e.key).sort()).toEqual([kP, kU].sort());
    expect(new TextDecoder().decode(pdfBytes(setup.files[kP]))).toBe('%PDF-1.7 test');
    expect(base64ToBytes(b64).length).toBe(13);
  });

  it('rewrites to paths + sha256 and removes the data URLs; idempotent', () => {
    const { setup, kP, kU, inst, part } = legacy();
    const done = new Map([[kP, { file: 'parts/p-test/manual.pdf', sha256: 'aa' }], [kU, { file: `units/${inst}/cal.pdf`, sha256: 'bb' }]]);
    const out = applyMigration(setup, done);
    expect(out.files[kP]).toBeUndefined();
    expect(out.files[kU]).toBeUndefined();
    expect(out.parts.find((p) => p.id === part)!.attachments).toEqual([{ file: 'parts/p-test/manual.pdf', name: 'manual.pdf', bytes: 13, sha256: 'aa' }]);
    expect(embeddedAttachments(out)).toEqual([]);
    expect(fileUsed(out, kP)).toBe(false);
    expect(serializeSetup(out)).not.toContain('data:application/pdf');
    expect(applyMigration(out, done)).toBe(out);
  });

  it('keeps an embedded file that was not migrated', () => {
    const { setup, kP, kU } = legacy();
    const out = applyMigration(setup, new Map([[kP, { file: 'parts/p-test/manual.pdf', sha256: 'aa' }]]));
    expect(out.files[kU]).toBeDefined();
    expect(embeddedAttachments(out).length).toBe(1);
  });
});

describe('example', () => {
  it('serialises byte-identically to src/examples/example.json', () => {
    expect(serializeSetup(exampleSetup)).toBe(readFileSync('src/examples/example.json', 'utf8'));
  });
});
