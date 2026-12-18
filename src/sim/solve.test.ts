import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import type { Connection, Instance, Setup } from '../model/types';
import { CABLE_MODELS, CATALOG_F_GHZ, catalogLossDbPerM, cableModelById } from './cables';
import { abs, type Complex, dB } from './complex';
import { contributions, linePath, lineTemperature } from './lineTemp';
import { cascade2, type S2 } from './network';
import { buildNetwork, CONNECTION_LOSS_DB, innerconnect, linGrid, parseFrequency, solveAt, sweep, terminate, union } from './solve';
import { effectiveTemperatureK, nBE, parseTemperatureK } from './temperature';
import { parseThrough } from './generic';

const c = (re: number, im = 0): Complex => ({ re, im });
const rnd = (k: number) => c(Math.sin(k * 12.9898) * 0.4, Math.cos(k * 78.233) * 0.4);
const close = (a: Complex, b: Complex) => expect(abs({ re: a.re - b.re, im: a.im - b.im })).toBeLessThan(1e-12);

/** Minimal setup: elements in given stages, wired in a chain via port pairs. */
function chain(elems: (Partial<Instance> & { id: string; type: string; stage: string })[], wires: [string, string, string, string][]): Setup {
  return {
    ...exampleSetup, components: elems.map((e, i) => ({ position: { x: 0, y: i * 60 }, ...e })) as Instance[],
    connections: wires.map(([a, pa, b, pb]): Connection => ({ id: `w-${a}.${pa}-${b}.${pb}`, from: { component: a, port: pa }, to: { component: b, port: pb } })),
    parts: [], cables: [],
  };
}

describe('block algebra', () => {
  it('connect = 2-port cascade', () => {
    for (let k = 1; k < 6; k++) {
      const A: S2 = [[rnd(k), rnd(k + 1)], [rnd(k + 2), rnd(k + 3)]];
      const B: S2 = [[rnd(k + 4), rnd(k + 5)], [rnd(k + 6), rnd(k + 7)]];
      const u = union({ ports: ['a1', 'a2'], s: A }, { ports: ['b1', 'b2'], s: B });
      const r = innerconnect(u, 1, 2);
      const ref = cascade2(A, B);
      expect(r.ports).toEqual(['a1', 'b2']);
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) close(r.s[i][j], ref[i][j]);
    }
  });
  it('terminate a thru in Γ gives S11 = t² Γ', () => {
    const t = c(0.9), g = c(0.1);
    const r = terminate({ ports: ['1', '2'], s: [[c(0), t], [t, c(0)]] }, 1, g);
    close(r.s[0][0], c(0.081));
  });
});

