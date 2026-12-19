/**
 * S-matrix model of one element for the simulation: measured data (unit) > vendor data (part) > generic model by type.
 * Generic models and their assumptions are listed in docs/SIMULATION.md; keep the two in sync.
 * Only RF ports take part (DC pins and buses are not simulated).
 */
import { typeOf } from '../library/registry';
import { dataPortOrder, effectiveParams, partOf, rfPortsOf } from '../model/resolve';
import type { Instance, Setup } from '../model/types';
import { type Complex, cplx } from './complex';
import { loadFile } from './models';
import { sAt } from './network';
import type { Network } from './touchstone';

/**
 * Default reflection coefficient of every port of a generic model and of the loads on unconnected ports: 0, i.e.
 * matched (no impedance mismatch assumed). Reflections come only from data (Touchstone), parameters (e.g. return loss
 * of an isolator), open sample ports and filter stop bands.
 */
export const GAMMA0 = 0;
/** Return loss text of a reflection coefficient, e.g. "matched" or "−20 dB return loss". */
export const returnLossText = (gamma: number) => (gamma > 0 ? `${round1(20 * Math.log10(gamma))} dB return loss` : 'matched');
/** Transmission of a nominally lossless element with |S_ii| = GAMMA0 (keeps it passive: |S11|² + |S21|² = 1). */
const T0 = Math.sqrt(1 - GAMMA0 * GAMMA0);
export const SWITCH_OFF_DB = -60;
export const AMP_REVERSE_DB = -40;
export const ISOLATION_DB = -20;
export const COUPLER_DIRECTIVITY_DB = 20;
export const ECCOSORB_DB = 0.1;
/** Generic filters: 0 dB in the pass band, this in the stop band (ideal brick wall). */
export const FILTER_STOP_DB = -60;

export interface ElementModel {
  /** RF port ids, in matrix order. */
  ports: string[];
  source: 'measured' | 'vendor' | 'generic';
  /** Short description, e.g. "generic: attenuator −20 dB". */
  label: string;
  /** Assumptions and warnings specific to this element. */
  notes: string[];
  /** Amplifying (gain > 0 dB): not a passive element for the line temperature. */
  active?: boolean;
  /** S-matrix at f (Hz). */
  at(fHz: number): Complex[][];
  /**
   * Ports that are connected inside the element, as groups (for path finding). Omitted: all ports are connected.
   * A sample with no through connections has one group per port.
   */
  groups?: string[][];
}

const ZERO = cplx(0);
const db = (x: number) => 10 ** (x / 20);
const matrix = (n: number, diag = GAMMA0): Complex[][] =>
  Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? cplx(diag) : ZERO)));

const num = (v: unknown): number | undefined =>
  v === undefined || v === '' || v === null || !Number.isFinite(Number(v)) ? undefined : Number(v);

/**
 * dB value tapered outside the band [fMin, fMax] (GHz): full value inside, linear in log-frequency down to 0 dB one
 * octave outside (docs/SIMULATION.md). Without a band: the full value everywhere.
 */
export function bandTaper(valueDb: number, fHz: number, fMinGHz?: number, fMaxGHz?: number): number {
  const f = fHz / 1e9;
  let oct = 0;
  if (fMinGHz !== undefined && f < fMinGHz) oct = Math.log2(fMinGHz / Math.max(f, 1e-12));
  else if (fMaxGHz !== undefined && f > fMaxGHz) oct = Math.log2(f / fMaxGHz);
  return valueDb * Math.max(0, 1 - oct);
}

/**
 * Ideal (brick-wall) filter: in the pass band matched like every element (|S11| = GAMMA0, |S21| = T0); in the stop band
 * |S21| = FILTER_STOP_DB and the rest is reflected (|S11| = √(1 − |S21|²)), as for a reactive filter. Phase 0.
 */
function brickWall(pass: boolean): Complex[][] {
  const t = pass ? T0 : db(FILTER_STOP_DB);
  const r = cplx(pass ? GAMMA0 : Math.sqrt(1 - t * t));
  return twoPort(r, cplx(t), cplx(t), r);
}

