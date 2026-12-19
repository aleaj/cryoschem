import { describe, expect, it } from 'vitest';
import { checkTouchstone, checkTouchstoneFor, classifyFile, currentTouchstone, elementRfPorts, formatFreqRange, isTouchstoneName, setTouchstone, touchstoneKey } from './touchstoneAttach';
import { loadFile } from '../sim/models';
import type { Setup } from './types';
import { validateSetup } from './validate';

const enc = (s: string) => new TextEncoder().encode(s);
// Synthetic data (flat −20 dB), not from any device.
const S2P = '! synthetic\n# GHz S DB R 50\n4 -30 0 -20 0 -20 0 -30 0\n6 -30 0 -20 0 -20 0 -30 0\n8 -30 0 -20 0 -20 0 -30 0\n';
const S1P = '# GHz S DB R 50\n4 -30 0\n6 -30 0\n8 -30 0\n';
const S3P = '# GHz S RI R 50\n' + [4, 5].map((f) => `${f} 0 0 1 0 0 0\n0 0 0 0 1 0\n1 0 0 0 0 0\n`).join('');

describe('file classification', () => {
  it('knows Touchstone names in any case, PDFs by their header', () => {
    for (const n of ['a.s1p', 'b.S2P', 'c.s4p', 'd.s9p', 'e.s12p']) expect(isTouchstoneName(n)).toBe(true);
    for (const n of ['a.snp', 'a.s0p', 'a.txt', 'a.s2p.pdf', 's2p']) expect(isTouchstoneName(n)).toBe(false);
    expect(classifyFile('report.pdf', enc('%PDF-1.7'))).toBe('pdf');
    expect(classifyFile('odd-name.s2p', enc('%PDF-1.4'))).toBe('pdf');
    expect(classifyFile('amp.S2P', enc('! Touchstone'))).toBe('touchstone');
    expect(classifyFile('notes.txt', enc('hello'))).toBe('other');
    expect(classifyFile('fake.pdf', enc('<html>'))).toBe('other');
  });
});

