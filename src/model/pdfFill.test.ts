import { describe, expect, it } from 'vitest';
import { applyChoices, checkChoices, findProposals, itemsToLines, textAmount, type PdfPage } from './pdfFill';
import { TYPE_BY_ID } from '../library/componentTypes';
import type { ParamDef, Setup } from './types';

// Synthetic text only: obviously fake values, no vendor data.
const page = (text: string, n = 1): PdfPage => ({ page: n, lines: text.split('\n') });
const AMP: ParamDef[] = [
  { key: 'fMinGHz', label: 'Band low', unit: 'GHz', kind: 'number' },
  { key: 'fMaxGHz', label: 'Band high', unit: 'GHz', kind: 'number' },
  { key: 'gainDb', label: 'Gain', unit: 'dB', kind: 'number' },
  { key: 'noiseK', label: 'Noise temperature', unit: 'K', kind: 'number' },
  { key: 'stages', label: 'Stages', kind: 'number' },
];
const ATT: ParamDef[] = [{ key: 'attenuationDb', label: 'Attenuation', unit: 'dB', kind: 'number' }];
const values = (ps: ReturnType<typeof findProposals>, field: string) => ps.filter((p) => p.field === field).map((p) => p.value);

describe('itemsToLines', () => {
  it('groups runs by baseline, orders them left to right and marks wide gaps as columns', () => {
    const lines = itemsToLines([
      { str: 'Gain', x: 10, y: 700, width: 20, height: 10 },
      { str: '40 dB', x: 200, y: 700.5, width: 25, height: 10 },
      { str: 'S/N:', x: 10, y: 720, width: 20, height: 10 },
      { str: 'TEST-0001', x: 32, y: 720, width: 50, height: 10 },
      { str: ' ', x: 90, y: 600, width: 3, height: 10 },
    ]);
    expect(lines).toEqual(['S/N: TEST-0001', 'Gain   40 dB']);
  });
});

describe('findProposals: identity', () => {
  it('reads labelled serial numbers in common spellings', () => {
    for (const t of ['S/N: TEST-0001', 'Serial No. TEST-0001', 'Serial number: TEST-0001', 'SN: TEST-0001', 'Serial #TEST-0001']) {
      expect(values(findProposals([page(t)], []), 'serial')).toEqual(['TEST-0001']);
    }
  });
  it('takes the value from the next line when the label stands alone', () => {
    const ps = findProposals([page('Serial Number\nFAKE-42\nGain 40 dB')], []);
    expect(values(ps, 'serial')).toEqual(['FAKE-42']);
    expect(ps[0].snippet).toContain('FAKE-42');
  });
  it('ignores serial-like labels without a value containing a digit, and S/N ratios', () => {
    const ps = findProposals([page('The serial number is printed on the label.\nS/N ratio: 20 dB\nS/N 20 dB\nsnap: 123')], []);
    expect(values(ps, 'serial')).toEqual([]);
  });
  it('reads model / part number and manufacturer only when clearly labelled', () => {
    const ps = findProposals([page('Manufacturer: Example Corp\nModel: XAMP-0000   Serial No.: TEST-0001\nThe part number is on the box.')], []);
    expect(values(ps, 'model')).toEqual(['XAMP-0000']);
    expect(values(ps, 'manufacturer')).toEqual(['Example Corp']);
    expect(values(ps, 'serial')).toEqual(['TEST-0001']);
    expect(values(findProposals([page('P/N: FAKE-PN-1 Rev: A')], []), 'model')).toEqual(['FAKE-PN-1']);
    expect(values(findProposals([page('This model is cooled to 4 K.')], []), 'model')).toEqual([]);
  });
  it('merges repeated values and keeps page numbers and snippets', () => {
    const ps = findProposals([page('S/N: TEST-0001', 1), page('header\nS/N: TEST-0001', 2), page('S/N: TEST-0002', 3)], [], 'report.pdf');
    expect(ps.map((p) => [p.value, p.page, p.alsoAt])).toEqual([['TEST-0001', 1, 1], ['TEST-0002', 3, undefined]]);
    expect(ps[0]).toMatchObject({ file: 'report.pdf', snippet: 'S/N: TEST-0001' });
  });
});

