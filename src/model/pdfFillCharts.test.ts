import { describe, expect, it } from 'vitest';
import { TYPE_BY_ID } from '../library/componentTypes';
import { ampNoise, photonsFromK } from '../sim/noise';
import { noiseAt, parseNoiseData } from '../sim/noiseData';
import { parseTouchstone } from '../sim/touchstone';
import type { Chart, ChartAxis, ChartSeries } from './pdfCharts';
import { applyChoices, checkChoices, findProposals, type PdfPage, type Proposal } from './pdfFill';
import type { Setup } from './types';
import { validateSetup } from './validate';

// Synthetic charts and names only (fake vendor "Example Microwave", fake models and serials).
const axis = (title: string, unit: string, side: ChartAxis['side'] = 'left'): ChartAxis => ({ title, unit, side, a: 1, b: 0, min: 0, max: 1 });
const X = axis('Frequency [GHz]', 'GHz', 'bottom');
const freqs = [3, 4, 5, 6, 7, 8, 9];
const series = (name: string, ax: ChartAxis, f: (x: number) => number, tempK?: number): ChartSeries =>
  ({ name, color: '#000000', axis: ax, points: freqs.map((x) => [x, f(x)]), dropped: 0, clipped: 0, ...(tempK !== undefined ? { tempK } : {}) });
const chart = (s: ChartSeries[], extra: Partial<Chart> = {}): Chart => ({ page: 2, x: X, series: s, approximate: false, ...extra });
const page = (lines: string[], charts: Chart[] = [], n = 1): PdfPage => ({ page: n, lines, charts });
const get = (ps: Proposal[], field: string) => ps.filter((p) => p.field === field);

const baseSetup = (type: string, extra: Partial<Setup['components'][number]> = {}): Setup => ({
  id: 's', name: 's', stages: [{ id: 'st', name: 'RT', height: 100 }], parts: [], cables: [], files: {}, lines: [], connections: [],
  components: [{ id: 'u1', type, stage: 'st', position: { x: 0, y: 0 }, ...extra }],
} as unknown as Setup);

describe('title lines (unlabelled)', () => {
  const hemt = TYPE_BY_ID.hemt.params ?? [];
  const lines = ['XYZ-AMP4_8 s/n 12AB', '4-8 GHz Cryogenic Low Noise Amplifier', 'Example Microwave • www.examplemicrowave.com • sales@examplemicrowave.com'];
  it('reads model, serial, manufacturer and band, and says they were not labelled', () => {
    const ps = findProposals([page(lines)], hemt);
    expect(get(ps, 'serial').map((p) => p.value)).toEqual(['12AB']);
    expect(get(ps, 'model').map((p) => p.value)).toEqual(['XYZ-AMP4_8']);
    expect(get(ps, 'manufacturer').map((p) => p.value)).toEqual(['Example Microwave']);
    expect(get(ps, 'param:fMinGHz').map((p) => p.value)).toEqual([4]);
    expect(get(ps, 'param:fMaxGHz').map((p) => p.value)).toEqual([8]);
    for (const f of ['model', 'manufacturer', 'param:fMinGHz']) expect(get(ps, f)[0].note).toMatch(/not labelled/);
  });
  it('takes a model from a table row that names the element type', () => {
    const ps = findProposals([page(['Version   Model number', 'Isolator   XYZ-ISO1', 'Circulator   XYZ-CIRC1'])], TYPE_BY_ID.circulator.params ?? [], undefined, { typeName: TYPE_BY_ID.circulator.name });
    expect(get(ps, 'model').map((p) => p.value)).toEqual(['XYZ-CIRC1']);
  });
  it('reads a table value after a frequency condition, as a positive loss', () => {
    const ps = findProposals([page(['Insertion loss   4-8 GHz   0.2   dB', 'Port match   4-8 GHz   -21   dB'])], TYPE_BY_ID.isolator.params ?? []);
    expect(get(ps, 'param:insertionLossDb')[0]).toMatchObject({ value: 0.2 });
    expect(get(ps, 'param:insertionLossDb')[0].note).toMatch(/condition: 4-8 GHz/);
    expect(get(ps, 'param:returnLossDb')[0]).toMatchObject({ value: 21 });
  });
});

