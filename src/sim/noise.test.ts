import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import type { Connection, Instance, Setup } from '../model/types';
import { linePath, lineTemperature } from './lineTemp';
import { ampNoise, kFromPhotons, noiseCascade, noiseContributions, photonsFromK } from './noise';
import { nBE } from './temperature';

const H = 6.62607015e-34, KB = 1.380649e-23;

function chain(elems: (Partial<Instance> & { id: string; type: string; stage: string })[]): Setup {
  const wires: Connection[] = [];
  for (let i = 0; i + 1 < elems.length; i++) {
    const a = elems[i], b = elems[i + 1];
    wires.push({ id: `w${i}`, from: { component: a.id, port: a.type === 'terminal' ? 'p' : '2' }, to: { component: b.id, port: b.type === 'terminal' ? 'p' : '1' } });
  }
  return { ...exampleSetup, components: elems.map((e, i) => ({ position: { x: 0, y: i * 60 }, ...e })) as Instance[], connections: wires, parts: [], cables: [] };
}

describe('amplifier noise parameters', () => {
  const s = chain([
    { id: 'q', type: 'hemt', stage: '4K', params: { noiseK: 2, addedNoiseQuanta: 3 } },
    { id: 't', type: 'hemt', stage: '4K', params: { noiseK: 2 } },
    { id: 'nf', type: 'rtamp', stage: 'RT', params: { gainDb: 30, noiseFigureDb: 1 } },
    { id: 'none', type: 'hemt', stage: '4K' },
  ]);
  it('photons override T_N; T_N → k T / h f; NF → 290 K (10^(NF/10) − 1)', () => {
    expect(ampNoise(s, 'q')!.n(6e9)).toBe(3);
    expect(ampNoise(s, 't')!.n(6e9)).toBeCloseTo((KB * 2) / (H * 6e9), 9);
    expect(ampNoise(s, 'nf')!.n(6e9)).toBeCloseTo(photonsFromK(290 * (10 ** 0.1 - 1), 6e9), 9);
    expect(ampNoise(s, 'none')).toBeUndefined();
    // Quantum limit: n = 1/2 ↔ T = h f / 2 k_B.
    expect(kFromPhotons(0.5, 6e9)).toBeCloseTo((H * 6e9) / (2 * KB), 12);
  });
});

describe('amplifier with data but no gain parameter', () => {
  it('is still an amplifier: gain from the Touchstone file, noise from its noise figure', () => {
    const s = chain([
      { id: 'att', type: 'attenuator', stage: 'RT', params: { attenuationDb: 3 } },
      { id: 'amp', type: 'rtamp', stage: 'RT', params: { noiseFigureDb: 1.5 }, measured: { file: 'units/amp/a.s2p' } },
    ]);
    s.files = { 'units/amp/a.s2p': '# GHz S DB R 50\n1 -15 0 30 0 -40 0 -15 0\n10 -15 0 30 0 -40 0 -15 0\n' };
    const path = linePath(s, { component: 'att', port: '1' }, { component: 'amp', port: '2' });
    const amp = noiseContributions(s, path, 6e9).rows.find((r) => r.active);
    expect(amp).toBeDefined();
    expect(amp!.gainDb).toBeCloseTo(30, 6);
    expect(amp!.nOwn).toBeCloseTo(photonsFromK(290 * (10 ** 0.15 - 1), 6e9), 9);
  });
});

describe('Friis cascade', () => {
  it('passive line: n_out of the line temperature = G (n_in + n_sys)', () => {
    const path = linePath(exampleSetup, { component: 'in1-rt', port: 'rt' }, { component: 'circ1', port: '2' });
    const f = [1e9, 6e9, 15e9];
    const lt = lineTemperature(path, f);
    const nr = noiseCascade(exampleSetup, path, f);
    f.forEach((_, i) => {
      const G = 10 ** (nr.gainDb[i] / 10);
      expect(G * (nr.nIn[i] + nr.nSys[i]) / lt.n[i]).toBeCloseTo(1, 9);
    });
  });

  it('sample → attenuator at 4 K → HEMT: the attenuator multiplies the HEMT noise; terms sum to the total', () => {
    const s = chain([
      { id: 'a', type: 'terminal', stage: 'MXC' },
      { id: 'att', type: 'attenuator', stage: '4K', params: { attenuationDb: 10 } },
      { id: 'amp', type: 'hemt', stage: '4K', params: { gainDb: 40, noiseK: 2 } },
      { id: 'b', type: 'terminal', stage: 'RT' },
    ]);
    const path = linePath(s, { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' });
    const f = 6e9;
    const c = noiseContributions(s, path, f);
    expect(c.rows.reduce((x, r) => x + r.nRef, 0)).toBeCloseTo(c.total, 12);
    expect(noiseCascade(s, path, [f]).nSys[0]).toBeCloseTo(c.total, 12);
    const amp = c.rows.find((r) => r.active)!;
    // Everything in front of the HEMT: 10 dB attenuator, two wires (0.1 dB each), thru terminal (matched): 10.2 dB.
    const gBefore = amp.nOwn / amp.nRef;
    expect(10 * Math.log10(gBefore)).toBeCloseTo(-10.2, 6);
    expect(amp.nOwn).toBeCloseTo(photonsFromK(2, f), 9);
    // Passive element at T: (1/G − 1) n_BE(T).
    const att = c.rows.find((r) => r.name === 'att')!;
    expect(att.nOwn).toBeCloseTo((10 ** (-att.gainDb / 10) - 1) * nBE(f, 4), 9);
    // A 10 dB attenuator at 4 K in front adds 9 n_BE(4 K) ≈ 120 photons, more than the 2 K HEMT seen through it (≈ 73):
    // together they are almost all of it.
    expect(att.nRef).toBeGreaterThan(amp.nRef);
    expect(att.share + amp.share).toBeGreaterThan(0.95); // the rest: wire halves at 4 K and RT
  });

  it('an amplifier without noise data is noiseless, with a warning', () => {
    const s = chain([{ id: 'a', type: 'terminal', stage: 'MXC' }, { id: 'amp', type: 'hemt', stage: '4K' }, { id: 'b', type: 'terminal', stage: 'RT' }]);
    const path = linePath(s, { component: 'a', port: 'rt' }, { component: 'b', port: 'rt' });
    expect(noiseCascade(s, path, [6e9]).warnings.join(' ')).toMatch(/no added noise/);
  });
});
