import { describe, expect, it } from 'vitest';
import { TYPE_BY_ID } from '../library/componentTypes';
import { abs, cplx } from '../sim/complex';
import { elementModel } from '../sim/generic';
import { parseTouchstone } from '../sim/touchstone';
import { diffSetups } from './diff';
import type { Chart, ChartAxis, ChartSeries } from './pdfCharts';
import { applyChoices, COUPLER_PASSIVITY_DB, findProposals, maxSingular, notesWithTemperatures, type PdfPage, type Proposal } from './pdfFill';
import type { Setup } from './types';
import { validateSetup } from './validate';

// Synthetic text lines and chart series only (fake models "XYZ-…", fake serials).
const page = (lines: string[], charts: Chart[] = [], n = 1): PdfPage => ({ page: n, lines, charts });
const get = (ps: Proposal[], field: string) => ps.filter((p) => p.field === field);
const vt = (ps: Proposal[], field: string) => get(ps, field).map((p) => [p.value, p.temperature]);
const hemt = TYPE_BY_ID.hemt.params;

const baseSetup = (type: string, extra: Partial<Setup['components'][number]> = {}): Setup => ({
  id: 's', name: 's', stages: [{ id: 'st', name: 'RT', height: 100 }], parts: [], cables: [], files: {}, lines: [], connections: [],
  components: [{ id: 'u1', type, stage: 'st', position: { x: 0, y: 0 }, ...extra }],
} as unknown as Setup);

describe('HEMT bias parameters', () => {
  it('are optional numbers without defaults, documentation only', () => {
    const keys = hemt.filter((p) => ['drainVoltageV', 'drainCurrentMA', 'gateVoltageV'].includes(p.key));
    expect(keys.map((p) => [p.key, p.unit, p.kind, p.default])).toEqual([
      ['drainVoltageV', 'V', 'number', undefined], ['drainCurrentMA', 'mA', 'number', undefined], ['gateVoltageV', 'V', 'number', undefined],
    ]);
  });
  it('count as a hardware change in the diff', () => {
    const a = baseSetup('hemt', { params: { drainVoltageV: 0.8 } });
    const b = baseSetup('hemt', { params: { drainVoltageV: 1.0 } });
    expect(diffSetups(a, b).components.u1.fields?.map((f) => f.field)).toEqual(['params']);
    expect(validateSetup(b).filter((p) => p.level === 'error')).toEqual([]);
  });

  const report = [
    'XYZ-AMP4_8 s/n 12AB',
    'Absolute maximum ratings',
    'Parameter   Min   Max',
    'Vds   -0.5 V   2 V',
    'Ids   80 mA',
    'Nominal bias @ 300 K',
    'Parameter   Value',
    'Vds   1.2 V',
    'Ids   30 mA',
    'Vgs   -1.1 V',
    'Nominal bias @ 4 K',
    'Parameter   Value',
    'Vds   0.8 V',
    'Ids   12 mA',
    'Vgs   -0.9 V',
  ];
  it('reads bias tables per temperature heading and skips maximum ratings', () => {
    const ps = findProposals([page(report)], hemt, 'report.pdf');
    expect(vt(ps, 'param:drainVoltageV')).toEqual([[1.2, '300 K'], [0.8, '4 K']]);
    expect(vt(ps, 'param:drainCurrentMA')).toEqual([[30, '300 K'], [12, '4 K']]);
    expect(vt(ps, 'param:gateVoltageV')).toEqual([[-1.1, '300 K'], [-0.9, '4 K']]);
    expect(get(ps, 'param:drainVoltageV')[0]).toMatchObject({ temperatureFrom: 'heading "Nominal bias @ 300 K"', snippet: 'Vds · 1.2 V', page: 1 });
  });
  it('reads labelled bias values on one line, in mA from A, and not limits', () => {
    const ps = findProposals([page(['Bias: Vd = 1.0 V, Id = 0.01 A, Vg = -0.5 V', 'Drain current max: 50 mA', 'Parameter   Min   Max', 'Vd   0.5 V   2 V'])], hemt);
    expect(vt(ps, 'param:drainVoltageV')).toEqual([[1, undefined]]);
    expect(get(ps, 'param:drainCurrentMA').map((p) => [p.value, p.note])).toEqual([[10, 'converted from 0.01 A']]);
    expect(vt(ps, 'param:gateVoltageV')).toEqual([[-0.5, undefined]]);
  });
  it('end a ratings section at the next heading', () => {
    const ps = findProposals([page(['Maximum ratings', 'Drain voltage: 2 V', 'Operating conditions', 'Drain voltage: 1 V'])], hemt);
    expect(vt(ps, 'param:drainVoltageV')).toEqual([[1, undefined]]);
  });
  it('do not end a ratings section at a prose sentence under the heading', () => {
    const ps = findProposals([page([
      'Nominal bias @ 5 K', 'Vd: 0.65 V',
      'Absolute Maximum Ratings', 'Stresses beyond those listed below may cause permanent damage to the device.',
      'Drain voltage   1.8 V', 'Drain current   25 mA', 'Gate voltage   -1.2 V',
    ])], hemt);
    expect(vt(ps, 'param:drainVoltageV')).toEqual([[0.65, '5 K']]);
    expect(get(ps, 'param:drainCurrentMA')).toEqual([]);
    expect(get(ps, 'param:gateVoltageV')).toEqual([]);
    // A real heading still ends it.
    const end = findProposals([page(['Absolute Maximum Ratings', 'Drain voltage   1.8 V', 'Electrical Specifications', 'Drain voltage   0.7 V'])], hemt);
    expect(vt(end, 'param:drainVoltageV')).toEqual([[0.7, undefined]]);
  });
});