function twoPort(s11: Complex, s21: Complex, s12: Complex, s22: Complex): Complex[][] {
  return [[s11, s12], [s21, s22]];
}

/**
 * "L1-R1, 2-3" → port pairs (each port in at most one pair). Unknown ports and reused ports are reported, not used.
 */
export function parseThrough(text: string, ports: string[]): { pairs: [string, string][]; errors: string[] } {
  const pairs: [string, string][] = [], errors: string[] = [], used = new Set<string>();
  for (const item of text.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\S+?)\s*(?:-|–|↔|<->|to)\s*(\S+)$/.exec(item);
    const find = (q: string) => ports.find((x) => x.toLowerCase() === q.toLowerCase());
    const a = m && find(m[1]), b = m && find(m[2]);
    if (!m) errors.push(`through connection "${item}" not understood (write e.g. L1-R1)`);
    else if (!a || !b) errors.push(`through connection "${item}": no RF port ${!a ? m[1] : m[2]} (ports: ${ports.join(', ')})`);
    else if (a === b || used.has(a) || used.has(b)) errors.push(`through connection "${item}" ignored: a port can be in one connection only`);
    else { pairs.push([a, b]); used.add(a); used.add(b); }
  }
  return { pairs, errors };
}

/**
 * In-band figures of a circulator / isolator from its parameters (positive dB), else the assumed generic values:
 * insertion loss 0 dB, isolation −ISOLATION_DB per junction, port reflection GAMMA0 (rl in dB, Infinity = matched).
 */
function nonRecip(p: Record<string, unknown>, junctions: number): { il: number; iso: number; rl: number; notes: string[] } {
  const il = num(p.insertionLossDb), iso = num(p.isolationDb), rl = num(p.returnLossDb);
  const notes = [
    ...(il === undefined ? ['insertion loss not set: 0 dB assumed'] : []),
    ...(iso === undefined ? [`isolation not set: ${-ISOLATION_DB * junctions} dB assumed`] : []),
    ...(rl === undefined ? [`return loss not set: ${GAMMA0 > 0 ? `${round1(-20 * Math.log10(GAMMA0))} dB` : 'matched'} assumed`] : []),
  ];
  return { il: Math.max(0, il ?? 0), iso: Math.max(0, iso ?? -ISOLATION_DB * junctions), rl: Math.max(0.01, rl ?? (GAMMA0 > 0 ? -20 * Math.log10(GAMMA0) : Infinity)), notes };
}
const round1 = (v: number) => Math.round(v * 10) / 10;
/** "0 dB" or "−0.2 dB" (never "−0 dB"). */
const lossText = (db: number) => (db > 0 ? `−${db} dB` : '0 dB');

/** Amplifying element: its type's simulation model is an amplifier (also when the gain parameter is blank). */
function isAmplifier(inst: Instance, setup: Setup, rfPorts: string[]): boolean | undefined {
  return genericModel(inst, setup, rfPorts)?.active || typeOf(inst.type, setup)?.sim.kind === 'amplifier' || undefined;
}

