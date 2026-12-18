/**
 * Added noise of an amplification chain (experimental): Friis cascade in photons along the same path as the line
 * temperature (lineTemp.ts), start → end, e.g. sample → RT output. See docs/SIMULATION.md.
 *
 * Every element i has a power gain G_i and an added noise n_i referred to its own input (photons, i.e. quanta per
 * second per hertz of bandwidth):
 *   amplifier          n_i from the unit's measured noise data (noise temperature vs frequency, measured.noiseFile;
 *                      linear interpolation, used only inside its frequency range), else from its parameters ("added
 *                      noise" in photons, else noise temperature, else noise figure);
 *   passive (G ≤ 1)    n_i = (1/G_i − 1) · n_BE(T_i, f)  (from n_out = G n_in + (1 − G) n_BE(T), Krinner et al. 2019).
 * Referred to the chain input (Friis, H. T. Friis, Proc. IRE 32, 419 (1944)):
 *   n_sys = Σ_i n_i / (G_1 ⋯ G_{i−1}),   T_sys = h f n_sys / k_B.
 * Conversion T_N ↔ photons: n = k_B T_N / (h f), the convention in which the quantum limit of a phase-preserving
 * amplifier is n = 1/2, T_N = h f / (2 k_B) (Clerk et al., Rev. Mod. Phys. 82, 1155 (2010)).
 * Noise parameters are frequency independent as given; measured noise data are frequency dependent.
 */
import { effectiveParams } from '../model/resolve';
import type { Setup } from '../model/types';
import type { Hop, LinePath } from './lineTemp';
import { noiseAt, parseNoiseData, type NoiseData } from './noiseData';
import { nBE } from './temperature';

const H = 6.62607015e-34, KB = 1.380649e-23;
/** Photons ↔ noise temperature at f (linear convention n = k_B T / h f). */
export const photonsFromK = (TK: number, fHz: number) => (KB * TK) / (H * fHz);
export const kFromPhotons = (n: number, fHz: number) => (H * fHz * n) / KB;
const num = (v: unknown) => (v === undefined || v === '' || v === null || !Number.isFinite(Number(v)) ? undefined : Number(v));

export interface AmpNoise { n(fHz: number): number; how: string }

/**
 * Input-referred added noise of an amplifier: measured noise data inside their frequency range, else its parameters;
 * undefined when there is neither.
 */
export function ampNoise(setup: Setup, componentId: string): AmpNoise | undefined {
  const inst = setup.components.find((c) => c.id === componentId);
  if (!inst) return undefined;
  const fromParams = paramNoise(setup, componentId);
  const key = inst.measured?.noiseFile;
  let data: NoiseData | undefined;
  if (key && setup.files[key] !== undefined) { try { data = parseNoiseData(setup.files[key]); } catch { data = undefined; } }
  if (!data) return fromParams;
  const d = data;
  const name = key!.split('/').pop();
  const range = `${d.fGHz[0]}–${d.fGHz[d.fGHz.length - 1]} GHz`;
  const T = inst.measured?.temperature ? ` at ${inst.measured.temperature}` : '';
  const end = (f: number) => d.TK[f < d.fGHz[0] * 1e9 ? 0 : d.TK.length - 1];
  return {
    n: (f) => {
      const t = noiseAt(d, f / 1e9);
      if (t !== undefined) return photonsFromK(t, f);
      return fromParams ? fromParams.n(f) : photonsFromK(end(f), f);
    },
    how: `measured noise data ${name}${T} (${range}, interpolated); outside: ${fromParams ? fromParams.how : 'the nearest end value'}`,
  };
}

/** Added noise from the parameters only. */
function paramNoise(setup: Setup, componentId: string): AmpNoise | undefined {
  const inst = setup.components.find((c) => c.id === componentId);
  if (!inst) return undefined;
  const p = effectiveParams(inst, setup);
  const q = num(p.addedNoiseQuanta), T = num(p.noiseK), NF = num(p.noiseFigureDb);
  if (q !== undefined) return { n: () => q, how: `${q} photons (given, frequency independent)` };
  if (T !== undefined) return { n: (f) => photonsFromK(T, f), how: `T_N = ${T} K (given, frequency independent)` };
  if (NF !== undefined) {
    const TN = 290 * (10 ** (NF / 10) - 1);
    return { n: (f) => photonsFromK(TN, f), how: `NF = ${NF} dB → T_N = 290 K·(10^(NF/10) − 1) = ${TN.toPrecision(3)} K (frequency independent)` };
  }
  return undefined;
}