describe('temperature of text values', () => {
  it('reads it from the same line, not from the value itself', () => {
    const ps = findProposals([page(['Gain at 4 K: 40 dB', 'Noise temperature: 5 K'])], hemt);
    expect(get(ps, 'param:gainDb')[0]).toMatchObject({ value: 40, temperature: '4 K', temperatureFrom: 'same line' });
    expect(get(ps, 'param:noiseK')[0]).toMatchObject({ value: 5 });
    expect(get(ps, 'param:noiseK')[0].temperature).toBeUndefined();
  });
  it('proposes one value per temperature column, each labelled', () => {
    const ps = findProposals([page(['Parameter   300 K   4 K', 'Gain (dB)   35   40', 'Noise temperature [K]   50   4', 'Gain   dB   34   39'])], hemt);
    expect(vt(ps, 'param:gainDb')).toEqual([[35, '300 K'], [40, '4 K'], [34, '300 K'], [39, '4 K']]);
    expect(vt(ps, 'param:noiseK')).toEqual([[50, '300 K'], [4, '4 K']]);
    expect(get(ps, 'param:gainDb')[1]).toMatchObject({ temperatureFrom: 'column "4 K"', snippet: 'Parameter · 300 K · 4 K ⏎ Gain (dB) · 35 · 40' });
  });
  it('takes a single value under a temperature column header', () => {
    const ps = findProposals([page(['Parameter   Condition   Value @ 4 K', 'Gain   4-8 GHz   38 dB'])], hemt);
    expect(get(ps, 'param:gainDb')[0]).toMatchObject({ value: 38, temperature: '4 K', temperatureFrom: 'column "Value @ 4 K"' });
  });
  it('keeps a heading temperature until the next temperature heading; two temperatures end it', () => {
    const ps = findProposals([page([
      'Gain: 30 dB',
      'Cryogenic performance (4 K)', 'Gain: 40 dB', 'Specifications', 'Noise temperature: 3 K',
      'Room temperature data', 'Gain: 35 dB',
      '77 K vs 4 K comparison', 'Gain: 41 dB',
    ])], hemt);
    expect(vt(ps, 'param:gainDb')).toEqual([[30, undefined], [40, '4 K'], [35, 'room temperature'], [41, undefined]]);
    expect(vt(ps, 'param:noiseK')).toEqual([[3, '4 K']]);
  });
  it('joins a value without temperature to the same value with one; different temperatures stay apart', () => {
    const ps = findProposals([page(['Gain: 40 dB typical', 'Measured data, Tamb=4 K', 'Gain: 40 dB', 'Room temperature data', 'Gain: 40 dB'])], hemt);
    // Two temperatures: the place without one is not given either of them.
    expect(vt(ps, 'param:gainDb')).toEqual([[40, undefined], [40, '4 K'], [40, 'room temperature']]);
    const one = findProposals([page(['Gain: 40 dB typical', 'Performance at 4 K', 'Gain: 40 dB'])], hemt);
    expect(get(one, 'param:gainDb')).toHaveLength(1);
    expect(get(one, 'param:gainDb')[0]).toMatchObject({ temperature: '4 K', alsoAt: 1 });
  });
  it('notes a Min / Max / Typ column', () => {
    const ps = findProposals([page(['Parameter   Min   Typ   Max', 'Gain   38 dB   40 dB   42 dB'])], hemt);
    expect(get(ps, 'param:gainDb')[0]).toMatchObject({ value: 38, note: 'lower bound (column "Min")' });
  });
  it('does not read a header row of temperature columns as a value row', () => {
    const ps = findProposals([page(['Noise temperature   300 K   4 K', 'Noise temperature (K)   40   2.0'])], hemt);
    expect(vt(ps, 'param:noiseK')).toEqual([[40, '300 K'], [2, '4 K']]);
    const below = findProposals([page(['Parameter   5 K', 'Gain   38 dB', 'Noise temperature   300 K   4 K', 'Noise temperature (K)   40   2.0'])], hemt);
    expect(vt(below, 'param:noiseK')).toEqual([[40, '300 K'], [2, '4 K']]);
    // One temperature after the label is a value, not a header.
    expect(vt(findProposals([page(['Noise temperature   4 K'])], hemt), 'param:noiseK')).toEqual([[4, undefined]]);
  });
  it('reads the temperature from a condition cell after the value', () => {
    const ps = findProposals([page(['Parameter   Value   Condition', 'Gain   40 dB   at 4 K'])], hemt);
    expect(get(ps, 'param:gainDb')[0]).toMatchObject({ value: 40, temperature: '4 K', temperatureFrom: 'same line' });
  });
});

