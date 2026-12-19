/**
 * Touchstone parser: version 1.x (.sNp) and version 2.0 / 2.1 (IBIS Touchstone File Format Specification 2.1; 2.0 has
 * the same rules). Network data are converted to complex S-parameters.
 *
 * Version 1 (no [Version] line): frequency units Hz/kHz/MHz/GHz, formats RI/MA/DB, parameter S only, any N. The port
 * count comes from the file name (.sNp). Data lines may wrap; for N = 2 the column order is S11 S21 S12 S22 (per the
 * spec), for N ≠ 2 it is row-major. Noise-parameter blocks (2-port) are ignored.
 *
 * Version 2 (first non-comment line "[Version] 2.0" or "2.1"): see parseTouchstone2. The port count comes from
 * [Number of Ports], so the file may have any name (the spec suggests *.ts).
 */
import { type Complex, cplx, div, fromPolarDeg, mul, sub } from './complex';

/** Noise parameters of a 2-port at one frequency (Touchstone 2 [Noise Data]; not used by the simulation). */
export interface NoisePoint {
  freqHz: number;
  /** Minimum noise figure (dB). */
  nfMinDb: number;
  /** Source reflection coefficient for the minimum noise figure, referred to the option-line R (spec). */
  gammaOpt: Complex;
  /** Effective noise resistance (Ω; not normalised in Touchstone 2). */
  rnOhm: number;
}

export interface Network {
  nPorts: number;
  z0: number;
  freqHz: number[];
  /** s[k][i][j] = S_(i+1)(j+1) at frequency k. */
  s: Complex[][][];
  /**
   * Touchstone 2 only, set when [Reference] gives different resistances per port: those resistances (Ω, port order).
   * The data in `s` were renormalised from them to `z0` = RENORM_Z0.
   */
  portRefs?: number[];
  /** Touchstone 2 only: [Noise Data], if the file has any. */
  noise?: NoisePoint[];
}

/** Common reference (Ω) that Touchstone 2 data with unequal per-port [Reference] resistances are renormalised to. */
export const RENORM_Z0 = 50;

const UNIT: Record<string, number> = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 };

interface Options { unit: number; format: 'RI' | 'MA' | 'DB'; param: string; z0: number }

/** Option line "# GHz S MA R 50" (without the "#"). Unknown tokens are ignored, as in version 1. */
function parseOptionLine(body: string): Options {
  const o: Options = { unit: 1e9, format: 'MA', param: 'S', z0: 50 };
  const tok = body.trim().toUpperCase().split(/\s+/);
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i];
    if (t in UNIT) o.unit = UNIT[t];
    else if (t === 'RI' || t === 'MA' || t === 'DB') o.format = t;
    else if ('SYZGH'.includes(t) && t.length === 1) o.param = t;
    else if (t === 'R' && i + 1 < tok.length) {
      o.z0 = Number(tok[++i]);
      if (!(Number.isFinite(o.z0) && o.z0 > 0)) throw new Error(`Reference impedance "R ${tok[i]}" is not a positive number`);
    }
  }
  return o;
}

const toComplex = (format: Options['format'], a: number, b: number): Complex =>
  format === 'RI' ? cplx(a, b) : format === 'MA' ? fromPolarDeg(a, b) : fromPolarDeg(10 ** (a / 20), b);

/** First non-blank line without its comment, or undefined. */
function firstContentLine(text: string): string | undefined {
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.split('!')[0].trim();
    if (line) return line;
  }
  return undefined;
}

/** True if the file is Touchstone 2.x: its first non-comment line is the [Version] keyword (any case). */
export function isTouchstone2(text: string): boolean {
  return /^\[version\]/i.test(firstContentLine(text) ?? '');
}

/** [Number of Ports] of a Touchstone 2 file (undefined if missing or not a positive integer). No other checks. */
export function touchstone2Ports(text: string): number | undefined {
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const m = /^\[number\s+of\s+ports\]\s*(\S*)/i.exec(raw.split('!')[0].trim());
    if (m) return /^\d+$/.test(m[1]) && Number(m[1]) > 0 ? Number(m[1]) : undefined;
  }
  return undefined;
}

