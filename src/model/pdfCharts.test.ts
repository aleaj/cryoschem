import { describe, expect, it } from 'vitest';
import { findCharts, temperatureOf, unitOf, type ChartStroke, type ChartText } from './pdfCharts';

// Synthetic charts only (no vendor data): a plot area x 100…400 (2…10 GHz), y 100…300, grid lines at every tick.
const H = 10;
const GREY = '#868686';
const xPos = (f: number) => 100 + (f - 2) * 37.5;
const hText = (str: string, x: number, y: number, w = str.length * 5): ChartText => ({ str, x, y, w, h: H, angle: 0 });
const vText = (str: string, x: number, y: number): ChartText => ({ str, x, y, w: str.length * 5, h: H, angle: 90 });

interface Axis { min: number; step: number; n: number }
/** Tick labels, grid lines and axis titles of a chart whose plot area spans y0…y0+200. */
function frame(y0: number, left: Axis, right?: Axis, titles: { left?: string; right?: string; x?: string } = {}) {
  const texts: ChartText[] = [];
  const grid: [number, number][][] = [];
  const yPos = (a: Axis, v: number) => y0 + ((v - a.min) / (a.step * (a.n - 1))) * 200;
  for (let i = 0; i < left.n; i++) {
    const v = left.min + i * left.step, y = yPos(left, v), s = String(v);
    texts.push(hText(s, 95 - s.length * 5, y - 0.33 * H, s.length * 5));
    grid.push([[100, y], [400, y]]);
  }
  if (right) for (let i = 0; i < right.n; i++) {
    const v = right.min + i * right.step, s = String(v);
    texts.push(hText(s, 405, yPos(right, v) - 0.33 * H, s.length * 5));
  }
  for (let f = 2; f <= 10; f++) {
    const s = String(f);
    texts.push(hText(s, xPos(f) - s.length * 2.5, y0 - 20, s.length * 5));
    grid.push([[xPos(f), y0], [xPos(f), y0 + 200]]);
  }
  if (titles.left) texts.push(vText(titles.left, 60, y0 + 50));
  if (titles.right) texts.push(vText(titles.right, 440, y0 + 50));
  if (titles.x) texts.push(hText(titles.x, 220, y0 - 35));
  return { texts, grid: { color: GREY, width: 0.75, subpaths: grid } as ChartStroke, yPos };
}
const curve = (color: string, pts: [number, number][], dash?: string): ChartStroke => ({ color, width: 2, ...(dash ? { dash } : {}), subpaths: [pts] });
const swatch = (color: string, x: number, y: number, dash?: string): ChartStroke => ({ color, width: 2, ...(dash ? { dash } : {}), subpaths: [[[x, y], [x + 20, y]]] });
const freqs = Array.from({ length: 17 }, (_, i) => 2 + i * 0.5);