/** Generic model by component type; undefined when the type has none (or a required parameter is blank). */
function genericModel(inst: Instance, setup: Setup, rfPorts: string[]): ElementModel | undefined {
  const t = typeOf(inst.type, setup);
  if (!t) return undefined;
  const p = effectiveParams(inst, setup);
  const fMin = num(p.fMinGHz), fMax = num(p.fMaxGHz);
  const band = fMin !== undefined || fMax !== undefined;
  const bandNote = band ? `outside ${fMin ?? '…'}–${fMax ?? '…'} GHz isolation/gain taper to 0 dB within one octave (assumed)` : 'no band set: same values at all frequencies';
  const flow = t.flow;
  const idx = (id: string) => rfPorts.indexOf(id);
  const base = { source: 'generic' as const, ports: rfPorts };

  // Flat matched 2-port along flow (or the first two RF ports), reverse = forward unless given.
  const flat2 = (label: string, fwdDb: (f: number) => number, revDb: (f: number) => number, notes: string[], active = false, gamma = GAMMA0): ElementModel | undefined => {
    const [a, b] = flow && idx(flow[0]) >= 0 && idx(flow[1]) >= 0 ? [idx(flow[0]), idx(flow[1])] : [0, 1];
    if (rfPorts.length < 2) return undefined;
    return {
      ...base, label: `generic: ${label}`, notes, active,
      at: (f) => {
        const m = matrix(rfPorts.length, gamma);
        const t0 = Math.sqrt(1 - gamma * gamma);
        m[b][a] = cplx(db(fwdDb(f)) * (active ? 1 : t0));
        m[a][b] = cplx(db(revDb(f)) * (active ? 1 : t0));
        return m;
      },
    };
  };

  switch (t.id) {
    case 'terminal': case 'dcblock':
      return flat2('thru 0 dB', () => 0, () => 0, []);
    case 'attenuator': case 'varatt': {
      const a = num(p.attenuationDb);
      if (a === undefined) return undefined;
      return flat2(`attenuator −${a} dB, flat`, () => -a, () => -a, []);
    }
    case 'eccosorb':
      return flat2(`Eccosorb −${ECCOSORB_DB} dB, flat (placeholder)`, () => -ECCOSORB_DB, () => -ECCOSORB_DB, ['loss is a placeholder (0.1 dB at all frequencies)']);
    case 'isolator': case 'isolator2': {
      const nr = nonRecip(p, t.id === 'isolator2' ? 2 : 1);
      return flat2(`isolator ${lossText(nr.il)} / −${nr.iso} dB reverse, ${Number.isFinite(nr.rl) ? `|S11| −${nr.rl} dB` : 'matched'}`, () => -nr.il, (f) => bandTaper(-nr.iso, f, fMin, fMax), [bandNote, ...nr.notes], false, db(-nr.rl));
    }
    case 'hemt': case 'rtamp': case 'paramp': {
      const g = num(p.gainDb);
      if (g === undefined) return undefined;
      return flat2(`amplifier ${g} dB, reverse ${AMP_REVERSE_DB} dB`, (f) => bandTaper(g, f, fMin, fMax),
        (f) => bandTaper(AMP_REVERSE_DB, f, fMin, fMax), [bandNote, ...(t.id === 'paramp' ? ['pump port not modelled (matched load)'] : [])], true);
    }
    case 'lowpass': {
      const fc = num(p.cutoffGHz);
      if (fc === undefined) return undefined;
      return {
        ...base, label: `generic: low-pass, 0 dB below ${fc} GHz, ${FILTER_STOP_DB} dB above`, notes: ['ideal brick-wall filter (assumed); stop band reflective'],
        at: (f) => brickWall(f / 1e9 <= fc),
      };
    }
    case 'bandpass': {
      if (fMin === undefined || fMax === undefined || !(fMax > fMin)) return undefined;
      return {
        ...base, label: `generic: band-pass, 0 dB in ${fMin}–${fMax} GHz, ${FILTER_STOP_DB} dB outside`, notes: ['ideal brick-wall filter (assumed); stop band reflective'],
        at: (f) => brickWall(f / 1e9 >= fMin && f / 1e9 <= fMax),
      };
    }
    case 'circulator': {
      // Circulation 1 → 2 → 3 → 1 (port ids; the symbol's arrow follows them, also when flipped).
      const order = ['1', '2', '3'].map(idx);
      if (order.some((i) => i < 0)) return undefined;
      const nr = nonRecip(p, 1);
      const g0 = db(-nr.rl);
      return {
        ...base, label: `generic: circulator 1→2→3→1, ${lossText(nr.il)} / −${nr.iso} dB isolation, ${Number.isFinite(nr.rl) ? `|S11| −${nr.rl} dB` : 'matched'}`, notes: [bandNote, ...nr.notes, 'kept passive: where isolation tapers, transmission is reduced so no port gives out more power than goes in'],
        at: (f) => {
          const m = matrix(rfPorts.length, g0);
          // Passive: per input port |S11|² + |fwd|² + |rev|² ≤ 1. Scale fwd and rev down together when needed (in band by
          // 0.04 dB; out of band, where the isolation tapers to 0 dB, towards a −3 dB / −3 dB junction).
          const t0 = Math.sqrt(1 - g0 * g0);
          let fwd = db(-nr.il) * t0, rev = db(bandTaper(-nr.iso, f, fMin, fMax)) * t0;
          const k = Math.sqrt((1 - g0 * g0) / (fwd * fwd + rev * rev));
          if (k < 1) { fwd *= k; rev *= k; }
          for (let j = 0; j < 3; j++) {
            const a = order[j], b = order[(j + 1) % 3];
            m[b][a] = cplx(fwd);  // a → b
            m[a][b] = cplx(rev);  // b → a
          }
          return m;
        },
      };
    }
    case 'coupler': {
      // Coupling as a positive number of dB; "−20" (as often written) means the same 20 dB.
      const C0 = num(p.couplingDb);
      if (C0 === undefined) return undefined;
      const C = Math.abs(C0);
      const [iIn, iOut, iCpl, iIso] = ['in', 'out', 'cpl', 'iso'].map(idx);
      if ([iIn, iOut, iCpl, iIso].some((i) => i < 0)) return undefined;
      // Passive: |S11|² + through² + coupled² + leak² ≤ 1 per port (scaled down together, by ≈ 0.04 dB).
      let c = db(-C), tr = Math.sqrt(1 - c * c), leak = c * db(-COUPLER_DIRECTIVITY_DB);
      const k = Math.min(1, Math.sqrt((1 - GAMMA0 * GAMMA0) / (tr * tr + c * c + leak * leak)));
      c *= k; tr *= k; leak *= k;
      return {
        ...base, label: `generic: coupler −${C} dB, directivity ${COUPLER_DIRECTIVITY_DB} dB`, notes: [],
        at: () => {
          const m = matrix(rfPorts.length);
          const set = (i: number, j: number, v: Complex) => { m[i][j] = v; m[j][i] = v; };
          set(iIn, iOut, cplx(tr)); set(iCpl, iIso, cplx(tr));
          set(iIn, iCpl, cplx(0, c)); set(iOut, iIso, cplx(0, c));
          set(iIn, iIso, cplx(0, leak)); set(iOut, iCpl, cplx(0, leak));
          return m;
        },
      };
    }
    case 'device': {
      // Sample: every port open (fully reflective, Γ = +1) unless joined in pairs by "simThrough" (ideal thru, matched
      // like every element). The real chip response comes from a measured or simulated Touchstone file, when attached.
      const { pairs, errors } = parseThrough(String(p.simThrough ?? ''), rfPorts);
      const paired = new Set(pairs.flat());
      return {
        ...base,
        label: `generic: sample, ${pairs.length ? `through ${pairs.map(([a, b]) => `${a}–${b}`).join(', ')}, other ports open` : 'all ports open (reflective)'}`,
        notes: [
          ...(pairs.length ? [`through connections ideal (0 dB, ${returnLossText(GAMMA0)})`] : ['no through connections set (parameter "Through connections")']),
          ...errors,
        ],
        groups: [...pairs, ...rfPorts.filter((x) => !paired.has(x)).map((x) => [x])],
        at: () => {
          const m = matrix(rfPorts.length, 1);
          for (const [a, b] of pairs) {
            const i = idx(a), j = idx(b);
            m[i][i] = cplx(GAMMA0); m[j][j] = cplx(GAMMA0);
            m[i][j] = cplx(T0); m[j][i] = cplx(T0);
          }
          return m;
        },
      };
    }
    case 'switch': {
      const sel = num(p.selected);
      const iCom = idx('com'), iSel = sel === undefined ? -1 : idx(String(Math.round(sel)));
      if (iCom < 0) return undefined;
      return {
        ...base, label: `generic: switch, com → ${iSel >= 0 ? `throw ${Math.round(sel!)}` : 'none'}; others ${SWITCH_OFF_DB} dB`,
        notes: iSel >= 0 ? [] : ['no throw selected: all throws open'],
        at: () => {
          const m = matrix(rfPorts.length);
          const off = cplx(db(SWITCH_OFF_DB));
          for (let i = 0; i < rfPorts.length; i++) for (let j = 0; j < rfPorts.length; j++) if (i !== j) m[i][j] = off;
          if (iSel >= 0) { m[iCom][iSel] = cplx(T0); m[iSel][iCom] = cplx(T0); }
          return m;
        },
      };
    }
    case 'biastee': {
      const a = idx('rf'), b = idx('rfdc');
      if (a < 0 || b < 0) return undefined;
      return {
        ...base, label: 'generic: bias tee, rf ↔ rfdc 0 dB, dc port isolated', notes: [],
        at: () => { const m = matrix(rfPorts.length); m[a][b] = cplx(T0); m[b][a] = cplx(T0); return m; },
      };
    }
    case 'rfthermometer':
      return { ...base, label: `generic: heated 50 Ω load, ${returnLossText(GAMMA0)}`,
        notes: ['load temperature not used by the simulation'], at: () => matrix(rfPorts.length) };
    case 'termination':
      return { ...base, label: `generic: 50 Ω load, ${returnLossText(GAMMA0)}`, notes: [], at: () => matrix(rfPorts.length) };
  }
  // Custom types: their declared simple model.
  switch (t.sim.kind) {
    case 'attenuator': { const a = num(p[t.sim.param]); return a === undefined ? undefined : flat2(`attenuator −${a} dB`, () => -a, () => -a, []); }
    case 'amplifier': { const g = num(p[t.sim.gainParam]); return g === undefined ? undefined : flat2(`amplifier ${g} dB`, () => g, () => AMP_REVERSE_DB, [], true); }
    case 'thru': return flat2('thru 0 dB', () => 0, () => 0, []);
    case 'termination': return { ...base, label: 'generic: load', notes: [], at: () => matrix(rfPorts.length) };
  }
  return undefined;
}