/** Port count of a Touchstone file: [Number of Ports] for version 2, else from the name (.sNp). */
export function touchstonePorts(name: string, text: string): number | undefined {
  return isTouchstone2(text) ? touchstone2Ports(text) : portsFromFilename(name);
}

/**
 * Parse a Touchstone file. Version 1: `nPorts` (from the file name) is required. Version 2: the port count comes from
 * [Number of Ports]; a given `nPorts` must agree with it. Throws a readable Error on anything it cannot read.
 */
export function parseTouchstone(text: string, nPorts?: number): Network {
  if (isTouchstone2(text)) return parseTouchstone2(text, nPorts);
  if (nPorts === undefined) throw new Error('Touchstone 1 file (no [Version] line): the number of ports comes from the file name (.s1p, .s2p, …)');
  let unit = 1e9, format: Options['format'] = 'MA', param = 'S', z0 = 50;
  const nums: number[] = [];
  let sawOption = false;
  let lineNo = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    lineNo++;
    const line = rawLine.split('!')[0].trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (sawOption) continue; // only the first option line counts
      sawOption = true;
      ({ unit, format, param, z0 } = parseOptionLine(line.slice(1)));
      continue;
    }
    if (line.startsWith('[')) {
      throw new Error(`Line ${lineNo}: keyword ${line.split(/\s/)[0]} in a file that does not start with [Version]. A Touchstone 2 file must start with "[Version] 2.0" or "[Version] 2.1"`);
    }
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
      const v = toComplex(format, nums[i + 1 + 2 * k], nums[i + 2 + 2 * k]);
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

// ───────────────────────────── Touchstone 2.0 / 2.1 ─────────────────────────────

type Matrix = 'full' | 'lower' | 'upper';

/** Keywords of Touchstone 2.0 / 2.1, lower case with single spaces. */
const KEYWORDS = new Set([
  'version', 'number of ports', 'two-port data order', 'number of frequencies', 'number of noise frequencies',
  'reference', 'matrix format', 'mixed-mode order', 'begin information', 'end information', 'network data', 'noise data', 'end',
]);

const fmtNum = (v: number) => String(Number(v.toPrecision(6)));

/**
 * Touchstone 2.0 / 2.1 (IBIS spec 2.1, which states that 2.0 and 2.1 files follow identical rules). Implemented:
 *  - [Version] 2.0 / 2.1 first; the option line ("#", required; later ones ignored); keywords in any case.
 *  - [Number of Ports] (required); [Two-Port Data Order] 12_21 / 21_12 (required for 2 ports, rejected otherwise);
 *    [Number of Frequencies] (required, must match the data); [Number of Noise Frequencies] (if and only if there is
 *    [Noise Data]); [Matrix Format] Full / Lower / Upper (default Full; Lower/Upper = symmetric matrix, row-wise:
 *    Lower N11 N21 N22 N31 …, Upper N11 N12 … N1n N22 …).
 *  - [Reference]: one resistance per port, may continue on the next lines. All equal: that value is z0 (as R on the
 *    option line). Different: the data are renormalised to RENORM_Z0 (power waves with real references, as the spec
 *    defines them), and `portRefs` keeps the original values. Without [Reference] the option line's R applies.
 *  - [Network Data]: each frequency starts a new line; its values may wrap over any number of lines. Frequencies
 *    must increase strictly.
 *  - [Noise Data] (2-port only): one line per frequency, 5 numbers (f, NFmin dB, |Γopt|, ∠Γopt °, Rn Ω).
 *  - [End] (required); only comments may follow.
 *  - [Begin Information] … [End Information] is skipped (the spec reserves it, defines no keywords).
 * Rejected with a message: [Mixed-Mode Order] (mixed-mode data), parameters other than S, unknown keywords,
 * repeated keywords, keywords in the wrong place, versions other than 2.0 / 2.1.
 */
