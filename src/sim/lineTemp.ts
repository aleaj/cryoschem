/**
 * Thermal photon number along an input line (experimental). Krinner et al., EPJ Quantum Technol. 6, 2 (2019):
 * an element with power transmission τ = |S_out,in|² at physical temperature T gives
 *   n_out = τ n_in + (1 − τ) n_BE(T, f).
 * This is exact for a passive element whose other inputs see the same temperature T (matched; reflections ignored).
 * The path is the shortest chain of RF wires and elements from the start to the end port. Each wire (connectors +
 * cable) counts half at each end's stage temperature. See docs/SIMULATION.md.
 */
import type { PortRef, Setup } from '../model/types';
import { abs } from './complex';
import { buildNetwork, CONNECTION_LOSS_DB, type SimNetwork } from './solve';
import { nBE, stageTemperatureOf } from './temperature';

export interface Hop {
  kind: 'element' | 'wire-half';
  id: string;
  /** Display name. */
  name: string;
  stage: string;
  TK: number;
  /** Power transmission at f (Hz), capped at 1 (line temperature: passive). */
  tau(fHz: number): number;
  /** Power gain |S_out,in|² at f, not capped (noise cascade). */
  gain(fHz: number): number;
  /** Amplifying element (its model is active). */
  active?: boolean;
}

export interface LinePath { hops: Hop[]; sourceTK: number; sourceStage: string; warnings: string[] }

/** Ordered path start → end through modelled elements; throws Error when there is none. */
export function linePath(setup: Setup, start: PortRef, end: PortRef, net: SimNetwork = buildNetwork(setup, start, end)): LinePath {
  const byId = new Map(setup.components.map((c) => [c.id, c]));
  const name = (id: string) => { const c = byId.get(id); return c?.label ? `${c.label} (${id})` : id; };
  const warnings: string[] = [];
  // Graph over (element, port) states: enter an element at a port, leave by another RF port of its model.
  type State = PortRef;
  const key = (s: State) => `${s.component}.${s.port}`;
  const wiresAt = new Map<string, typeof net.wires[number][]>();
  for (const w of net.wires) for (const r of [w.conn.from, w.conn.to]) wiresAt.set(`${r.component}.${r.port}`, [...(wiresAt.get(`${r.component}.${r.port}`) ?? []), w]);
  const prev = new Map<string, { from: string; via: 'wire' | 'element'; wire?: typeof net.wires[number] }>();
  // Start: leaving the start element through the start port (if unmodelled, through its wire directly).
  const startKey = key(start);
  prev.set(startKey, { from: '', via: 'element' });
  let found: string | undefined;
  // Same reference planes as the S-parameters (buildNetwork): at a picked port either the element side (enter the
  // element there, leave by its other ports) or the wire side (leave through the wire on that port; always so for an
  // unmodelled element such as a VNA).
  const startIntoWire = net.ext[0].startsWith('w:'), endFromWire = net.ext[1].startsWith('w:');
  const sm = startIntoWire ? undefined : net.models.get(start.component);
  /** Ports reachable inside an element from port p (its group; all ports when the model has no groups). */
  const through = (m: NonNullable<typeof sm>, p: string) => (m.groups?.find((g) => g.includes(p)) ?? m.ports).filter((q) => q !== p);
  const queue: State[] = sm ? [] : [start];
  if (sm) for (const p of through(sm, start.port)) {
    const nk = `${start.component}.${p}`;
    prev.set(nk, { from: startKey, via: 'element' });
    if (nk === key(end) && !endFromWire) found = nk;
    queue.push({ component: start.component, port: p });
  }
  while (queue.length && !found) {
    const s = queue.shift()!;
    if (key(s) === key(end)) continue; // the end is a reference plane: nothing beyond it
    // Leave through a wire on this port.
    for (const w of wiresAt.get(key(s)) ?? []) {
      const other = `${w.conn.from.component}.${w.conn.from.port}` === key(s) ? w.conn.to : w.conn.from;
      const ok = key(other);
      if (prev.has(ok)) continue;
      prev.set(ok, { from: key(s), via: 'wire', wire: w });
      if (ok === key(end)) { if (endFromWire) { found = ok; break; } continue; }
      // Pass through the element to each other port.
      const m = net.models.get(other.component);
      if (!m) continue;
      for (const p of through(m, other.port)) {
        const nk = `${other.component}.${p}`;
        if (prev.has(nk)) continue;
        prev.set(nk, { from: ok, via: 'element' });
        if (nk === key(end) && !endFromWire) { found = nk; break; }
        queue.push({ component: other.component, port: p });
      }
      if (found) break;
    }
  }
  if (!found) throw new Error(`No path of modelled elements from ${name(start.component)} to ${name(end.component)}.`);
  // Walk back.
  const steps: { kind: 'wire' | 'element'; a: string; b: string; wire?: typeof net.wires[number] }[] = [];
  for (let k = found; k !== startKey;) {
    const p = prev.get(k)!;
    steps.unshift({ kind: p.via, a: p.from, b: k, wire: p.wire });
    k = p.from;
  }
  const temp = (compId: string) => {
    const T = stageTemperatureOf(setup, byId.get(compId)!.stage);
    if (T === undefined) warnings.push(`Stage "${byId.get(compId)!.stage}" has no numeric temperature: 300 K used.`);
    return T ?? 300;
  };
  const hops: Hop[] = [];
  for (const st of steps) {
    if (st.kind === 'element') {
      const [comp, pin] = [st.a.slice(0, st.a.lastIndexOf('.')), st.a.slice(st.a.lastIndexOf('.') + 1)];
      const pout = st.b.slice(st.b.lastIndexOf('.') + 1);
      const m = net.models.get(comp)!;
      const i = m.ports.indexOf(pin), o = m.ports.indexOf(pout);
      if (m.active) warnings.push(`${name(comp)} amplifies: the line-temperature formula is for passive lines; its gain is not counted as noise.`);
      hops.push({
        kind: 'element', id: comp, name: name(comp), stage: byId.get(comp)!.stage, TK: temp(comp),
        tau: (f) => Math.min(1, abs(m.at(f)[o][i]) ** 2), gain: (f) => abs(m.at(f)[o][i]) ** 2, active: m.active,
      });
    } else {
      const w = st.wire!;
      const ca = st.a.slice(0, st.a.lastIndexOf('.')), cb = st.b.slice(0, st.b.lastIndexOf('.'));
      // Half the wire's loss (connectors + cable) at each end's temperature.
      const halfTau = (f: number) => 10 ** (-(CONNECTION_LOSS_DB + (w.cableDb?.(f / 1e9) ?? 0)) / 2 / 10);
      for (const c of [ca, cb]) {
        hops.push({ kind: 'wire-half', id: w.conn.id, name: `wire ${w.conn.id} (half at ${name(c)})`, stage: byId.get(c)!.stage, TK: temp(c), tau: halfTau, gain: halfTau });
      }
    }
  }
  const sourceStage = byId.get(start.component)!.stage;
  return { hops, sourceTK: temp(start.component), sourceStage, warnings: [...new Set(warnings)] };
}