/** Model from Touchstone data: ports mapped by flow (2-port) or type port order; extra RF ports matched loads. */
function dataModel(inst: Instance, setup: Setup, rfPorts: string[], net: Network, source: 'measured' | 'vendor', what: string): ElementModel {
  const order = dataPortOrder(inst, setup, net.nPorts);
  const map = order.map((id) => rfPorts.indexOf(id));
  const f0 = net.freqHz[0], f1 = net.freqHz[net.freqHz.length - 1];
  const notes = [`data ${(f0 / 1e9).toPrecision(3)}–${(f1 / 1e9).toPrecision(3)} GHz; held constant outside`];
  if (net.portRefs) notes.push(`per-port references ${net.portRefs.join(' / ')} Ω in the file; renormalised to ${net.z0} Ω`);
  else if (net.z0 !== 50) notes.push(`data referred to ${net.z0} Ω, used as if 50 Ω (not renormalised)`);
  if (rfPorts.length > net.nPorts) notes.push(`ports ${rfPorts.filter((_, i) => !map.includes(i)).join(', ')} not in the data (matched loads)`);
  return {
    ports: rfPorts, source, label: `${source}: ${what}`, notes,
    active: false,
    at: (f) => {
      const s = sAt(net, f);
      const m = matrix(rfPorts.length);
      map.forEach((i, a) => { if (i < 0) return; map.forEach((j, b) => { if (j >= 0) m[i][j] = s[a][b]; }); });
      return m;
    },
  };
}

/** RF port ids of an element (DC pins and buses excluded); defined in model/resolve.ts. */
export { rfPortsOf };

/** Best available model of an element, or undefined (not simulated). */
export function elementModel(inst: Instance, setup: Setup): ElementModel | undefined {
  const rf = rfPortsOf(inst, setup);
  if (!rf.length) return undefined;
  if (inst.measured?.file) {
    const r = loadFile(setup, inst.measured.file);
    if (!('error' in r)) {
      const m = dataModel(inst, setup, rf, r, 'measured', `${inst.measured.file}${inst.measured.temperature ? ` @ ${inst.measured.temperature}` : ''}`);
      return { ...m, active: isAmplifier(inst, setup, rf) };
    }
  }
  const part = partOf(inst, setup);
  if (part?.touchstone) {
    const r = loadFile(setup, part.touchstone);
    if (!('error' in r)) {
      const m = dataModel(inst, setup, rf, r, 'vendor', part.touchstone);
      return { ...m, active: isAmplifier(inst, setup, rf) };
    }
  }
  return genericModel(inst, setup, rf);
}