describe('curves with a vertical step', () => {
  it('merges vertices at one frequency, so files have strictly increasing frequencies', () => {
    const step = (ax: ChartAxis, ys: [number, number][]): ChartSeries => ({ name: ax.title, color: '#000000', axis: ax, points: ys, dropped: 0, clipped: 0 });
    const xs: [number, number][] = [[4, 1], [4.5, 1.2], [5, 1.4], [5, 1.6], [5.5, 1.8], [6, 2], [6.5, 2.2], [7, 2.4], [8, 2.6]];
    const c = chart([step(axis('Gain [dB]', 'dB'), xs.map(([x, y]) => [x, 30 + y])), step(axis('Noise [K]', 'K', 'right'), xs)], { tempK: 4 });
    const ps = findProposals([page(['XYZ-AMP s/n 12AB']), page([], [c], 2)], TYPE_BY_ID.hemt.params ?? [], 'r.pdf', { typeId: 'hemt', rfPorts: 2 });
    const nd = get(ps, 'noiseData')[0];
    expect(parseNoiseData(nd.data!).fGHz).toEqual([4, 4.5, 5, 5.5, 6, 6.5, 7, 8]);
    expect(nd.points!.find(([x]) => x === 5)![1]).toBeCloseTo(1.5, 9);
    expect(parseTouchstone(get(ps, 'touchstone')[0].data!, 2).freqHz).toHaveLength(8);
  });
});

describe('amplifier charts', () => {
  const hemt = TYPE_BY_ID.hemt.params ?? [];
  const gainAx = axis('Gain [dB]', 'dB'), noiseAx = axis('Noise [Kelvin]', 'K', 'right');
  const cold = chart([series('Gain [dB]', gainAx, (f) => 30 + f), series('Noise [K]', noiseAx, (f) => f / 2)], { tempK: 4, context: 'Measured data, Tamb=4 K', page: 3 });
  const warm = chart([series('Gain [dB]', gainAx, () => 35), series('Noise [K]', noiseAx, () => 50)], { tempK: 300 });
  const pages = [page(['XYZ-AMP s/n 12AB', '4-8 GHz Amplifier']), { ...page([], [warm], 2) }, { ...page([], [cold], 3) }];
  const ps = findProposals(pages, hemt, 'report.pdf', { typeId: 'hemt', rfPorts: 2 });

  it('proposes |S21| and noise data per temperature, coldest first, for the unit of a test report', () => {
    const ts = get(ps, 'touchstone');
    expect(ts.map((p) => p.value)).toEqual(['report_4K_gain.s2p', 'report_300K_gain.s2p']);
    expect(ts[0]).toMatchObject({ target: 'unit', temperature: '4 K', page: 3 });
    const net = parseTouchstone(ts[0].data!, 2);
    expect(net.freqHz.map((f) => f / 1e9)).toEqual(freqs);
    const mag = (m: { re: number; im: number }) => Math.hypot(m.re, m.im);
    expect(20 * Math.log10(mag(net.s[2][1][0]))).toBeCloseTo(35, 4); // S21 at 5 GHz
    expect(mag(net.s[2][0][0])).toBe(0);
    expect(ts[0].data).toMatch(/Only \|S21\|/);
    const nd = get(ps, 'noiseData');
    expect(nd[0]).toMatchObject({ value: 'report_4K_noise.txt', target: 'unit' });
    expect(parseNoiseData(nd[0].data!).TK).toEqual(freqs.map((f) => f / 2));
  });
  it('proposes medians over the band read from the title', () => {
    expect(get(ps, 'param:gainDb')[0]).toMatchObject({ value: 36 }); // 30 + f over 4…8 GHz
    expect(get(ps, 'param:gainDb')[0].note).toMatch(/median of the gain curve at 4 K over 4–8 GHz/);
    expect(get(ps, 'param:noiseK')[0]).toMatchObject({ value: 3 });
  });
  it('gives no S-parameters to an element that is not a 2-port', () => {
    expect(get(findProposals(pages, hemt, 'r.pdf', { rfPorts: 3 }), 'touchstone')).toEqual([]);
  });
});

