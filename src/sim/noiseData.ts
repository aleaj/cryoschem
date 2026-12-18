/**
 * Measured noise temperature versus frequency of an amplifier unit (`Instance.measured.noiseFile`, text in
 * Setup.files). Format: one point per line, "frequency_GHz  noise_K" (whitespace, comma or semicolon between),
 * frequencies strictly increasing; lines starting with "#" or "!" are comments. The noise temperature is the
 * input-referred added noise of the amplifier (as the parameter "Noise temperature"), not a physical temperature.
 */

export interface NoiseData { fGHz: number[]; TK: number[] }

/** Parse noise data; throws with a readable message when the text is not valid. */
export function parseNoiseData(text: string): NoiseData {
  const fGHz: number[] = [], TK: number[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/[#!].*$/, '').trim();
    if (!line) return;
    const parts = line.split(/[\s,;]+/).filter(Boolean);
    if (parts.length !== 2) throw new Error(`Line ${i + 1}: expected two numbers (frequency in GHz, noise temperature in K).`);
    const [f, T] = parts.map(Number);
    if (!Number.isFinite(f) || !Number.isFinite(T)) throw new Error(`Line ${i + 1}: not a number.`);
    if (f <= 0) throw new Error(`Line ${i + 1}: the frequency must be positive.`);
    if (T < 0) throw new Error(`Line ${i + 1}: the noise temperature must not be negative.`);
    if (fGHz.length && f <= fGHz[fGHz.length - 1]) throw new Error(`Line ${i + 1}: frequencies must increase.`);
    fGHz.push(f);
    TK.push(T);
  });
  if (fGHz.length < 2) throw new Error('At least two points are needed.');
  return { fGHz, TK };
}

/** Linear interpolation at f (GHz); undefined outside the data range. */
export function noiseAt(d: NoiseData, fGHz: number): number | undefined {
  const { fGHz: xs, TK: ys } = d;
  if (fGHz < xs[0] || fGHz > xs[xs.length - 1]) return undefined;
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= fGHz) lo = m; else hi = m; }
  const t = xs[hi] === xs[lo] ? 0 : (fGHz - xs[lo]) / (xs[hi] - xs[lo]);
  return ys[lo] + t * (ys[hi] - ys[lo]);
}

/** Text of a noise data file: comment lines (without "# "), then the points. */
export function formatNoiseData(d: NoiseData, comments: string[] = []): string {
  const head = ['CryoSchem noise data: input-referred noise temperature vs frequency', ...comments, 'f_GHz  T_K'];
  return [...head.map((c) => `# ${c}`), ...d.fGHz.map((f, i) => `${num(f)}  ${num(d.TK[i])}`)].join('\n') + '\n';
}

const num = (v: number) => String(Number(v.toPrecision(6)));