function parseTouchstone2(text: string, expectPorts?: number): Network {
  const lines = text.split(/\r\n|\r|\n/);
  let opt: Options | undefined;
  let ports: number | undefined;
  let order: '12_21' | '21_12' | undefined;
  let nFreq: number | undefined, nNoise: number | undefined;
  let matrix: Matrix = 'full';
  let refs: number[] | undefined;
  /** Line of each keyword seen (for "appears twice" and for messages). */
  const seen = new Map<string, number>();
  let phase: 'header' | 'info' | 'network' | 'noise' | 'end' = 'header';
  let collectingRef = false;
  const netLines: { no: number; toks: string[] }[] = [];
  const noiseLines: { no: number; toks: string[] }[] = [];
  let networkLine = 0, noiseLine = 0;

  const fail = (no: number, msg: string): never => { throw new Error(`Line ${no}: ${msg}`); };
  const posInt = (no: number, kw: string, arg: string): number => {
    if (!/^\d+$/.test(arg) || Number(arg) <= 0) fail(no, `[${kw}] needs a whole number greater than 0${arg ? `, found "${arg}"` : ''}`);
    return Number(arg);
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const no = idx + 1;
    const line = lines[idx].split('!')[0].trim();
    if (!line) continue;
    if (phase === 'end') fail(no, `text after [End] (line ${seen.get('end')}): only comments may follow [End]`);

    if (line.startsWith('[')) {
      const m = /^\[([^\]]*)\]\s*(.*)$/.exec(line);
      if (!m) fail(no, `"${line}" is not a keyword (missing "]")`);
      const name = m![1].trim().toLowerCase().replace(/\s+/g, ' ');
      const arg = m![2].trim();
      const label = m![1].trim();
      if (phase === 'info') {
        if (name === 'end information') { phase = 'header'; seen.set(name, no); }
        continue; // information keywords: reserved by the spec, none defined; skipped
      }
      if (!KEYWORDS.has(name)) fail(no, `unknown keyword [${label}] (not part of Touchstone 2.0 / 2.1)`);
      if (seen.has(name)) fail(no, `[${label}] appears twice (first on line ${seen.get(name)})`);
      if (name !== 'version' && !seen.has('version')) fail(no, 'the file must start with [Version]');
      seen.set(name, no);
      collectingRef = false;
      const needPorts = () => { if (ports === undefined) fail(no, `[${label}] must come after [Number of Ports]`); };
      const inHeader = () => { if (phase !== 'header') fail(no, `[${label}] must come before [Network Data] (line ${networkLine})`); };
      switch (name) {
        case 'version':
          if (arg !== '2.0' && arg !== '2.1') fail(no, `[Version] ${arg || '(empty)'}: only Touchstone 2.0 and 2.1 are supported`);
          break;
        case 'number of ports':
          inHeader();
          if (!opt) fail(no, 'the option line ("# GHz S MA R 50" or similar) must come before [Number of Ports]');
          ports = posInt(no, label, arg);
          if (expectPorts !== undefined && ports !== expectPorts) fail(no, `[Number of Ports] is ${ports}, but ${expectPorts} port${expectPorts > 1 ? 's were' : ' was'} expected (e.g. from the file name .s${expectPorts}p)`);
          break;
        case 'two-port data order':
          inHeader(); needPorts();
          if (ports !== 2) fail(no, `[Two-Port Data Order] is only allowed in 2-port files ([Number of Ports] is ${ports})`);
          if (arg !== '12_21' && arg !== '21_12') fail(no, `[Two-Port Data Order] must be 12_21 or 21_12, found "${arg}"`);
          order = arg as '12_21' | '21_12';
          break;
        case 'number of frequencies':
          inHeader(); needPorts(); nFreq = posInt(no, label, arg); break;
        case 'number of noise frequencies':
          inHeader(); needPorts(); nNoise = posInt(no, label, arg); break;
        case 'reference':
          inHeader(); needPorts();
          refs = [];
          collectingRef = true;
          for (const t of arg ? arg.split(/\s+/) : []) refs.push(refValue(no, t));
          break;
        case 'matrix format': {
          inHeader(); needPorts();
          const a = arg.toLowerCase();
          if (a !== 'full' && a !== 'lower' && a !== 'upper') fail(no, `[Matrix Format] must be Full, Lower or Upper, found "${arg}"`);
          matrix = a as Matrix;
          break;
        }
        case 'mixed-mode order':
          fail(no, '[Mixed-Mode Order]: mixed-mode (differential / common-mode) data are not supported. Convert the file to single-ended S-parameters first');
          break;
        case 'begin information':
          inHeader(); needPorts(); phase = 'info'; break;
        case 'end information':
          fail(no, '[End Information] without [Begin Information]');
          break;
        case 'network data':
          inHeader(); needPorts();
          if (ports === 2 && !order) fail(no, 'a 2-port file needs [Two-Port Data Order] 12_21 or 21_12 before [Network Data] (the column order S21/S12 is otherwise ambiguous)');
          if (nFreq === undefined) fail(no, '[Number of Frequencies] is required before [Network Data]');
          phase = 'network'; networkLine = no;
          break;
        case 'noise data':
          if (phase !== 'network') fail(no, '[Noise Data] must follow [Network Data]');
          if (ports !== 2) fail(no, `[Noise Data] is only allowed in 2-port files ([Number of Ports] is ${ports})`);
          if (nNoise === undefined) fail(no, '[Noise Data] needs [Number of Noise Frequencies] before [Network Data]');
          phase = 'noise'; noiseLine = no;
          break;
        case 'end':
          if (phase !== 'network' && phase !== 'noise') fail(no, '[End] before [Network Data]');
          phase = 'end';
          break;
      }
      continue;
    }

    if (phase === 'info') continue;
    if (line.startsWith('#')) {
      if (!opt) {
        opt = parseOptionLine(line.slice(1));
        if (opt.param !== 'S') throw new Error(`Only S-parameter files are supported (got ${opt.param})`);
      }
      collectingRef = false;
      continue; // later option lines are ignored (spec)
    }
    const toks = line.split(/\s+/);
    if (phase === 'header') {
      if (collectingRef) { for (const t of toks) refs!.push(refValue(no, t)); continue; }
      fail(no, seen.has('version') ? `numbers before [Network Data]: "${line.slice(0, 40)}"` : 'the file must start with [Version]');
    }
    (phase === 'network' ? netLines : noiseLines).push({ no, toks });
  }

  if (!seen.has('version')) throw new Error('No [Version] line');
  if (!opt) throw new Error('No option line ("# GHz S MA R 50" or similar) after [Version]');
  if (ports === undefined) throw new Error('No [Number of Ports] line');
  if (!seen.has('network data')) throw new Error('No [Network Data] line');
  if (phase === 'info') throw new Error(`[Begin Information] on line ${seen.get('begin information')} has no [End Information]`);
  if (phase !== 'end') throw new Error('No [End] line at the end of the file (it may be cut off)');
  if (nNoise !== undefined && !seen.has('noise data')) throw new Error(`[Number of Noise Frequencies] is given (line ${seen.get('number of noise frequencies')}) but there is no [Noise Data]`);

  // Reference resistances.
  let z0 = opt.z0;
  let portRefs: number[] | undefined;
  if (refs) {
    const at = seen.get('reference')!;
    if (refs.length !== ports) throw new Error(`Line ${at}: [Reference] has ${refs.length} value${refs.length === 1 ? '' : 's'}; a ${ports}-port file needs ${ports} (one resistance per port)`);
    if (refs.every((r) => r === refs![0])) z0 = refs[0];
    else { portRefs = refs; z0 = RENORM_Z0; }
  }

  // Network data.
  const n = ports;
  const nVals = matrix === 'full' ? n * n : (n * (n + 1)) / 2;
  const per = 1 + 2 * nVals;
  const what = `${n}-port in ${opt.format} format${matrix === 'full' ? '' : ` (${matrix === 'lower' ? 'Lower' : 'Upper'} matrix)`}`;
  const expected = `expected ${per} numbers per frequency for a ${what}`;
  const points: { no: number; vals: number[] }[] = [];
  let cur: { no: number; vals: number[]; firstCount: number } | undefined;
  let oneLineEach = true;
  for (const { no, toks } of netLines) {
    for (let t = 0; t < toks.length; t++) {
      const v = Number(toks[t]);
      if (!Number.isFinite(v)) fail(no, `"${toks[t]}" is not a number`);
      if (!cur) cur = { no, vals: [], firstCount: toks.length };
      cur.vals.push(v);
      if (cur.vals.length === per) {
        if (t < toks.length - 1) {
          // The point ends in the middle of a line: some line has too many or too few numbers.
          if (cur.no === no) fail(no, `${expected}, found ${toks.length}`);
          if (oneLineEach && no === cur.no + 1) fail(cur.no, `${expected}, found ${cur.firstCount}`);
          fail(cur.no, `${expected}; the frequency point starting here ends in the middle of line ${no}, so a line in between has too few or too many numbers (each frequency must start a new line)`);
        }
        if (cur.no !== no) oneLineEach = false;
        points.push({ no: cur.no, vals: cur.vals });
        cur = undefined;
      }
    }
  }
  if (cur) fail(cur.no, `${expected}, found ${cur.vals.length} before ${noiseLine ? '[Noise Data]' : '[End]'}`);
  if (points.length !== nFreq) throw new Error(`Line ${seen.get('number of frequencies')}: [Number of Frequencies] is ${nFreq}, but [Network Data] has ${points.length} frequency point${points.length === 1 ? '' : 's'}`);

  const index = (k: number): [number, number][] => {
    // Matrix positions of value k (both of them for a symmetric matrix).
    if (matrix === 'full') {
      if (n === 2 && order === '21_12') return [[k % 2, Math.floor(k / 2)]];
      return [[Math.floor(k / n), k % n]];
    }
    let r = 0, c = 0, left = k;
    if (matrix === 'lower') { while (left > r) { left -= r + 1; r++; } c = left; }
    else { let len = n; while (left >= len) { left -= len; r++; len--; } c = r + left; }
    return r === c ? [[r, c]] : [[r, c], [c, r]];
  };
  const positions = Array.from({ length: nVals }, (_, k) => index(k));

  const freqHz: number[] = [];
  const s: Complex[][][] = [];
  for (const p of points) {
    const f = p.vals[0] * opt.unit;
    if (freqHz.length && !(f > freqHz[freqHz.length - 1])) {
      fail(p.no, `frequencies must increase: ${fmtNum(p.vals[0])} follows ${fmtNum(freqHz[freqHz.length - 1] / opt.unit)}`);
    }
    const m: Complex[][] = Array.from({ length: n }, () => Array<Complex>(n));
    for (let k = 0; k < nVals; k++) {
      const v = toComplex(opt.format, p.vals[1 + 2 * k], p.vals[2 + 2 * k]);
      for (const [r, c] of positions[k]) m[r][c] = v;
    }
    freqHz.push(f);
    s.push(portRefs ? renormalise(m, portRefs, RENORM_Z0) : m);
  }

  // Noise data.
  let noise: NoisePoint[] | undefined;
  if (noiseLine) {
    noise = [];
    for (const { no, toks } of noiseLines) {
      if (toks.length !== 5) fail(no, `expected 5 numbers per noise frequency (frequency, NFmin in dB, |Γopt|, angle of Γopt in degrees, Rn in Ω), found ${toks.length}`);
      const v = toks.map((t) => {
        const x = Number(t);
        if (!Number.isFinite(x)) fail(no, `"${t}" is not a number`);
        return x;
      });
      const f = v[0] * opt.unit;
      if (noise.length && !(f > noise[noise.length - 1].freqHz)) fail(no, `noise frequencies must increase: ${fmtNum(v[0])} follows ${fmtNum(noise[noise.length - 1].freqHz / opt.unit)}`);
      noise.push({ freqHz: f, nfMinDb: v[1], gammaOpt: fromPolarDeg(v[2], v[3]), rnOhm: v[4] });
    }
    if (noise.length !== nNoise) throw new Error(`Line ${seen.get('number of noise frequencies')}: [Number of Noise Frequencies] is ${nNoise}, but [Noise Data] has ${noise.length} line${noise.length === 1 ? '' : 's'}`);
  }

  const out: Network = { nPorts: n, z0, freqHz, s };
  if (portRefs) out.portRefs = portRefs;
  if (noise) out.noise = noise;
  return out;
}