describe('checkTouchstone', () => {
  it('accepts a matching file and reports ports, points and range', () => {
    const r = checkTouchstone('amp.s2p', S2P, ['1', '2']);
    expect(r).toEqual({ ok: true, nPorts: 2, points: 3, fMinHz: 4e9, fMaxHz: 8e9 });
    expect(checkTouchstone('sw.s3p', S3P, ['a', 'b', 'c'])).toMatchObject({ ok: true, nPorts: 3, points: 2 });
  });
  it('warns when the port count differs from the element', () => {
    const r = checkTouchstone('amp.s2p', S2P, ['com', '1', '2', '3']);
    expect(r.ok && r.mismatch).toMatch(/2 ports; this element has 4 RF ports \(com, 1, 2, 3\).*\(2, 3\) are treated as matched loads/);
    const r2 = checkTouchstone('sw.s3p', S3P, ['1', '2']);
    expect(r2.ok && r2.mismatch).toMatch(/maps the file's ports as 1 → 1, 2 → 2, 3 → \(none\)\. Data port 3 is ignored/);
    const r3 = checkTouchstone('t.s1p', S1P, []);
    expect(r3.ok && r3.mismatch).toMatch(/no RF ports/);
  });
  it('rejects files whose data do not fit the name, or that do not parse', () => {
    expect(checkTouchstone('amp.s1p', S2P, ['1'])).toMatchObject({ ok: false, error: expect.stringMatching(/first data line has 9 numbers/) });
    expect(checkTouchstone('amp.s2p', S1P, ['1', '2'])).toMatchObject({ ok: false, error: expect.stringMatching(/first data line has 3 numbers/) });
    expect(checkTouchstone('sw.s3p', S3P + '6 0 0\n', ['1', '2', '3'])).toMatchObject({ ok: false });
    expect(checkTouchstone('x.s2p', '# GHz Y DB R 50\n4 0 0 0 0 0 0 0 0\n', ['1', '2'])).toMatchObject({ ok: false, error: expect.stringMatching(/Only S-parameter/) });
    expect(checkTouchstone('x.s2p', '! only comments\n', ['1', '2'])).toMatchObject({ ok: false, error: expect.stringMatching(/No data/) });
    expect(checkTouchstone('x.snp', S2P, ['1', '2'])).toMatchObject({ ok: false, error: expect.stringMatching(/rename/) });
  });
  it('allows a wrapped 2-port data line', () => {
    expect(checkTouchstone('w.s2p', '# MHz S DB R 50\n1000 -20 0 -3 10\n -40 0 -25 0\n', ['1', '2'])).toMatchObject({ ok: true, points: 1 });
  });
  it('formats frequency ranges', () => {
    expect(formatFreqRange(4e9, 8e9)).toBe('4 GHz–8 GHz');
    expect(formatFreqRange(250e3, 1.2e9)).toBe('250 kHz–1.2 GHz');
    expect(formatFreqRange(5e9, 5e9)).toBe('5 GHz');
  });
});

describe('setTouchstone', () => {
  const base: Setup = {
    schema: 'cryoschem/setup@1', id: 's', name: 's', stages: [], lines: [], connections: [], cables: [],
    files: { 'parts/p1/old.s2p': 'old', 'measured/a/m.s2p': 'm' },
    parts: [{ id: 'p1', type: 'attenuator', model: 'Fake', touchstone: 'parts/p1/old.s2p' }],
    components: [
      { id: 'a', type: 'attenuator', part: 'p1', stage: '4K', position: { x: 0, y: 0 }, measured: { file: 'measured/a/m.s2p', temperature: '4 K' } },
      { id: 'b', type: 'attenuator', stage: '4K', position: { x: 0, y: 0 } },
    ],
  };
  it('sets a part\'s vendor data and drops the replaced file', () => {
    const k = touchstoneKey({ kind: 'part', id: 'p1' }, 'new.s2p');
    expect(k).toBe('parts/p1/new.s2p');
    const s = setTouchstone(base, { kind: 'part', id: 'p1' }, k, S2P);
    expect(s.parts[0].touchstone).toBe(k);
    expect(s.files[k]).toBe(S2P);
    expect(s.files['parts/p1/old.s2p']).toBeUndefined();
    expect(currentTouchstone(s, { kind: 'part', id: 'p1' })).toBe(k);
  });
  it('sets a unit\'s measurement, keeping its temperature, and keeps files still used elsewhere', () => {
    const shared = { ...base, components: [...base.components, { ...base.components[1], id: 'c', measured: { file: 'measured/a/m.s2p' } }] };
    const k = touchstoneKey({ kind: 'unit', id: 'a' }, 'n.s2p');
    const s = setTouchstone(shared, { kind: 'unit', id: 'a' }, k, S2P);
    expect(s.components[0].measured).toEqual({ file: 'measured/a/n.s2p', temperature: '4 K' });
    expect(s.files['measured/a/m.s2p']).toBe('m'); // still used by c
    const s2 = setTouchstone(base, { kind: 'unit', id: 'b' }, 'measured/b/x.s1p', S1P);
    expect(s2.components[1].measured).toEqual({ file: 'measured/b/x.s1p' });
  });
  it('is a no-op for a missing target', () => {
    expect(setTouchstone(base, { kind: 'unit', id: 'zz' }, 'k', 'x')).toBe(base);
    expect(setTouchstone(base, { kind: 'part', id: 'zz' }, 'k', 'x')).toBe(base);
  });
  it('checks against the port mapping of the simulation for real types', () => {
    const bt = { ...base.components[1], id: 'bt', type: 'biastee' };
    const s = { ...base, components: [...base.components, bt] };
    expect(checkTouchstoneFor('a.s2p', S2P, base.components[1], s)).toEqual({ ok: true, nPorts: 2, points: 3, fMinHz: 4e9, fMaxHz: 8e9 });
    const r = checkTouchstoneFor('bt.s2p', S2P, bt, s);
    expect(r.ok && r.mismatch).toMatch(/1 → rf, 2 → rfdc\. RF ports without data \(dc\)/);
    const r3 = checkTouchstoneFor('x.s3p', S3P, base.components[1], s);
    expect(r3.ok && r3.mismatch).toMatch(/Data port 3 is ignored/);
  });
  it('lists the RF ports of an element', () => {
    expect(elementRfPorts(base.components[1], base)).toEqual(['1', '2']);
  });
});

describe('Touchstone 2 files', () => {
  // Synthetic 2-port, flat −20 dB, 12_21 order.
  const V2 = ['! synthetic', '[Version] 2.1', '# GHz S DB R 50', '[Number of Ports] 2', '[Two-Port Data Order] 12_21',
    '[Number of Frequencies] 2', '[Network Data]', '4 -30 0 -20 0 -20 0 -30 0', '8 -30 0 -20 0 -20 0 -30 0', '[End]', ''].join('\n');
  it('are recognised by their [Version] line under any name; .ts code is not', () => {
    expect(classifyFile('amp.ts', enc(V2))).toBe('touchstone');
    expect(classifyFile('amp.txt', enc(V2))).toBe('touchstone');
    expect(classifyFile('code.ts', enc('export const x = 1;\n'))).toBe('other');
  });
  it('take the port count from [Number of Ports], not from the name', () => {
    expect(checkTouchstone('amp.ts', V2, ['1', '2'])).toEqual({ ok: true, nPorts: 2, points: 2, fMinHz: 4e9, fMaxHz: 8e9 });
    expect(checkTouchstone('amp.s2p', V2, ['1', '2'])).toMatchObject({ ok: true, nPorts: 2 });
    expect(checkTouchstone('amp.s3p', V2, ['1', '2'])).toMatchObject({ ok: false, error: expect.stringMatching(/\[Number of Ports\] is 2, but the file name says 3 ports/) });
    expect(checkTouchstone('amp.ts', V2.replace('[End]', ''), ['1', '2'])).toMatchObject({ ok: false, error: expect.stringMatching(/^amp\.ts: No \[End\] line/) });
  });
  it('note a reference other than 50 Ω', () => {
    const r = checkTouchstone('amp.ts', V2.replace('[Network Data]', '[Reference] 50 25\n[Network Data]'), ['1', '2']);
    expect(r.ok && r.refNote).toMatch(/50 \/ 25 Ω .* renormalised to 50 Ω/);
    const r75 = checkTouchstone('amp.ts', V2.replace('R 50', 'R 75'), ['1', '2']);
    expect(r75.ok && r75.refNote).toMatch(/75 Ω; the simulation uses the data as if referred to 50 Ω/);
  });
  it('are read by the simulation and pass validateSetup under a .ts key', () => {
    const s: Setup = {
      schema: 'cryoschem/setup@1', id: 's', name: 's', stages: [], lines: [], connections: [], cables: [],
      files: { 'parts/p1/amp.ts': V2 }, parts: [{ id: 'p1', type: 'attenuator', model: 'Fake', touchstone: 'parts/p1/amp.ts' }], components: [],
    };
    const net = loadFile(s, 'parts/p1/amp.ts');
    expect('error' in net ? net.error : net.freqHz).toEqual([4e9, 8e9]);
    expect(validateSetup(s).filter((p) => p.level === 'error')).toEqual([]);
    expect(loadFile({ ...s, files: { 'parts/p1/x.ts': '# GHz S DB\n4 -30 0\n' } }, 'parts/p1/x.ts')).toMatchObject({ error: expect.stringMatching(/Cannot infer port count/) });
  });
});