describe('findCharts', () => {
  it('reads two curves on two y axes, with legend names, units and the temperature of the heading', () => {
    const gainAx = { min: 0, step: 10, n: 6 }, noiseAx = { min: 0, step: 20, n: 6 };
    const fr = frame(100, gainAx, noiseAx, { left: 'Gain [dB]', right: 'Noise [Kelvin]', x: 'Frequency [GHz]' });
    const gain = freqs.map((f) => [xPos(f), fr.yPos(gainAx, 30 + f)] as [number, number]);
    const noise = freqs.map((f) => [xPos(f), fr.yPos(noiseAx, 2 * f)] as [number, number]);
    const texts = [...fr.texts, hText('Gain [dB]', 365, 330 - 0.33 * H), hText('Noise [K]', 365, 318 - 0.33 * H), hText('Test chart', 200, 312, 60), hText('Measured data, Tamb=4 K', 100, 380)];
    texts.find((t) => t.str === 'Test chart')!.h = 14;
    const charts = findCharts(7, texts, [fr.grid, curve('#cc0000', gain), curve('#0000cc', noise), swatch('#cc0000', 340, 330), swatch('#0000cc', 340, 318)]);
    expect(charts).toHaveLength(1);
    const c = charts[0];
    expect(c).toMatchObject({ page: 7, title: 'Test chart', context: 'Measured data, Tamb=4 K', tempK: 4, approximate: false });
    expect(c.x).toMatchObject({ title: 'Frequency [GHz]', unit: 'GHz', min: 2, max: 10 });
    const g = c.series.find((s) => s.name === 'Gain [dB]')!, n = c.series.find((s) => s.name === 'Noise [K]')!;
    expect(g.axis).toMatchObject({ side: 'left', unit: 'dB' });
    expect(n.axis).toMatchObject({ side: 'right', unit: 'K' });
    expect(g.points).toHaveLength(17);
    for (const [f, v] of g.points) expect(v).toBeCloseTo(30 + f, 2);
    for (const [f, v] of n.points) expect(v).toBeCloseTo(2 * f, 2);
    expect(g.points[0][0]).toBeCloseTo(2, 3);
  });

  it('tells curves of one colour apart by dash pattern, reads the temperature of each legend entry and keeps clipped vertices', () => {
    const ax = { min: -30, step: 10, n: 4 };
    const fr = frame(100, ax, undefined, { left: 'S-parameters [dB]', x: 'Frequency [GHz]' });
    // S21 solid, S11 dashed, same colour; the S11 curve dips below the axis (−40 dB at 6 GHz) and runs beyond 10 GHz.
    const s21 = freqs.map((f) => [xPos(f), fr.yPos(ax, -1)] as [number, number]);
    const s11 = [...freqs, 10.5, 11].map((f) => [xPos(f), fr.yPos(ax, f === 6 ? -40 : -20)] as [number, number]);
    const texts = [...fr.texts, hText('S21 [dB] @3K', 125, 60 - 0.33 * H), hText('S11 [dB] @3K', 255, 60 - 0.33 * H)];
    const charts = findCharts(1, texts, [fr.grid, curve('#00aaff', s21), curve('#00aaff', s11, '4,2'), swatch('#00aaff', 100, 60), swatch('#00aaff', 230, 60, '4,2')]);
    expect(charts).toHaveLength(1);
    const [a, b] = ['S21 [dB] @3K', 'S11 [dB] @3K'].map((n) => charts[0].series.find((s) => s.name === n)!);
    expect(a.tempK).toBe(3);
    expect(b.dash).toBe('4,2');
    expect(b.dropped).toBe(2); // beyond the x axis
    expect(b.clipped).toBe(1); // below the y axis: kept
    expect(b.points.find(([f]) => Math.abs(f - 6) < 1e-6)![1]).toBeCloseTo(-40, 2);
  });

  it('gives each curve to the chart that holds most of it and ignores grey and short paths', () => {
    const ax = { min: 0, step: 10, n: 3 };
    const top = frame(400, ax, undefined, { left: 'A [dB]', x: 'Frequency [GHz]' });
    const bottom = frame(100, ax, undefined, { left: 'B [dB]', x: 'Frequency [GHz]' });
    const inTop = freqs.map((f) => [xPos(f), top.yPos(ax, 10)] as [number, number]);
    const inBottom = freqs.map((f) => [xPos(f), bottom.yPos(ax, 5)] as [number, number]);
    const charts = findCharts(1, [...top.texts, ...bottom.texts], [top.grid, bottom.grid, curve('#ff0000', inTop), curve('#00ff00', inBottom), curve('#123456', inTop.slice(0, 4))]);
    expect(charts).toHaveLength(2);
    const byAxis = Object.fromEntries(charts.map((c) => [c.series[0].axis.title, c.series.map((s) => s.color)]));
    expect(byAxis).toEqual({ 'A [dB]': ['#ff0000'], 'B [dB]': ['#00ff00'] });
  });

  it('finds nothing without curves or without numeric axes', () => {
    const fr = frame(100, { min: 0, step: 10, n: 3 });
    expect(findCharts(1, fr.texts, [fr.grid])).toEqual([]);
    expect(findCharts(1, [hText('Some text', 10, 10)], [curve('#ff0000', freqs.map((f) => [xPos(f), 150]))])).toEqual([]);
  });
});

describe('unitOf / temperatureOf', () => {
  it('reads units from brackets', () => {
    expect(unitOf('Noise [Kelvin]')).toBe('K');
    expect(unitOf('Frequency (GHz)')).toBe('GHz');
    expect(unitOf('Gain')).toBeUndefined();
  });
  it('reads temperatures in the usual spellings', () => {
    expect(temperatureOf('Measured data, Tamb=5 K')).toBe(5);
    expect(temperatureOf('T amb =3 K')).toBe(3);
    expect(temperatureOf('S21 [dB] @77K')).toBe(77);
    expect(temperatureOf('Isolation at 3K')).toBe(3);
    expect(temperatureOf('measured at 20 mK')).toBeCloseTo(0.02);
    expect(temperatureOf('Noise [K]')).toBeUndefined();
  });
});