describe('applying values with a temperature', () => {
  const g = (value: number, temperature?: string) => ({ field: 'param:gainDb' as const, value, label: 'Gain', unit: 'dB', file: 'report.pdf', page: 2, ...(temperature ? { temperature } : {}) });
  it('writes one line per parameter into the notes of where the value goes, replacing an earlier one', () => {
    let s = applyChoices(baseSetup('hemt', { notes: 'mounted on the 4 K plate' }), 'u1', [g(40, '4 K')], 'unit', 'p1');
    expect(s.components[0].params).toEqual({ gainDb: 40 });
    expect(s.components[0].notes).toBe('mounted on the 4 K plate\nGain 40 dB at 4 K (Fill from PDF: report.pdf, p. 2)');
    s = applyChoices(s, 'u1', [g(35, 'room temperature')], 'unit', 'p1');
    expect(s.components[0].notes).toBe('mounted on the 4 K plate\nGain 35 dB at room temperature (Fill from PDF: report.pdf, p. 2)');
    s = applyChoices(s, 'u1', [g(41)], 'unit', 'p1');
    expect(s.components[0].notes).toBe('mounted on the 4 K plate');
  });
  it('writes into the part notes when the values go to the part', () => {
    const s0 = { ...baseSetup('hemt', { part: 'p1' }), parts: [{ id: 'p1', type: 'hemt', model: 'XYZ-AMP' }] } as Setup;
    const s = applyChoices(s0, 'u1', [g(40, '4 K')], 'part', 'p2');
    expect(s.parts[0]).toMatchObject({ params: { gainDb: 40 }, notes: 'Gain 40 dB at 4 K (Fill from PDF: report.pdf, p. 2)' });
    expect(s.components[0].notes).toBeUndefined();
  });
  it('leaves notes alone without labelled parameter choices', () => {
    expect(notesWithTemperatures('a\n\nb\n', [{ field: 'serial', value: 'x' }])).toBe('a\n\nb\n');
    expect(notesWithTemperatures(undefined, [g(1)])).toBeUndefined();
  });
});

