/**
 * Physical temperatures for the simulation: numeric stage temperature (Stage.temperatureK, else read from the free-text
 * label such as "~10 mK" or "300 K"), Bose–Einstein occupation and effective noise temperature.
 */
import type { Setup, Stage } from '../model/types';

const H_PLANCK = 6.62607015e-34;
const K_B = 1.380649e-23;

/** "300 K", "~10 mK", "≈ 4.2K", "20mK" → kelvin; undefined when no number with a K / mK unit is found. */
export function parseTemperatureK(text: string | undefined): number | undefined {
  const m = /(\d+(?:[.,]\d+)?)\s*(mK|K)\b/.exec(text ?? '');
  if (!m) return undefined;
  const v = Number(m[1].replace(',', '.'));
  return m[2] === 'mK' ? v / 1000 : v;
}

export function stageTemperatureK(stage: Stage | undefined): number | undefined {
  if (!stage) return undefined;
  if (typeof stage.temperatureK === 'number' && Number.isFinite(stage.temperatureK)) return stage.temperatureK;
  return parseTemperatureK(stage.temperature) ?? parseTemperatureK(stage.label);
}

export function stageTemperatureOf(setup: Setup, stageId: string): number | undefined {
  return stageTemperatureK(setup.stages.find((s) => s.id === stageId));
}

/** Mean thermal photon number n_BE = 1 / (exp(hf/kT) − 1). */
export function nBE(fHz: number, TK: number): number {
  if (!(TK > 0) || !(fHz > 0)) return 0;
  const x = (H_PLANCK * fHz) / (K_B * TK);
  return x > 700 ? 0 : 1 / Math.expm1(x);
}

/** Effective temperature with occupation n at frequency f: T = hf / (k ln(1 + 1/n)). */
export function effectiveTemperatureK(fHz: number, n: number): number {
  if (!(n > 0)) return 0;
  return (H_PLANCK * fHz) / (K_B * Math.log1p(1 / n));
}
