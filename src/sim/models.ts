import { typeOf } from '../library/registry';
import { effectiveParams, partOf } from '../model/resolve';
import type { Instance, Setup } from '../model/types';
import { flatTwoPort } from './network';
import { type Network, isTouchstone2, parseTouchstone, portsFromFilename } from './touchstone';

/** Ideal frequency-independent model, when the type defines one. Used until real data are attached. */
export function idealNetwork(inst: Instance, setup: Setup): Network | undefined {
  const t = typeOf(inst.type, setup);
  const p = effectiveParams(inst, setup);
  // A loss / gain that is not set gives no ideal model (rather than a silent 0 dB), e.g. an RT amplifier without gain.
  const dB = (k: string) => { const v = p[k]; return v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v); };
  let s;
  if (t?.sim.kind === 'attenuator') { const a = dB(t.sim.param); if (a !== undefined) s = flatTwoPort(-a, true); }
  else if (t?.sim.kind === 'amplifier') { const g = dB(t.sim.gainParam); if (g !== undefined) s = flatTwoPort(g, false); }
  else if (t?.sim.kind === 'thru') s = flatTwoPort(0, true);
  if (!s) return undefined;
  const lo = Number(p.fMinGHz ?? 0.5), hi = Number(p.fMaxGHz ?? 12);
  const freqHz = [lo * 1e9, hi * 1e9];
  return { nPorts: 2, z0: 50, freqHz, s: [s, s] };
}

export function loadFile(setup: Setup, file: string): Network | { error: string } {
  const text = setup.files[file];
  if (text === undefined) return { error: `File "${file}" is referenced but not attached` };
  // Touchstone 2: ports from [Number of Ports] (any file name); version 1: from the name (.sNp).
  const v2 = isTouchstone2(text);
  const n = v2 ? undefined : portsFromFilename(file);
  if (!v2 && !n) return { error: `Cannot infer port count from "${file}" (expected .sNp, or a Touchstone 2 file starting with [Version])` };
  try { return parseTouchstone(text, n); } catch (e) { return { error: (e as Error).message }; }
}

export interface DataSource { label: string; dashed?: boolean; result: Network | { error: string } }

/** All S-parameter data available for an instance, most specific first. */
export function dataSources(inst: Instance, setup: Setup): DataSource[] {
  const out: DataSource[] = [];
  if (inst.measured?.file) {
    const t = inst.measured.temperature ? ` @ ${inst.measured.temperature}` : '';
    out.push({ label: `measured${t}`, result: loadFile(setup, inst.measured.file) });
  }
  const part = partOf(inst, setup);
  if (part?.touchstone) out.push({ label: 'datasheet / vendor', dashed: true, result: loadFile(setup, part.touchstone) });
  if (!out.length) {
    const ideal = idealNetwork(inst, setup);
    if (ideal) out.push({ label: 'ideal model', dashed: true, result: ideal });
  }
  return out;
}