function refValue(no: number, t: string): number {
  const v = Number(t);
  if (!(Number.isFinite(v) && v > 0)) throw new Error(`Line ${no}: [Reference] value "${t}" is not a positive resistance in Ω (complex references are not part of Touchstone 2.0 / 2.1)`);
  return v;
}

/**
 * Renormalise an S-matrix from per-port real reference resistances `refs` to a common `z0`. With power waves
 * a_i = (V_i + R_i I_i) / (2√R_i) (the spec's definition; for real R the same as pseudo-waves), changing port i's
 * reference from R_i to z0 gives a' = K(a − Γb), b' = K(b − Γa) with Γ_i = (z0 − R_i)/(z0 + R_i) and
 * K_i = (R_i + z0)/(2√(R_i z0)), hence S' = K (S − Γ)(I − Γ S)⁻¹ K⁻¹.
 */
export function renormalise(S: Complex[][], refs: number[], z0: number): Complex[][] {
  const n = S.length;
  const g = refs.map((r) => (z0 - r) / (z0 + r));
  const k = refs.map((r) => (r + z0) / (2 * Math.sqrt(r * z0)));
  // A = I − Γ S, B = S − Γ; X = B A⁻¹, i.e. solve Aᵀ Xᵀ = Bᵀ.
  const A = S.map((row, i) => row.map((v, j) => sub(i === j ? cplx(1) : cplx(0), mul(cplx(g[i]), v))));
  const B = S.map((row, i) => row.map((v, j) => (i === j ? sub(v, cplx(g[i])) : v)));
  const At = A[0].map((_, j) => A.map((row) => row[j]));
  const Bt = B[0].map((_, j) => B.map((row) => row[j]));
  const Xt = solve(At, Bt);
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => mul(cplx(k[i] / k[j]), Xt[j][i])));
}

