/**
 * Cable attenuation models. Built-in data: COAX CO., LTD. "Cryogenic catalogue 2022"
 * (http://www.coax.co.jp/wcaxp/wp-content/uploads/2022/10/Cryogenic_catalogue_2022.pdf, pp. 2–3, 6–7), dB/m at 0.5,
 * 1, 5, 10, 20 GHz, at 300 K and 4 K. Transcribed from the (image-only) catalogue tables; check before relying on them.
 * Model per temperature: log-log interpolation between the catalogue points, ∝ √f outside 0.5–20 GHz (the tables rise
 * ≈ √f). Between 4 K and 300 K linear in T (assumed). See docs/SIMULATION.md.
 */
import type { CablePart } from '../model/types';

export interface CableModel {
  id: string;
  /** dB/m at CATALOG_F_GHZ, 300 K. */
  rt: number[];
  /** dB/m at CATALOG_F_GHZ, 4 K; undefined when the catalogue gives no per-frequency values (NbTi). */
  cold?: number[];
  /** Superconducting below this temperature (taken as lossless there). */
  tcK?: number;
  source: string;
}

export const CATALOG_F_GHZ = [0.5, 1, 5, 10, 20];
const SRC = 'COAX CO., LTD., Cryogenic catalogue 2022';

export const CABLE_MODELS: CableModel[] = [
  { id: 'SC-086/50-SS-SS', rt: [7.3, 10.3, 23.0, 32.7, 46.4], cold: [4.7, 6.6, 14.8, 20.9, 29.5], source: `${SRC}, p. 2` },
  { id: 'SC-086/50-SCN-CN', rt: [2.1, 3.0, 6.7, 9.5, 13.4], cold: [1.0, 1.5, 3.2, 4.6, 6.5], source: `${SRC}, p. 2` },
  { id: 'SC-086/50-CN-CN', rt: [5.4, 7.7, 17.1, 24.3, 34.6], cold: [4.1, 5.7, 12.8, 18.1, 25.7], source: `${SRC}, p. 2` },
  { id: 'SC-086/50-B-B', rt: [2.3, 3.3, 7.4, 10.6, 15.2], cold: [1.8, 2.5, 5.6, 7.9, 11.2], source: `${SRC}, p. 3` },
  { id: 'SC-086/50-SB-B', rt: [1.4, 2.0, 4.4, 6.3, 8.9], cold: [0.5, 0.7, 1.6, 2.2, 3.1], source: `${SRC}, p. 3` },
  { id: 'SC-086/50-SSS-SS', rt: [2.6, 3.7, 8.3, 11.7, 16.5], cold: [1.2, 1.7, 3.7, 5.2, 7.4], source: `${SRC}, p. 3` },
  { id: 'SC-086/50-NbTi-NbTi', rt: [7.6, 10.7, 24.0, 34.1, 48.3], tcK: 9, source: `${SRC}, p. 3` },
  { id: 'SC-219/50-SS-SS', rt: [3.0, 4.2, 9.4, 13.5, 19.2], cold: [1.9, 2.6, 5.9, 8.3, 11.7], source: `${SRC}, p. 6` },
  { id: 'SC-219/50-SSS-SS', rt: [1.0, 1.5, 3.3, 4.6, 6.5], cold: [0.5, 0.7, 1.5, 2.1, 2.9], source: `${SRC}, p. 6` },
  { id: 'SC-219/50-CN-CN', rt: [2.4, 3.4, 7.6, 10.8, 15.5], cold: [1.6, 2.3, 5.1, 7.2, 10.2], source: `${SRC}, p. 6` },
  { id: 'SC-219/50-SCN-CN', rt: [0.8, 1.2, 2.7, 3.8, 5.3], cold: [0.4, 0.6, 1.3, 1.8, 2.6], source: `${SRC}, p. 7` },
  { id: 'SC-219/50-B-B', rt: [0.9, 1.3, 2.9, 4.1, 5.8], cold: [0.7, 1.0, 2.2, 3.2, 4.5], source: `${SRC}, p. 7` },
  { id: 'SC-219/50-SB-B', rt: [0.6, 0.8, 1.8, 2.5, 3.5], cold: [0.2, 0.3, 0.6, 0.9, 1.2], source: `${SRC}, p. 7` },
  { id: 'SC-219/50-NbTi-NbTi', rt: [3.0, 4.3, 9.6, 13.6, 19.4], tcK: 9, source: `${SRC}, p. 7` },
  /** Not a catalogue row: for cables taken as lossless by assumption (e.g. our Al-Al lines). */
  { id: 'lossless (assumed)', rt: [0, 0, 0, 0, 0], cold: [0, 0, 0, 0, 0], source: 'assumed 0 dB/m at all frequencies and temperatures, no data' },
];