describe('findProposals: parameters', () => {
  it('reads labelled numbers with units of the parameter kind, with qualifiers as notes', () => {
    const ps = findProposals([page('Gain (typ.): 40 dB\nNoise temperature   2.1 K\nStages: 3')], AMP);
    expect(values(ps, 'param:gainDb')).toEqual([40]);
    expect(ps.find((p) => p.field === 'param:gainDb')?.note).toBe('typical');
    expect(values(ps, 'param:noiseK')).toEqual([2.1]);
    expect(values(ps, 'param:stages')).toEqual([]); // unitless counts are configuration, not read
  });
  it('converts units and reads the band from a labelled range', () => {
    const ps = findProposals([page('Frequency range: 4000 - 8000 MHz\nNoise temperature: 800 mK')], AMP);
    expect(values(ps, 'param:fMinGHz')).toEqual([4]);
    expect(values(ps, 'param:fMaxGHz')).toEqual([8]);
    expect(ps.find((p) => p.field === 'param:fMinGHz')?.note).toContain('converted from 4000–8000 MHz');
    expect(values(ps, 'param:noiseK')).toEqual([0.8]);
    expect(values(findProposals([page('Bandwidth: 4 GHz to 8 GHz')], AMP), 'param:fMaxGHz')).toEqual([8]);
  });
  it('takes the unit from brackets after the label and a value after a colon', () => {
    const ps = findProposals([page('Gain [dB]   38.5\nNoise temperature at 6 GHz: 2 K')], AMP);
    expect(values(ps, 'param:gainDb')).toEqual([38.5]);
    expect(values(ps, 'param:noiseK')).toEqual([2]);
  });
  it('does not propose ambiguous or different quantities', () => {
    const ps = findProposals([page([
      'Gain flatness: ±1 dB', 'Gain 38-42 dB', 'Gain (dB): 38 - 42', 'Reverse gain: -30 dB', 'Gain compression P1dB: -100 dBm',
      'Gain 40', 'Noise temperature 4 GHz', 'Frequency: 6 GHz',
    ].join('\n'))], AMP);
    expect(ps).toEqual([]);
  });
  it('drops the sign of an attenuation and says so', () => {
    const ps = findProposals([page('Attenuation: −20 dB')], ATT);
    expect(ps[0]).toMatchObject({ value: 20, note: 'sign dropped (stored as a positive number)' });
  });
  it('uses the label of a parameter without built-in synonyms', () => {
    const ps = findProposals([page('Compliance: 500 mV')], [{ key: 'complianceV', label: 'Compliance', unit: 'V', kind: 'number' }]);
    expect(ps[0]).toMatchObject({ field: 'param:complianceV', value: 0.5 });
  });
  it('finds nothing in a text without labels, and counts no text for a scanned page', () => {
    expect(findProposals([page('Lorem ipsum dolor sit amet 42.')], AMP)).toEqual([]);
    expect(textAmount([{ page: 1, lines: [] }, page('  ')])).toBe(0);
  });
  it('works with the parameters of the built-in HEMT type', () => {
    const ps = findProposals([page('Gain: 40 dB\nNoise temperature: 2 K')], TYPE_BY_ID.hemt.params);
    expect(values(ps, 'param:gainDb')).toEqual([40]);
    expect(values(ps, 'param:noiseK')).toEqual([2]);
  });
});

describe('applyChoices', () => {
  const base: Setup = {
    schema: 'cryoschem/setup@1', id: 's', name: 's', stages: [], lines: [], connections: [], cables: [], files: {},
    parts: [{ id: 'p1', type: 'attenuator', model: 'Fake 20 dB' }],
    components: [
      { id: 'a', type: 'attenuator', part: 'p1', stage: '4K', position: { x: 0, y: 0 } },
      { id: 'b', type: 'attenuator', stage: '4K', position: { x: 0, y: 0 }, params: { attenuationDb: 10 } },
    ],
  };
  it('sets the serial on the unit and parameters on the part or the unit', () => {
    const s1 = applyChoices(base, 'a', [{ field: 'serial', value: 'TEST-0001' }, { field: 'param:attenuationDb', value: 20 }], 'part', 'new');
    expect(s1.components[0]).toMatchObject({ serial: 'TEST-0001' });
    expect(s1.components[0].params).toBeUndefined();
    expect(s1.parts[0].params).toEqual({ attenuationDb: 20 });
    const s2 = applyChoices(base, 'a', [{ field: 'param:attenuationDb', value: '19.5' }], 'unit', 'new');
    expect(s2.components[0].params).toEqual({ attenuationDb: 19.5 });
    expect(s2.parts[0].params).toBeUndefined();
  });
  it('creates a part from a chosen model when the element has none', () => {
    const s = applyChoices(base, 'b', [{ field: 'model', value: 'FAKE-1' }, { field: 'manufacturer', value: 'Example Corp' }], 'unit', 'att-new');
    expect(s.parts.find((p) => p.id === 'att-new')).toEqual({ id: 'att-new', type: 'attenuator', model: 'FAKE-1', manufacturer: 'Example Corp' });
    expect(s.components[1]).toMatchObject({ part: 'att-new', params: { attenuationDb: 10 } });
  });
  it('updates the existing part and leaves other elements alone', () => {
    const s = applyChoices(base, 'a', [{ field: 'manufacturer', value: 'Example Corp' }], 'part', 'x');
    expect(s.parts).toEqual([{ id: 'p1', type: 'attenuator', model: 'Fake 20 dB', manufacturer: 'Example Corp' }]);
    expect(s.components[1]).toBe(base.components[1]);
  });
  it('checks choices before applying', () => {
    expect(checkChoices(base, 'a', [{ field: 'param:attenuationDb', value: 'abc' }])).toHaveLength(1);
    expect(checkChoices(base, 'b', [{ field: 'manufacturer', value: 'Example Corp' }])[0]).toMatch(/tick a model/);
    expect(checkChoices(base, 'a', [{ field: 'serial', value: 'X1' }, { field: 'serial', value: 'X2' }])[0]).toMatch(/one value/);
    expect(checkChoices(base, 'zz', [])).toHaveLength(1);
    expect(checkChoices(base, 'a', [{ field: 'serial', value: 'TEST-0001' }])).toEqual([]);
  });
  it('returns the same setup for nothing to apply', () => {
    expect(applyChoices(base, 'a', [], 'part', 'x')).toBe(base);
    expect(applyChoices(base, 'missing', [{ field: 'serial', value: 'X1' }], 'part', 'x')).toBe(base);
  });
});
