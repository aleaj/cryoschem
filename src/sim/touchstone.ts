/**
 * Touchstone v1.x parser (.sNp). Network data are converted to complex S-parameters.
 * Supported: frequency units Hz/kHz/MHz/GHz, formats RI/MA/DB, parameter S only, any N.
 * Data lines may wrap; for N = 2 the column order is S11 S21 S12 S22 (per the spec),
 * for N ≠ 2 it is row-major. Noise-parameter blocks (2-port) are ignored.
 */
import { type Complex, cplx, fromPolarDeg } from './complex';

export interface Network {
  nPorts: number;
  z0: number;
  freqHz: number[];
  /** s[k][i][j] = S_(i+1)(j+1) at frequency k. */
  s: Complex[][][];
}

const UNIT: Record<string, number> = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 };

export function parseTouchstone(text: string, nPorts: number): Network {
  let unit = 1e9, format = 'MA', param = 'S', z0 = 50;
  const nums: number[] = [];
  let sawOption = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('!')[0].trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (sawOption) continue; // only the first option line counts
      sawOption = true;
      const tok = line.slice(1).trim().toUpperCase().split(/\s+/);
      for (let i = 0; i < tok.length; i++) {
        const t = tok[i];
        if (t in UNIT) unit = UNIT[t];
        else if (t === 'RI' || t === 'MA' || t === 'DB') format = t;
        else if ('SYZGH'.includes(t) && t.length === 1) param = t;
        else if (t === 'R' && i + 1 < tok.length) {
          z0 = Number(tok[++i]);
          if (!(Number.isFinite(z0) && z0 > 0)) throw new Error(`Reference impedance "R ${tok[i]}" is not a positive number`);
        }
      }
      continue;
    }
    if (line.startsWith('[')) throw new Error('Touchstone 2.0 keyword syntax is not supported yet');
    for (const t of line.split(/\s+/)) nums.push(Number(t));
  }
  if (param !== 'S') throw new Error(`Only S-parameter files are supported (got ${param})`);
  if (nums.some((v) => Number.isNaN(v))) throw new Error('Non-numeric value in data section');
  if (nums.some((v) => !Number.isFinite(v))) throw new Error('Infinite value in data section');

  const per = 1 + 2 * nPorts * nPorts;
  const freqHz: number[] = [];
  const s: Complex[][][] = [];
  let i = 0;
  while (i + per <= nums.length) {
    const f = nums[i] * unit;
    // 2-port noise data start when frequency stops increasing
    if (nPorts === 2 && freqHz.length && f <= freqHz[freqHz.length - 1]) break;
    const m: Complex[][] = Array.from({ length: nPorts }, () => Array<Complex>(nPorts));
    for (let k = 0; k < nPorts * nPorts; k++) {
      const a = nums[i + 1 + 2 * k], b = nums[i + 2 + 2 * k];
      const v = format === 'RI' ? cplx(a, b) : format === 'MA' ? fromPolarDeg(a, b) : fromPolarDeg(10 ** (a / 20), b);
      let r: number, c: number;
      if (nPorts === 2) { r = k % 2; c = Math.floor(k / 2); } else { r = Math.floor(k / nPorts); c = k % nPorts; }
      m[r][c] = v;
    }
    freqHz.push(f);
    s.push(m);
    i += per;
  }
  if (!freqHz.length) throw new Error('No data points found');
  return { nPorts, z0, freqHz, s };
}

/** Number of ports from a file name like "foo.s2p" (undefined for no match or N = 0). */
export function portsFromFilename(name: string): number | undefined {
  const m = /\.s(\d+)p$/i.exec(name);
  return m && Number(m[1]) > 0 ? Number(m[1]) : undefined;
}

/**
 * Stricter check than parseTouchstone, for a file about to be attached: does the data section fit an N-port file?
 * parseTouchstone reads N-port blocks from the stream of numbers and ignores what is left over, so a 2-port file
 * named .s1p would "parse" into nonsense. Checked here: for N ≤ 2 the first data line holds at most one frequency
 * point (3 or 9 numbers; wrapped lines are allowed), and a .s2p whose first line has exactly 3 numbers is taken for a
 * 1-port file; for N ≠ 2 no numbers are left over and the frequencies increase strictly (for N = 2 a decreasing
 * frequency starts the noise block, which parseTouchstone handles).
 * Returns a readable problem, or undefined when the shape fits.
 */
export function touchstoneShapeProblem(text: string, nPorts: number): string | undefined {
  const per = 1 + 2 * nPorts * nPorts;
  let first: number | undefined;
  let count = 0;
  const freqs: number[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('!')[0].trim();
    if (!line || line.startsWith('#') || line.startsWith('[')) continue;
    const toks = line.split(/\s+/);
    first ??= toks.length;
    for (const t of toks) { if (count % per === 0) freqs.push(Number(t)); count++; }
  }
  if (first === undefined) return 'no data lines';
  if ((nPorts <= 2 && first > per) || (nPorts === 2 && first === 3)) {
    return `the first data line has ${first} numbers; a ${nPorts}-port file has ${per} per frequency (1 + 2 × ${nPorts}²). Is the file name (.s${nPorts}p) right?`;
  }
  if (nPorts === 2) {
    // S-parameter points while the frequency increases; what follows must be whole noise-parameter rows (5 numbers).
    let k = 1;
    while (k < freqs.length && freqs[k] > freqs[k - 1]) k++;
    const rest = count - k * per;
    if (rest < 0) return `the last frequency point is incomplete (${count} numbers; ${per} per point).`;
    if (rest % 5 !== 0) return `${rest} numbers after the S-parameter points (${k} points) are neither more points (increasing frequency) nor whole noise-parameter rows (5 numbers each).`;
  } else {
    if (count % per !== 0) return `${count} numbers in the data section is not a whole number of ${nPorts}-port frequency points (${per} numbers each). Is the file name (.s${nPorts}p) right?`;
    for (let i = 1; i < freqs.length; i++) {
      if (!(freqs[i] > freqs[i - 1])) return `frequencies do not increase (point ${i + 1}). Is the file name (.s${nPorts}p) right?`;
    }
  }
  return undefined;
}