export interface LineResult {
  freqHz: number[];
  /** Thermal photon number at the end port. */
  n: number[];
  /** Effective temperature at the end port, K. */
  TeffK: number[];
}

/** n and T_eff at the end for each frequency; `sourceTK` overrides the start temperature. */
export function lineTemperature(path: LinePath, freqHz: number[], sourceTK = path.sourceTK): LineResult {
  const n = freqHz.map((f) => path.hops.reduce((acc, h) => { const t = h.tau(f); return t * acc + (1 - t) * nBE(f, h.TK); }, nBE(f, sourceTK)));
  return { freqHz, n, TeffK: freqHz.map((f, i) => tEff(f, n[i])) };
}

const H = 6.62607015e-34, KB = 1.380649e-23;
const tEff = (f: number, n: number) => (n > 0 ? (H * f) / (KB * Math.log1p(1 / n)) : 0);

export interface Contribution { stage: string; TK: number; n: number; share: number }

/** Photons at the end that originate in each stage (and the source) at one frequency; shares sum to 1. */
export function contributions(path: LinePath, fHz: number, sourceTK = path.sourceTK): { total: number; rows: Contribution[] } {
  const taus = path.hops.map((h) => h.tau(fHz));
  const after = (i: number) => taus.slice(i + 1).reduce((a, t) => a * t, 1);
  const by = new Map<string, Contribution>();
  const addTo = (stage: string, TK: number, n: number) => {
    const r = by.get(stage) ?? { stage, TK, n: 0, share: 0 };
    r.n += n;
    by.set(stage, r);
  };
  addTo(`source (${path.sourceStage})`, sourceTK, nBE(fHz, sourceTK) * after(-1));
  path.hops.forEach((h, i) => addTo(h.stage, h.TK, (1 - taus[i]) * nBE(fHz, h.TK) * after(i)));
  const rows = [...by.values()];
  const total = rows.reduce((a, r) => a + r.n, 0);
  rows.forEach((r) => { r.share = total > 0 ? r.n / total : 0; });
  return { total, rows };
}