describe('passive charts', () => {
  const circ = TYPE_BY_ID.circulator.params ?? [];
  const isoAx = axis('Isolation, Port match [dB]', 'dB'), s21Ax = axis('S21 [dB]', 'dB', 'right');
  const comp = chart([
    series('S21 [dB] @3K', s21Ax, () => -0.2, 3), series('Isolation [dB] @3K', isoAx, () => 20, 3), series('Port match [dB] @3K', isoAx, () => -25, 3),
    series('S21 [dB] @77K', s21Ax, () => -0.3, 77),
  ], { title: 'Comparison', context: 'Measured typical data' });
  const many = chart(['01', '02'].map((sn) => series(`S21 [dB] 77-${sn}`, s21Ax, () => -0.1)), { tempK: 3, title: 'S21 of 2 units' });

  it('builds a 3-port file for the part from typical curves, ports assumed alike', () => {
    const ps = findProposals([page([], [comp, many])], circ, 'sheet.pdf', { typeId: 'circulator', rfPorts: 3 });
    const ts = get(ps, 'touchstone');
    expect(ts.map((p) => p.value)).toEqual(['sheet_3K_sparams.s3p', 'sheet_77K_sparams.s3p']);
    expect(ts[0].target).toBe('part');
    const net = parseTouchstone(ts[0].data!, 3);
    const db = (i: number, j: number) => 20 * Math.log10(Math.hypot(net.s[0][i][j].re, net.s[0][i][j].im));
    expect(db(1, 0)).toBeCloseTo(-0.2, 4); // S21
    expect(db(2, 1)).toBeCloseTo(-0.2, 4); // S32
    expect(db(0, 2)).toBeCloseTo(-0.2, 4); // S13
    expect(db(0, 1)).toBeCloseTo(-20, 4); // S12 = −isolation
    expect(db(2, 2)).toBeCloseTo(-25, 4);
    expect(ts[0].data).toMatch(/assumed alike/);
    // The 77 K group has no isolation or match: written as 0 and said so.
    expect(ts[1].note).toMatch(/Not in the source, written as 0: isolation \(S12\), port match \(S11\)/);
    expect(get(ps, 'param:insertionLossDb')[0]).toMatchObject({ value: 0.2 });
    expect(get(ps, 'param:isolationDb')[0]).toMatchObject({ value: 20 });
    expect(get(ps, 'param:returnLossDb')[0]).toMatchObject({ value: 25 });
  });
  it('takes the curves labelled with this unit’s serial number as its own measurement', () => {
    const ps = findProposals([page([], [comp, many])], circ, 'sheet.pdf', { typeId: 'circulator', rfPorts: 3, serial: '77-02' });
    expect(get(ps, 'touchstone')[0]).toMatchObject({ value: 'sheet_77-02_3K_sparams.s3p', target: 'unit' });
  });
  it('makes a reciprocal 2-port from a transmission curve: S12 = S21', () => {
    const att = chart([series('S21 [dB]', axis('S21 [dB]', 'dB'), () => -20)], { tempK: 4 });
    const ps = findProposals([page([], [att])], TYPE_BY_ID.attenuator.params ?? [], 'att.pdf', { typeId: 'attenuator', rfPorts: 2 });
    const net = parseTouchstone(get(ps, 'touchstone')[0].data!, 2);
    expect(Math.hypot(net.s[0][0][1].re, net.s[0][0][1].im)).toBeCloseTo(0.1, 6);
    expect(get(ps, 'param:attenuationDb')[0]).toMatchObject({ value: 20 });
  });
});