/** Phase velocity in the PTFE cables: v = 1/(Z0·C) with C ≈ 95.5 pF/m (catalogue: 95–96 pF/m at 50 Ω). */
export const CABLE_VELOCITY = 1 / (50 * 95.5e-12);

/** dB/m at f (GHz) from one temperature column: log-log interpolation, ∝ √f beyond the ends. */
function interp(col: number[], fGHz: number): number {
  const F = CATALOG_F_GHZ, n = F.length;
  if (!(fGHz > 0)) return 0;
  if (fGHz <= F[0]) return col[0] * Math.sqrt(fGHz / F[0]);
  if (fGHz >= F[n - 1]) return col[n - 1] * Math.sqrt(fGHz / F[n - 1]);
  let i = 0;
  while (F[i + 1] < fGHz) i++;
  const t = Math.log(fGHz / F[i]) / Math.log(F[i + 1] / F[i]);
  return Math.exp(Math.log(col[i]) + t * (Math.log(col[i + 1]) - Math.log(col[i])));
}

/** Attenuation of a catalogue cable in dB/m at f (GHz) and temperature T (K). */
export function catalogLossDbPerM(m: CableModel, fGHz: number, TK: number): number {
  if (m.tcK !== undefined && TK < m.tcK) return 0;
  if (m.rt.every((v) => v === 0) && (m.cold ?? []).every((v) => v === 0)) return 0; // log-log interpolation needs v > 0
  const rt = interp(m.rt, fGHz);
  if (!m.cold || TK >= 300) return rt;
  const cold = interp(m.cold, fGHz);
  if (TK <= 4) return cold;
  return cold + ((TK - 4) / (300 - 4)) * (rt - cold);
}

export const cableModelById = (id: string) => CABLE_MODELS.find((m) => m.id.toLowerCase() === id.toLowerCase());

/** Catalogue model of a cable part: `catalog` field, else a catalogue id found in its name. */
export function cableModelOf(c: CablePart): CableModel | undefined {
  if (c.catalog) return cableModelById(c.catalog);
  const m = /SC-\d{3}\/50-[A-Za-z]+-[A-Za-z]+/i.exec(c.name);
  return m ? cableModelById(m[0]) : undefined;
}

/**
 * Loss of a cable part in dB/m at f and T: catalogue model, else the part's single `lossDbPerMAt` value scaled ∝ √f
 * (temperature not modelled), else undefined (unknown).
 */
export function cableLossDbPerM(c: CablePart, fGHz: number, TK: number): { dB: number; how: string } | undefined {
  const m = cableModelOf(c);
  if (m) return { dB: catalogLossDbPerM(m, fGHz, TK), how: `${m.id} (${m.source})${m.tcK !== undefined ? `, lossless below ${m.tcK} K` : ''}` };
  const p = c.lossDbPerMAt;
  if (p && p.freqGHz > 0 && Number.isFinite(p.dB)) {
    return { dB: p.dB * Math.sqrt(fGHz / p.freqGHz), how: `${p.dB} dB/m at ${p.freqGHz} GHz${p.temperature ? ` (${p.temperature})` : ''}, ∝ √f` };
  }
  return undefined;
}