interface Stage { hop: Hop; amp?: AmpNoise }

function stagesOf(setup: Setup, path: LinePath): { stages: Stage[]; warnings: string[] } {
  const warnings: string[] = [];
  const stages = path.hops.map((hop) => {
    if (!hop.active) return { hop };
    const amp = ampNoise(setup, hop.id);
    if (!amp) warnings.push(`${hop.name}: no added noise, noise temperature or noise figure set: counted as noiseless.`);
    return { hop, amp };
  });
  return { stages, warnings };
}

/** n_i referred to the element's own input, and its gain, at f. */
function own(s: Stage, f: number): { G: number; n: number } {
  if (s.hop.active) return { G: s.hop.gain(f), n: s.amp?.n(f) ?? 0 };
  const G = Math.min(1, s.hop.gain(f));
  return { G, n: G > 0 ? (1 / G - 1) * nBE(f, s.hop.TK) : Infinity };
}

export interface NoiseResult {
  freqHz: number[];
  /** Added noise of the chain referred to its input, photons. */
  nSys: number[];
  /** Same as a noise temperature, K. */
  TsysK: number[];
  /** Gain of the chain start → end, dB. */
  gainDb: number[];
  /** Thermal photons entering at the start (source at its stage temperature). */
  nIn: number[];
  warnings: string[];
}

export function noiseCascade(setup: Setup, path: LinePath, freqHz: number[], sourceTK = path.sourceTK): NoiseResult {
  const { stages, warnings } = stagesOf(setup, path);
  const nSys: number[] = [], gainDb: number[] = [];
  for (const f of freqHz) {
    let Gc = 1, n = 0;
    for (const s of stages) { const o = own(s, f); n += o.n / Gc; Gc *= o.G; }
    nSys.push(n); gainDb.push(10 * Math.log10(Math.max(Gc, 1e-300)));
  }
  if (!stages.some((s) => s.hop.active)) warnings.push('No amplifier on the path: the result is the noise of the passive line only.');
  return { freqHz, nSys, TsysK: freqHz.map((f, i) => kFromPhotons(nSys[i], f)), gainDb, nIn: freqHz.map((f) => nBE(f, sourceTK)), warnings };
}

export interface NoiseRow {
  name: string; stage: string; TK: number; active: boolean;
  gainDb: number;
  /** Added noise referred to this element's input, photons. */
  nOwn: number;
  /** Referred to the chain input, photons. */
  nRef: number;
  share: number;
  how?: string;
}

/** Per-element Friis terms at one frequency (the two halves of a wire are listed as one row per end). */
export function noiseContributions(setup: Setup, path: LinePath, fHz: number): { total: number; rows: NoiseRow[] } {
  const { stages } = stagesOf(setup, path);
  let Gc = 1;
  const rows: NoiseRow[] = stages.map((s) => {
    const o = own(s, fHz);
    const r: NoiseRow = {
      name: s.hop.name, stage: s.hop.stage, TK: s.hop.TK, active: !!s.hop.active,
      gainDb: 10 * Math.log10(Math.max(o.G, 1e-300)), nOwn: o.n, nRef: o.n / Gc, share: 0, how: s.amp?.how,
    };
    Gc *= o.G;
    return r;
  });
  const total = rows.reduce((a, r) => a + r.nRef, 0);
  // An opaque passive element (|S21| = 0) refers infinite noise to the input: it then takes the whole share.
  const nInf = rows.filter((r) => r.nRef === Infinity).length;
  for (const r of rows) r.share = nInf ? (r.nRef === Infinity ? 1 / nInf : 0) : total > 0 ? r.nRef / total : 0;
  return { total, rows };
}