describe('applying curves', () => {
  const nd = { field: 'noiseData' as const, value: 'n.txt', data: '1 2\n2 3\n', temperature: '4 K' };
  const ts = { field: 'touchstone' as const, value: 'g.s2p', data: '# GHz S MA R 50\n1 0 0 10 0 0 0 0 0\n2 0 0 10 0 0 0 0 0\n', temperature: '4 K' };

  it('stores a unit measurement and its noise data, and drops the files they replace', () => {
    let s = applyChoices(baseSetup('hemt'), 'u1', [ts, nd], 'unit', 'p1');
    expect(s.components[0].measured).toEqual({ file: 'measured/u1/g.s2p', noiseFile: 'measured/u1/n.txt', temperature: '4 K' });
    expect(Object.keys(s.files).sort()).toEqual(['measured/u1/g.s2p', 'measured/u1/n.txt']);
    expect(validateSetup(s).filter((p) => p.level === 'error')).toEqual([]);
    s = applyChoices(s, 'u1', [{ ...nd, value: 'n2.txt' }], 'unit', 'p1');
    expect(Object.keys(s.files).sort()).toEqual(['measured/u1/g.s2p', 'measured/u1/n2.txt']);
  });
  it('puts datasheet S-parameters on the part, which a model creates', () => {
    const c = { ...ts, target: 'part' as const };
    expect(checkChoices(baseSetup('isolator'), 'u1', [c])[0]).toMatch(/tick a model/);
    const s = applyChoices(baseSetup('isolator'), 'u1', [c, { field: 'model', value: 'XYZ-ISO1' }], 'unit', 'p1');
    expect(s.parts[0]).toMatchObject({ id: 'p1', model: 'XYZ-ISO1', touchstone: 'parts/p1/g.s2p' });
    expect(s.components[0].measured).toBeUndefined();
  });
  it('checks the file name against the number of ports', () => {
    expect(checkChoices(baseSetup('hemt'), 'u1', [{ ...ts, value: 'g.s3p' }])[0]).toMatch(/must end in \.s2p/);
    expect(checkChoices(baseSetup('hemt'), 'u1', [{ ...ts, value: 'a/b.s2p' }])[0]).toMatch(/cannot contain/);
  });
});

describe('noise data', () => {
  it('parses, interpolates and rejects bad files', () => {
    const d = parseNoiseData('# comment\n4, 2\n6; 4\n8 3 ! note\n');
    expect(noiseAt(d, 5)).toBeCloseTo(3);
    expect(noiseAt(d, 9)).toBeUndefined();
    expect(() => parseNoiseData('4 2\n4 3\n')).toThrow(/increase/);
    expect(() => parseNoiseData('4 2\n')).toThrow(/two points/);
    expect(() => parseNoiseData('4 -1\n5 2\n')).toThrow(/negative/);
  });
  it('is used by the noise simulation inside its range, the parameters outside', () => {
    const s = baseSetup('hemt', { params: { noiseK: 10 }, measured: { noiseFile: 'n' } });
    s.files = { n: '4 2\n8 4\n' };
    const a = ampNoise(s, 'u1')!;
    expect(a.n(6e9)).toBeCloseTo(photonsFromK(3, 6e9), 9);
    expect(a.n(10e9)).toBeCloseTo(photonsFromK(10, 10e9), 9);
    expect(a.how).toMatch(/measured noise data/);
    s.files = { n: 'broken' };
    expect(ampNoise(s, 'u1')!.n(6e9)).toBeCloseTo(photonsFromK(10, 6e9), 9);
    expect(validateSetup(s).some((p) => p.level === 'error' && /noiseFile/.test(p.message))).toBe(true);
  });
});
