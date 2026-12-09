/**
 * Two-port network operations — the foundation for the (planned) chain simulation.
 * Cascade uses the standard formula for connecting port 2 of A to port 1 of B
 * (equivalent to multiplying T-matrices), assuming a common reference impedance.
 */
import { type Complex, add, cplx, div, mul, sub } from './complex';
import type { Network } from './touchstone';

export type S2 = [[Complex, Complex], [Complex, Complex]];

export function cascade2(a: S2, b: S2): S2 {
  const one = cplx(1);
  const d = sub(one, mul(a[1][1], b[0][0])); // 1 − S22a·S11b
  const s11 = add(a[0][0], div(mul(mul(a[0][1], a[1][0]), b[0][0]), d));
  const s21 = div(mul(a[1][0], b[1][0]), d);
  const s12 = div(mul(a[0][1], b[0][1]), d);
  const s22 = add(b[1][1], div(mul(mul(b[1][0], b[0][1]), a[1][1]), d));
  return [[s11, s12], [s21, s22]];
}

/** Ideal matched attenuator / gain block. */
export function flatTwoPort(s21dB: number, reciprocal: boolean): S2 {
  const g = cplx(10 ** (s21dB / 20));
  const z = cplx(0);
  return [[z, reciprocal ? g : z], [g, z]];
}

/** Linear interpolation of a network's S-matrix (re/im) at frequency f; clamps outside the data range. */
export function sAt(net: Network, f: number): Complex[][] {
  const F = net.freqHz;
  if (f <= F[0]) return net.s[0];
  if (f >= F[F.length - 1]) return net.s[F.length - 1];
  let lo = 0, hi = F.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m] <= f) lo = m; else hi = m; }
  const t = (f - F[lo]) / (F[hi] - F[lo]);
  return net.s[lo].map((row, i) => row.map((v, j) => {
    const w = net.s[hi][i][j];
    return { re: v.re + t * (w.re - v.re), im: v.im + t * (w.im - v.im) };
  }));
}

/** Swap port numbering of a 2-port (used when an element is mounted flipped). */
export const flip2 = (s: S2): S2 => [[s[1][1], s[1][0]], [s[0][1], s[0][0]]];