/** Solve M X = R for X (complex, Gaussian elimination with partial pivoting). Throws if M is singular. */
function solve(M: Complex[][], R: Complex[][]): Complex[][] {
  const n = M.length, m = R[0].length;
  const a = M.map((row, i) => [...row, ...R[i]]);
  const mag = (c: Complex) => Math.hypot(c.re, c.im);
  for (let col = 0; col < n; col++) {
    let p = col;
    for (let r = col + 1; r < n; r++) if (mag(a[r][col]) > mag(a[p][col])) p = r;
    if (mag(a[p][col]) < 1e-15) throw new Error('Cannot renormalise the data to a common reference (singular matrix)');
    [a[col], a[p]] = [a[p], a[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = div(a[r][col], a[col][col]);
      for (let c = col; c < n + m; c++) a[r][c] = sub(a[r][c], mul(f, a[col][c]));
    }
  }
  return a.map((row, i) => row.slice(n).map((v) => div(v, a[i][i])));
}

/** Number of ports from a file name like "foo.s2p" (undefined for no match or N = 0). */
export function portsFromFilename(name: string): number | undefined {
  const m = /\.s(\d+)p$/i.exec(name);
  return m && Number(m[1]) > 0 ? Number(m[1]) : undefined;
}

/**
 * Stricter check than parseTouchstone, for a version 1 file about to be attached: does the data section fit an N-port
 * file? parseTouchstone reads N-port blocks from the stream of numbers and ignores what is left over, so a 2-port file
 * named .s1p would "parse" into nonsense. Checked here: for N ≤ 2 the first data line holds at most one frequency
 * point (3 or 9 numbers; wrapped lines are allowed), and a .s2p whose first line has exactly 3 numbers is taken for a
 * 1-port file; for N ≠ 2 no numbers are left over and the frequencies increase strictly (for N = 2 a decreasing
 * frequency starts the noise block, which parseTouchstone handles).
 * Version 2 files: always undefined (parseTouchstone already checks them strictly against [Number of Ports],
 * [Number of Frequencies] and [Matrix Format]).
 * Returns a readable problem, or undefined when the shape fits.
 */
export function touchstoneShapeProblem(text: string, nPorts: number): string | undefined {
  if (isTouchstone2(text)) return undefined;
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