describe('S-parameters of the the example setup example', () => {
  it('In 1, RT port → Eccosorb output: sum of the attenuators and connectors', async () => {
    const net = buildNetwork(exampleSetup, { component: 'in1-rt', port: 'rt' }, { component: 'in1-ecco', port: '2' });
    const s = solveAt(net, 1e9);
    // 20 + 10 + 30 dB attenuators, 0.1 dB Eccosorb, 5 wires × 0.1 dB; generic elements are matched (the low-pass is
    // 0 dB in band), so there are no reflections and the ripple band is a single line.
    const expected = -(60 + 0.1 + 5 * CONNECTION_LOSS_DB);
    const r = await sweep(net, [1e9], 400);
    expect(r.mag['21'][0]).toBeCloseTo(expected, 1);
    expect(r.band!['21'].min[0]).toBeCloseTo(expected, 6);
    expect(dB(s[0][0])).toBeLessThan(-200);   // matched: no reflection
    expect(r.band!['21'].max[0]).toBeGreaterThan(dB(s[1][0]) - 1e-9);
    expect(abs(s[1][0])).toBeCloseTo(abs(s[0][1]), 9);   // passive and reciprocal
    // The 12 GHz low-pass (ideal brick wall) at 15 GHz: −60 dB instead of 0 dB, so −60 dB more.
    const r2 = await sweep(net, [1e9, 11.9e9, 15e9], 400);
    expect(r2.mag['21'][1] - r2.mag['21'][0]).toBeCloseTo(0, 1);
    expect(r2.mag['21'][2] - r2.mag['21'][0]).toBeCloseTo(-60, 1);
  });

  it('circulator: 0 dB along the circulation; against it the −20 dB isolation (third-port load matched)', () => {
    const s = chain([
      { id: 'a', type: 'terminal', stage: 'MXC' }, { id: 'c', type: 'circulator', stage: 'MXC' }, { id: 'b', type: 'terminal', stage: 'MXC' },
    ], [['a', 'p', 'c', '1'], ['c', '2', 'b', 'p']]);
    const r = solveAt(buildNetwork(s, { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' }), 6e9);
    expect(dB(r[1][0])).toBeGreaterThan(-0.5);
    expect(dB(r[0][1])).toBeCloseTo(-20.2, 1);
  });

  it('switch follows the selected throw', () => {
    const mk = (sel: number) => chain([
      { id: 'a', type: 'terminal', stage: 'MXC' }, { id: 's', type: 'switch', stage: 'MXC', params: { selected: sel } }, { id: 'b', type: 'terminal', stage: 'MXC' },
    ], [['a', 'p', 's', 'com'], ['s', '2', 'b', 'p']]);
    const on = solveAt(buildNetwork(mk(2), { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' }), 6e9);
    const off = solveAt(buildNetwork(mk(1), { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' }), 6e9);
    expect(dB(on[1][0])).toBeGreaterThan(-0.5);
    expect(dB(off[1][0])).toBeLessThan(-59);
  });

  it('ripple band contains the nominal curve; a cable length gives a known phase', async () => {
    // Generic elements are matched: two isolators with a 20 dB return loss give the reflections.
    const s = chain([
      { id: 'a', type: 'terminal', stage: 'RT' }, { id: 'i1', type: 'isolator', stage: 'MXC', params: { returnLossDb: 20 } },
      { id: 'i2', type: 'isolator', stage: 'MXC', params: { returnLossDb: 20 } }, { id: 'b', type: 'terminal', stage: 'RT' },
    ], [['a', 'p', 'i1', '1'], ['i1', '2', 'i2', '1'], ['i2', '2', 'b', 'p']]);
    const net = buildNetwork(s, { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' });
    const f = linGrid(1e9, 2e9, 5);
    const r = await sweep(net, f, 16);
    expect(r.band).toBeDefined();
    r.s.forEach((m, k) => {
      const v = dB(m[0][0]);
      expect(v).toBeGreaterThanOrEqual(r.band!['11'].min[k] - 1e-9);
      expect(v).toBeLessThanOrEqual(r.band!['11'].max[k] + 1e-9);
    });
    expect(Math.max(...r.band!['11'].max.map((x, k) => x - r.band!['11'].min[k]))).toBeGreaterThan(0.5);
  });

  it('reports a missing connection and unmodelled elements', () => {
    const s = chain([{ id: 'a', type: 'terminal', stage: 'RT' }, { id: 'b', type: 'terminal', stage: 'RT' }, { id: 'd', type: 'device', stage: 'MXC' }, { id: 'e', type: 'terminal', stage: 'RT' }],
      [['a', 'p', 'd', '1'], ['b', 'p', 'd', '2']]);
    expect(() => buildNetwork(s, { component: 'a', port: 'rt' }, { component: 'e', port: 'rt' })).toThrow(/No RF connection/);
    // Only via the sample, whose ports are not connected inside: no transmission, and a warning naming it.
    const net = buildNetwork(s, { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' });
    expect(net.warnings[0]).toMatch(/samples whose ports are not connected inside \(d:/);
    expect(abs(solveAt(net, 6e9)[1][0])).toBe(0);
  });

  it('samples: ports open (reflective) by default; through connections join two ports', () => {
    const mk = (simThrough: string) => chain([
      { id: 'a', type: 'terminal', stage: 'RT' }, { id: 'd', type: 'device', stage: 'MXC', params: { ports: 2, simThrough } }, { id: 'b', type: 'terminal', stage: 'RT' },
    ], [['a', 'p', 'd', '1'], ['d', '2', 'b', 'p']]);
    // In line → out line with the sample open: total reflection at each end (minus the wires and terminals), no S21.
    const open = solveAt(buildNetwork(mk(''), { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' }), 6e9);
    expect(dB(open[0][0])).toBeGreaterThan(-0.5);
    expect(dB(open[1][1])).toBeGreaterThan(-0.5);
    expect(abs(open[1][0])).toBe(0);
    // Same with the terminals' wired bottom ports picked: each end looks down its line (the side with the network),
    // not up into the unwired RT port.
    const openP = solveAt(buildNetwork(mk(''), { component: 'a', port: 'p' }, { component: 'b', port: 'p' }), 6e9);
    expect(dB(openP[0][0])).toBeGreaterThan(-0.5);
    expect(dB(openP[1][1])).toBeGreaterThan(-0.5);
    // Transmission measurement through the chip with "1-2".
    const net = buildNetwork(mk('1-2'), { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' });
    expect(dB(solveAt(net, 6e9)[1][0])).toBeGreaterThan(-1);
    expect(net.elements.find((e) => e.id === 'd')!.model).toMatch(/through 1–2/);
    // Bad entries are reported, not used.
    expect(parseThrough('1-2, 2-3, x-1, nonsense', ['1', '2', '3']).pairs).toEqual([['1', '2']]);
    expect(parseThrough('1-2, 2-3, x-1, nonsense', ['1', '2', '3']).errors).toHaveLength(3);
    expect(parseThrough('l1 - r1; 2–3', ['L1', 'R1', '2', '3']).pairs).toEqual([['L1', 'R1'], ['2', '3']]);
  });

  it('a picked port with a wire is measured on the side that joins start and end (RT terminals act as connectors)', async () => {
    const at = (a: string, pa: string, b: string, pb: string) => solveAt(buildNetwork(exampleSetup, { component: a, port: pa }, { component: b, port: pb }), 1e9);
    // In 1 RT port → input of the 4 K attenuator: just the terminal and one wire (0 dB nominal), not cut off.
    expect(dB(at('in1-rt', 'rt', 'in1-a4k', '1')[1][0])).toBeGreaterThan(-0.3);
    // The terminal's wired bottom port as start: looks down the line; to the 4 K attenuator output = −20 dB.
    expect(dB(at('in1-rt', 'p', 'in1-a4k', '2')[1][0])).toBeCloseTo(-20.2, 0);
    // Both ends of one wire: the wire alone (0.1 dB).
    expect(dB(at('in1-rt', 'p', 'in1-a4k', '1')[1][0])).toBeCloseTo(-0.1, 2);
    // A circulator port wired onward, measured from the line above: the circulator side. 60 dB of attenuators; also at
    // 1 GHz, outside the circulator band, where the circulator must stay passive.
    for (const f of [1e9, 6e9]) {
      const r = solveAt(buildNetwork(exampleSetup, { component: 'in1-rt', port: 'rt' }, { component: 'circ1', port: '2' }), f);
      // 60 dB + 7 wires × 0.1 dB; at 1 GHz (two octaves below the band) the passive circulator adds 3 dB.
      expect(dB(r[1][0])).toBeCloseTo(f === 1e9 ? -63.7 : -60.7, 1);
    }
  });
});

describe('cables', () => {
  it('reproduces the catalogue values exactly at its frequencies', () => {
    for (const m of CABLE_MODELS) {
      CATALOG_F_GHZ.forEach((f, i) => {
        const same = (got: number, want: number) => expect(want === 0 ? got : Math.abs(got / want - 1)).toBeLessThan(1e-9);
        same(catalogLossDbPerM(m, f, 300), m.rt[i]);
        if (m.cold) same(catalogLossDbPerM(m, f, 4), m.cold[i]);
      });
    }
  });
  it('NbTi is lossless below 9 K; between 4 K and 300 K the loss is interpolated', () => {
    expect(catalogLossDbPerM(cableModelById('SC-086/50-NbTi-NbTi')!, 6, 4)).toBe(0);
    const ss = cableModelById('SC-086/50-SS-SS')!;
    const mid = catalogLossDbPerM(ss, 10, 152);
    expect(mid).toBeGreaterThan(catalogLossDbPerM(ss, 10, 4));
    expect(mid).toBeLessThan(catalogLossDbPerM(ss, 10, 300));
  });
  it('a 1 m SS cable between 300 K and 4 K adds half of each loss', () => {
    const s = chain([{ id: 'a', type: 'terminal', stage: 'RT' }, { id: 'b', type: 'terminal', stage: '4K' }], [['a', 'p', 'b', 'p']]);
    s.cables = [{ id: 'ss', name: 'SC-086/50-SS-SS semi-rigid' }];
    s.connections[0].cable = { part: 'ss', lengthM: 1 };
    const r = solveAt(buildNetwork(s, { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' }), 10e9);
    const ss = cableModelById('SC-086/50-SS-SS')!;
    const expected = -(0.5 * catalogLossDbPerM(ss, 10, 300) + 0.5 * catalogLossDbPerM(ss, 10, 4) + CONNECTION_LOSS_DB + 2 * -10 * Math.log10(0.99));
    expect(dB(r[1][0])).toBeCloseTo(expected, 0);
  });
});

describe('temperatures and line temperature', () => {
  it('parses stage temperatures', () => {
    expect(parseTemperatureK('~10 mK')).toBeCloseTo(0.01);
    expect(parseTemperatureK('300 K')).toBe(300);
    expect(parseTemperatureK('≈4.2K')).toBe(4.2);
    expect(parseTemperatureK('cold')).toBeUndefined();
  });
  it('n_BE and T_eff are inverse', () => {
    const n = nBE(6e9, 0.05);
    expect(effectiveTemperatureK(6e9, n)).toBeCloseTo(0.05, 6);
    expect(nBE(6e9, 300)).toBeGreaterThan(1000); // ≈ kT/hf ≈ 1041
  });
  it('matches the cascade formula for a chain of attenuators', () => {
    const s = chain([
      { id: 'rt', type: 'terminal', stage: 'RT' },
      { id: 'a1', type: 'attenuator', stage: '4K', params: { attenuationDb: 20 } },
      { id: 'a2', type: 'attenuator', stage: 'MXC', params: { attenuationDb: 40 } },
      { id: 'dev', type: 'device', stage: 'MXC' },
    ], [['rt', 'p', 'a1', '1'], ['a1', '2', 'a2', '1'], ['a2', '2', 'dev', '1']]);
    const path = linePath(s, { component: 'rt', port: 'rt' }, { component: 'dev', port: '1' });
    const f = 6e9;
    const T = { RT: 300, '4K': 4, MXC: 0.01 } as const;
    // By hand: source 300 K, then each hop.
    let n = nBE(f, 300);
    const step = (tau: number, TK: number) => { n = tau * n + (1 - tau) * nBE(f, TK); };
    const half = 10 ** (-CONNECTION_LOSS_DB / 20);
    const el = (aDb: number) => 10 ** (-aDb / 10);
    step(1, T.RT);                                        // terminal (0 dB, matched)
    step(half, T.RT); step(half, T['4K']);                // wire rt–a1
    step(el(20), T['4K']);
    step(half, T['4K']); step(half, T.MXC);               // wire a1–a2
    step(el(40), T.MXC);
    step(half, T.MXC); step(half, T.MXC);                 // wire a2–device
    const r = lineTemperature(path, [f]);
    expect(r.n[0] / n).toBeCloseTo(1, 6);
    const c2 = contributions(path, f);
    expect(c2.total / n).toBeCloseTo(1, 6);
    expect(c2.rows.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 9);
  });
  it('parses frequencies with units', () => {
    expect(parseFrequency('0.1 MHz')).toBeCloseTo(1e5);
    expect(parseFrequency('20 GHz')).toBe(20e9);
    expect(parseFrequency('6e9')).toBe(6e9);
    expect(parseFrequency('abc')).toBeUndefined();
  });
});

describe('generic filters', () => {
  const lpf = (fc: number) => chain([
    { id: 'a', type: 'terminal', stage: 'MXC' }, { id: 'f', type: 'lowpass', stage: 'MXC', params: { cutoffGHz: fc } }, { id: 'b', type: 'terminal', stage: 'MXC' },
  ], [['a', 'p', 'f', '1'], ['f', '2', 'b', 'p']]);
  it('low-pass: ≈ 0 dB at and below the cut-off (decimal cut-off), −60 dB above, reflective in the stop band', () => {
    const net = buildNetwork(lpf(7.5), { component: 'f', port: '1' }, { component: 'f', port: '2' });
    expect(dB(solveAt(net, 7.5e9)[1][0])).toBeGreaterThan(-0.1);
    const stop = solveAt(net, 7.6e9);
    expect(dB(stop[1][0])).toBeCloseTo(-60, 1);
    expect(dB(stop[0][0])).toBeGreaterThan(-0.01);
  });
  it('band-pass: 0 dB in the band only', () => {
    const s = chain([
      { id: 'a', type: 'terminal', stage: 'MXC' }, { id: 'f', type: 'bandpass', stage: 'MXC', params: { fMinGHz: 4, fMaxGHz: 8 } }, { id: 'b', type: 'terminal', stage: 'MXC' },
    ], [['a', 'p', 'f', '1'], ['f', '2', 'b', 'p']]);
    const net = buildNetwork(s, { component: 'f', port: '1' }, { component: 'f', port: '2' });
    expect(dB(solveAt(net, 6e9)[1][0])).toBeGreaterThan(-0.1);
    expect(dB(solveAt(net, 3e9)[1][0])).toBeCloseTo(-60, 1);
    expect(dB(solveAt(net, 9e9)[1][0])).toBeCloseTo(-60, 1);
  });
});

describe('generic models are passive', () => {
  it('no column of a passive element has more than unit power, in and out of band', async () => {
    const { elementModel } = await import('./generic');
    const types: [string, Record<string, number>][] = [
      ['circulator', { fMinGHz: 4, fMaxGHz: 8 }], ['isolator', { fMinGHz: 4, fMaxGHz: 8 }], ['isolator2', { fMinGHz: 4, fMaxGHz: 8 }],
      ['coupler', { couplingDb: 20 }], ['coupler', { couplingDb: 3 }], ['switch', {}], ['lowpass', { cutoffGHz: 7.5 }],
      ['bandpass', { fMinGHz: 4, fMaxGHz: 8 }], ['attenuator', { attenuationDb: 10 }], ['eccosorb', {}], ['terminal', {}],
    ];
    for (const [type, params] of types) {
      const m = elementModel({ id: 'x', type, stage: 'MXC', position: { x: 0, y: 0 }, params } as Instance, exampleSetup)!;
      expect(m, type).toBeDefined();
      for (const f of [0.1e9, 1e9, 3e9, 6e9, 10e9, 20e9]) {
        const S = m.at(f);
        for (let j = 0; j < S.length; j++) {
          const p = S.reduce((acc, row) => acc + abs(row[j]) ** 2, 0);
          expect(p, `${type} column ${j} at ${f / 1e9} GHz`).toBeLessThanOrEqual(1 + 1e-3);
        }
      }
    }
  });
});