// ───────────────────────── coupler curves ─────────────────────────

const axis = (title: string, unit: string, side: ChartAxis['side'] = 'left'): ChartAxis => ({ title, unit, side, a: 1, b: 0, min: 0, max: 1 });
const X = axis('Frequency [GHz]', 'GHz', 'bottom');
const freqs = [2, 3, 4, 5, 6, 7, 8];
const curve = (name: string, f: (x: number) => number): ChartSeries => ({ name, color: '#000000', axis: axis(name, 'dB'), points: freqs.map((x) => [x, f(x)]), dropped: 0, clipped: 0 });
const chartOf = (s: ChartSeries[], extra: Partial<Chart> = {}): Chart => ({ page: 2, x: X, series: s, approximate: false, tempK: 4, ...extra });
const cplParams = TYPE_BY_ID.coupler.params;
const PORTS = TYPE_BY_ID.coupler.ports({}).map((p) => p.id); // out, iso, in, cpl
const dbOf = (net: ReturnType<typeof parseTouchstone>, k: number, to: string, from: string) => 20 * Math.log10(abs(net.s[k][PORTS.indexOf(to)][PORTS.indexOf(from)]));

describe('directional coupler from charts', () => {
  const charts = [
    chartOf([curve('Coupling [dB]', (f) => -20 - 0.1 * f)], { title: 'Coupling' }),
    chartOf([curve('Directivity [dB]', () => 25)], { title: 'Directivity', page: 3 }),
    chartOf([curve('Insertion loss [dB]', () => 0.3), curve('Return loss [dB]', () => 26)], { title: 'Loss', page: 3 }),
  ];
  const ps = findProposals([page([], charts.slice(0, 1), 2), page([], charts.slice(1), 3)], cplParams, 'cpl.pdf', { typeId: 'coupler', rfPorts: 4 });
  const ts = get(ps, 'touchstone');

  it('combines curves of several charts at one temperature into a 4-port file in the type port order', () => {
    expect(ts.map((p) => [p.value, p.target, p.temperature])).toEqual([['cpl_4K_sparams.s4p', 'part', '4 K']]);
    const net = parseTouchstone(ts[0].data!, 4);
    expect(net.freqHz.map((f) => f / 1e9)).toEqual(freqs);
    const k = 3; // 5 GHz
    expect(dbOf(net, k, 'cpl', 'in')).toBeCloseTo(-20.5, 3);
    expect(dbOf(net, k, 'iso', 'out')).toBeCloseTo(-20.5, 3);
    expect(dbOf(net, k, 'out', 'in')).toBeCloseTo(-0.3, 3);
    expect(dbOf(net, k, 'iso', 'cpl')).toBeCloseTo(-0.3, 3);
    expect(dbOf(net, k, 'iso', 'in')).toBeCloseTo(-45.5, 3); // coupling − directivity
    expect(dbOf(net, k, 'in', 'in')).toBeCloseTo(-26, 3);
    expect(dbOf(net, k, 'in', 'cpl')).toBeCloseTo(-20.5, 3); // reciprocal
    // Phases: through 0°, coupled 90°.
    const c = net.s[k][PORTS.indexOf('cpl')][PORTS.indexOf('in')], t = net.s[k][PORTS.indexOf('out')][PORTS.indexOf('in')];
    expect(Math.abs(c.re)).toBeLessThan(1e-6);
    expect(c.im).toBeGreaterThan(0);
    expect(Math.abs(t.im)).toBeLessThan(1e-6);
    expect(maxSingular(net.s[k])).toBeLessThanOrEqual(1 + 1e-6);
    expect(ts[0].data).toMatch(/! Port order: 1 = out, 2 = iso, 3 = in, 4 = cpl/);
    expect(ts[0].data).toMatch(/Isolation = coupling − directivity/);
    expect(ts[0].data).toMatch(/Phases are not in the source/);
    expect(ts[0].note).toMatch(/assumed alike/);
    expect(get(ps, 'param:couplingDb')[0]).toMatchObject({ value: 20.5, temperature: '4 K' });
  });

  it('is what the simulation uses for the element, with the ports mapped by the type order', () => {
    const s = { ...baseSetup('coupler', { part: 'p1' }), parts: [{ id: 'p1', type: 'coupler', model: 'XYZ-CPL', touchstone: 'parts/p1/c.s4p' }], files: { 'parts/p1/c.s4p': ts[0].data! } } as Setup;
    const m = elementModel(s.components[0], s)!;
    expect(m.source).toBe('vendor');
    const at = m.at(5e9);
    const i = (id: string) => m.ports.indexOf(id);
    expect(20 * Math.log10(abs(at[i('cpl')][i('in')]))).toBeCloseTo(-20.5, 3);
    expect(20 * Math.log10(abs(at[i('out')][i('in')]))).toBeCloseTo(-0.3, 3);
  });

  it('fills entries without a curve from the generic model and says so', () => {
    const only = findProposals([page([], [chartOf([curve('Coupling [dB]', () => 20)])])], cplParams, 'c.pdf', { typeId: 'coupler', rfPorts: 4 });
    const t = get(only, 'touchstone')[0];
    const net = parseTouchstone(t.data!, 4);
    // As in the generic model, scaled down by ≈ 0.01 dB to stay passive (the leak to iso adds power).
    expect(dbOf(net, 0, 'cpl', 'in')).toBeCloseTo(-20, 1);
    expect(dbOf(net, 0, 'iso', 'in')).toBeCloseTo(-40, 1);
    expect(maxSingular(net.s[0])).toBeLessThanOrEqual(1 + 1e-9);
    expect(t.data).toMatch(/Scaled down by up to 0\.0\d+ dB to keep the matrix passive/);
    expect(abs(net.s[0][0][0])).toBe(0);
    expect(t.data).toMatch(/Through \(insertion loss\) not in the source: generic model/);
    expect(t.data).toMatch(/Isolation not in the source: generic model/);
    expect(t.data).toMatch(/Port match not in the source: generic model, matched/);
  });

  it('gives no file when the curves would make the coupler put out more power than goes in', () => {
    // A 3 dB hybrid whose "insertion loss" leaves out the coupled power: |S21|² + |S31|² ≈ 1.4.
    const bad = findProposals([page([], [chartOf([curve('Coupling [dB]', () => -3.2), curve('Insertion loss [dB]', () => 0.2)])])], cplParams, 'h.pdf', { typeId: 'coupler', rfPorts: 4 });
    expect(get(bad, 'touchstone')).toEqual([]);
    expect(get(bad, 'param:couplingDb')[0].note).toMatch(new RegExp(`No S-parameter file.*more than the ${COUPLER_PASSIVITY_DB} dB`));
  });

  it('does not use S-numbered curves for couplers, nor read switches', () => {
    const sNum = findProposals([page([], [chartOf([curve('S31 [dB]', () => -20), curve('S21 [dB]', () => -0.2)])])], cplParams, 'x.pdf', { typeId: 'coupler', rfPorts: 4 });
    expect(get(sNum, 'touchstone')).toEqual([]);
    const sw = findProposals([page([], [chartOf([curve('Insertion loss [dB]', () => 0.5), curve('Isolation [dB]', () => 50)])])], TYPE_BY_ID.switch.params, 'x.pdf', { typeId: 'switch', rfPorts: 7 });
    expect(get(sw, 'touchstone')).toEqual([]);
  });
});

describe('maxSingular', () => {
  it('gives the largest singular value', () => {
    expect(maxSingular([[cplx(1), cplx(0)], [cplx(0), cplx(0, 1)]])).toBeCloseTo(1, 9);
    expect(maxSingular([[cplx(0), cplx(2)], [cplx(0), cplx(0)]])).toBeCloseTo(2, 9);
    // Real, in-phase S11 and S21 with |S11|² + |S21|² = 1 is not passive: σ = |S11| + |S21|.
    const r = 0.6, t = 0.8;
    expect(maxSingular([[cplx(r), cplx(t)], [cplx(t), cplx(r)]])).toBeCloseTo(1.4, 9);
  });
});
