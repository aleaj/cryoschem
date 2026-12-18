/**
 * S-parameters between two ports of the diagram (experimental). Every element is an N-port S-matrix
 * (sim/generic.ts), every RF wire a matched 2-port (connector loss + cable loss + electrical length). Blocks are joined
 * port by port with the sub-network growth formulas (as in scikit-rf `connect` / `innerconnect`), per frequency.
 * Assumptions: docs/SIMULATION.md.
 */
import { typePortsOf } from '../model/resolve';
import { terminatedPortIds } from '../model/terminations';
import type { Connection, Instance, PortRef, Setup } from '../model/types';
import { cableLossDbPerM, CABLE_VELOCITY } from './cables';
import { type Complex, abs, add, cplx, div, mul, sub } from './complex';
import { elementModel, GAMMA0, returnLossText, type ElementModel } from './generic';
import { stageTemperatureOf } from './temperature';

/** Insertion loss of every wire (connector pair), dB. */
export const CONNECTION_LOSS_DB = 0.1;

// ── block algebra ───────────────────────────────────────────────────────────

export interface Block { ports: string[]; s: Complex[][] }

/** Connect ports k and l of the same block (removes both). */
export function innerconnect(b: Block, k: number, l: number): Block {
  const S = b.s, n = b.ports.length;
  const one = cplx(1);
  const mkl = sub(one, S[k][l]), mlk = sub(one, S[l][k]);
  const det = sub(mul(mkl, mlk), mul(S[k][k], S[l][l]));
  const keep = [...Array(n).keys()].filter((i) => i !== k && i !== l);
  const s = keep.map((i) => keep.map((j) => {
    const num = add(add(mul(mul(S[k][j], S[i][l]), mlk), mul(mul(S[l][j], S[i][k]), mkl)),
      add(mul(mul(S[k][j], S[l][l]), S[i][k]), mul(mul(S[l][j], S[k][k]), S[i][l])));
    return add(S[i][j], div(num, det));
  }));
  return { ports: keep.map((i) => b.ports[i]), s };
}

/** Terminate port k with reflection coefficient g (removes it). */
export function terminate(b: Block, k: number, g: Complex): Block {
  const S = b.s, n = b.ports.length;
  const d = sub(cplx(1), mul(g, S[k][k]));
  const keep = [...Array(n).keys()].filter((i) => i !== k);
  return {
    ports: keep.map((i) => b.ports[i]),
    s: keep.map((i) => keep.map((j) => add(S[i][j], div(mul(mul(S[i][k], g), S[k][j]), d)))),
  };
}

/** Block-diagonal union of two blocks. */
export function union(a: Block, b: Block): Block {
  const na = a.ports.length, nb = b.ports.length, z = cplx(0);
  const s = Array.from({ length: na + nb }, (_, i) => Array.from({ length: na + nb }, (_, j) =>
    i < na && j < na ? a.s[i][j] : i >= na && j >= na ? b.s[i - na][j - na] : z));
  return { ports: [...a.ports, ...b.ports], s };
}

// ── network description (frequency independent) ───────────────────────────

export interface SimElementRow {
  id: string;
  label: string;
  type: string;
  stage: string;
  model: string;
  source: 'measured' | 'vendor' | 'generic' | 'none';
  notes: string[];
}

export interface SimWireRow { id: string; text: string; notes: string[] }

interface WireDef {
  conn: Connection;
  lengthM?: number;
  /** dB loss of the cable at f (GHz), both halves at their end temperatures; undefined when unknown. */
  cableDb?: (fGHz: number) => number;
  knownPhase: boolean;
}

export interface SimNetwork {
  start: PortRef;
  end: PortRef;
  /** External port names (block port names) for start and end. */
  ext: [string, string];
  models: Map<string, ElementModel>;
  wires: WireDef[];
  /** Block ports to terminate with GAMMA0 (unconnected ports, ends at unmodelled elements). */
  loads: string[];
  /** Pairs of block ports joined directly (element port ↔ wire end), in an order that grows one block. */
  joins: [string, string][];
  elements: SimElementRow[];
  wireRows: SimWireRow[];
  warnings: string[];
}

const portName = (r: PortRef) => `${r.component}.${r.port}`;
const wireEnd = (w: Connection, end: 'a' | 'b') => `w:${w.id}.${end}`;
const rfPortSet = (inst: Instance, s: Setup) => new Set(typePortsOf(inst, s).filter((p) => !p.kind || p.kind === 'rf').map((p) => p.id));

/** Describe the sub-network connected to `start`; throws Error with a readable message when it cannot be built. */
export function buildNetwork(setup: Setup, start: PortRef, end: PortRef): SimNetwork {
  const byId = new Map(setup.components.map((c) => [c.id, c]));
  const name = (id: string) => { const c = byId.get(id); return c?.label ? `${c.label} (${id})` : id; };
  if (!byId.has(start.component) || !byId.has(end.component)) throw new Error('Start or end element not found.');
  if (portName(start) === portName(end)) throw new Error('Start and end are the same port.');
  // RF wires only (both ends RF ports of existing elements).
  const rfCache = new Map<string, Set<string>>();
  const isRf = (r: PortRef) => {
    const c = byId.get(r.component);
    if (!c) return false;
    let s = rfCache.get(c.id);
    if (!s) { s = rfPortSet(c, setup); rfCache.set(c.id, s); }
    return s.has(r.port);
  };
  for (const r of [start, end]) if (!isRf(r)) throw new Error(`${name(r.component)}: port "${r.port}" is not an RF port.`);
  const wires = setup.connections.filter((w) => isRf(w.from) && isRf(w.to));
  const adj = new Map<string, Connection[]>();
  for (const w of wires) for (const e of [w.from.component, w.to.component]) adj.set(e, [...(adj.get(e) ?? []), w]);

  // Connected component from the start element (BFS order: used as join order).
  const seen = new Set([start.component]);
  const order: Connection[] = [];
  const queue = [start.component];
  const wireSeen = new Set<string>();
  while (queue.length) {
    const c = queue.shift()!;
    for (const w of adj.get(c) ?? []) {
      if (wireSeen.has(w.id)) continue;
      wireSeen.add(w.id);
      order.push(w);
      for (const e of [w.from.component, w.to.component]) if (!seen.has(e)) { seen.add(e); queue.push(e); }
    }
  }
  if (!seen.has(end.component)) throw new Error(`No RF connection between ${name(start.component)} and ${name(end.component)}.`);

  const models = new Map<string, ElementModel>();
  const elements: SimElementRow[] = [];
  const warnings: string[] = [];
  for (const id of seen) {
    const inst = byId.get(id)!;
    const m = elementModel(inst, setup);
    const t = inst.type;
    if (m) models.set(id, m);
    elements.push({
      id, label: inst.label ?? '', type: t, stage: inst.stage,
      model: m ? m.label : `not modelled: its wires end in loads (${returnLossText(GAMMA0)})`, source: m ? m.source : 'none', notes: m?.notes ?? [],
    });
  }
  // A selected port is a reference plane between its element and its wire. Either side can be measured: the element
  // side (looking into the element) or the wire side (looking into the wire, e.g. the bottom port of a line terminal
  // or the input of an attenuator when the other port is above it). Take the side that joins start and end
  // (element side first). On an unmodelled element (e.g. a VNA port) only the wire side exists.
  const wireAt = (r: PortRef) => order.find((x) => portName(x.from) === portName(r) || portName(x.to) === portName(r));
  const sides = (r: PortRef): string[] => {
    const w = wireAt(r);
    const out = models.has(r.component) ? [portName(r)] : [];
    if (w) out.push(wireEnd(w, portName(w.from) === portName(r) ? 'a' : 'b'));
    if (!out.length) throw new Error(`${name(r.component)} has no simulation model and no wire on port "${r.port}".`);
    return out;
  };
  const selected = new Set([portName(start), portName(end)]);
  // Block ports joined into one block (ignoring the numbers): union-find over element groups and wires.
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.has(r)) r = parent.get(r)!; return r; };
  const union = (x: string, y: string) => { const rx = find(x), ry = find(y); if (rx !== ry) parent.set(rx, ry); };
  const allPorts: string[] = [];
  for (const [id, m] of models) {
    allPorts.push(...m.ports.map((q) => `${id}.${q}`));
    for (const g of m.groups ?? [m.ports]) for (const q of g.slice(1)) union(`${id}.${g[0]}`, `${id}.${q}`);
  }
  for (const w of order) {
    allPorts.push(wireEnd(w, 'a'), wireEnd(w, 'b'));
    union(wireEnd(w, 'a'), wireEnd(w, 'b'));
    for (const [e, r] of [['a', w.from], ['b', w.to]] as const) if (models.has(r.component) && !selected.has(portName(r))) union(wireEnd(w, e), portName(r));
  }
  const joined = (a: string, b: string): boolean => find(a) === find(b);
  /** Number of block ports on the side of `x`: when start and end are not joined, each end looks into its larger side. */
  const reach = (x: string) => { const r = find(x); return allPorts.filter((p) => find(p) === r).length; };
  const larger = (s: string[]) => s.reduce((a, b) => (reach(b) > reach(a) ? b : a));
  const combos = sides(start).flatMap((a) => sides(end).map((b): [string, string] => [a, b])).filter(([a, b]) => a !== b);
  const ext: [string, string] = combos.find(([a, b]) => joined(a, b)) ?? [larger(sides(start)), larger(sides(end))];
  if (!joined(ext[0], ext[1])) {
    const none = elements.filter((e) => e.source === 'none').map((e) => name(e.id));
    const closed = [...models].filter(([, m]) => m.groups && m.groups.length > 1).map(([id]) => name(id));
    const why = [
      ...(none.length ? [`elements without a simulation model (${none.join(', ')})`] : []),
      ...(closed.length ? [`samples whose ports are not connected inside (${closed.join(', ')}: set "Through connections (simulation)", e.g. L1-R1)`] : []),
    ];
    warnings.unshift(`Start and end are not connected through the simulated network (|S21| = |S12| = 0; S11 and S22 are each side on its own)${why.length ? `: the path would go through ${why.join(' or ')}` : ''}.`);
  }

  const wireDefs: WireDef[] = [];
  const wireRows: SimWireRow[] = [];
  const joins: [string, string][] = [];
  const loads: string[] = [];
  const cables = new Map(setup.cables.map((c) => [c.id, c]));
  const tempOf = (compId: string) => stageTemperatureOf(setup, byId.get(compId)!.stage);
  for (const w of order) {
    const L = w.cable?.lengthM;
    const part = w.cable?.part ? cables.get(w.cable.part) : undefined;
    const notes: string[] = [];
    let cableDb: WireDef['cableDb'];
    if (part && L !== undefined && L > 0) {
      const tA = tempOf(w.from.component), tB = tempOf(w.to.component);
      if (tA === undefined || tB === undefined) notes.push('stage temperature unknown: cable loss at 300 K');
      const probe = cableLossDbPerM(part, 1, 300);
      if (!probe) notes.push(`no loss data for cable "${part.name}": only the connector loss is counted`);
      else cableDb = (f) => (L / 2) * ((cableLossDbPerM(part, f, tA ?? 300)?.dB ?? 0) + (cableLossDbPerM(part, f, tB ?? 300)?.dB ?? 0));
      if (probe) notes.push(probe.how);
    } else if (part) notes.push('cable length not set: cable loss and phase not counted');
    wireDefs.push({ conn: w, lengthM: L, cableDb, knownPhase: L !== undefined && L > 0 });
    wireRows.push({
      id: w.id,
      text: `${name(w.from.component)}.${w.from.port} – ${name(w.to.component)}.${w.to.port}: ${CONNECTION_LOSS_DB} dB connectors${part ? ` + ${part.name}${L ? `, ${L} m` : ''}` : ''}`,
      notes,
    });
    for (const [end, r] of [['a', w.from], ['b', w.to]] as const) {
      const we = wireEnd(w, end), pn = portName(r);
      if (selected.has(pn)) {
        // Reference plane here: the side not measured is terminated.
        if (!ext.includes(we)) loads.push(we);
        if (models.has(r.component) && !ext.includes(pn)) loads.push(pn);
      } else if (models.has(r.component)) joins.push([we, pn]);
      else loads.push(we);
    }
  }
  // Element ports without a wire (and not selected): matched loads (Γ0). A port with a 50 Ω termination on it
  // (Instance.terminatedPorts) is loaded the same way, as a `termination` element would load it (its model is
  // Γ0 too; the connector loss of the wire to it is left out). Listed in the element's notes.
  const wired = new Set(order.flatMap((w) => [portName(w.from), portName(w.to)]));
  for (const [id, m] of models) {
    const term = terminatedPortIds(byId.get(id)!, setup);
    for (const p of m.ports) {
      const pn = `${id}.${p}`;
      if (!wired.has(pn) && !ext.includes(pn)) loads.push(pn);
    }
    const on = m.ports.filter((p) => term.has(p));
    const row = elements.find((e) => e.id === id);
    if (on.length && row) {
      row.notes = [...row.notes, `50 Ω termination on port${on.length > 1 ? 's' : ''} ${on.join(', ')}: load like a termination element (${returnLossText(GAMMA0)})`];
    }
  }
  const noLength = wireDefs.filter((w) => !w.knownPhase).length;
  if (noLength) warnings.push(`${noLength === wireDefs.length ? 'No wire has a' : `${noLength} of ${wireDefs.length} wires have no`} cable length: taken as 0 length (any reflections from data, open ports or filters add in phase, the worst case). Turn on the ripple band for random phases instead.`);
  const unmodelled = elements.filter((e) => e.source === 'none');
  if (unmodelled.length) warnings.push(`Not modelled (treated as matched loads): ${unmodelled.map((e) => name(e.id)).join(', ')}.`);
  return { start, end, ext, models, wires: wireDefs, loads, joins, elements, wireRows, warnings };
}

// ── solve ─────────────────────────────────────────────────────────────────

/** 2×2 S-matrix [start, end] at f; `phase(i)` gives the extra phase (rad) of wire i (ripple draws). */
export function solveAt(net: SimNetwork, fHz: number, phase?: (wireIndex: number) => number): Complex[][] {
  const blocks = new Map<string, Block>(); // port name → block containing it
  const put = (b: Block) => { for (const p of b.ports) blocks.set(p, b); };
  for (const [id, m] of net.models) put({ ports: m.ports.map((p) => `${id}.${p}`), s: m.at(fHz) });
  net.wires.forEach((w, i) => {
    const lossDb = CONNECTION_LOSS_DB + (w.cableDb?.(fHz / 1e9) ?? 0);
    const mag = 10 ** (-lossDb / 20);
    const ph = w.knownPhase ? -(2 * Math.PI * fHz * w.lengthM!) / CABLE_VELOCITY : phase ? phase(i) : 0;
    const t = { re: mag * Math.cos(ph), im: mag * Math.sin(ph) };
    put({ ports: [wireEnd(w.conn, 'a'), wireEnd(w.conn, 'b')], s: [[cplx(0), t], [t, cplx(0)]] });
  });
  const g0 = cplx(GAMMA0);
  for (const p of net.loads) {
    const b = blocks.get(p);
    if (!b) continue;
    const nb = terminate(b, b.ports.indexOf(p), g0);
    blocks.delete(p);
    put(nb);
  }
  for (const [p, q] of net.joins) {
    const bp = blocks.get(p), bq = blocks.get(q);
    if (!bp || !bq) continue;
    const u = bp === bq ? bp : union(bp, bq);
    const nb = innerconnect(u, u.ports.indexOf(p), u.ports.indexOf(q));
    blocks.delete(p); blocks.delete(q);
    put(nb);
  }
  // Reflection at a port of its block, every other port of the block terminated (none should be left).
  const reduce = (blk: Block | undefined, keep: string[]): Block | undefined => {
    if (!blk) return undefined;
    let r = blk;
    for (const p of [...r.ports]) if (!keep.includes(p)) r = terminate(r, r.ports.indexOf(p), g0);
    return r;
  };
  const b0 = blocks.get(net.ext[0]), b1 = blocks.get(net.ext[1]);
  if (b0 && b0 === b1) {
    const r = reduce(b0, net.ext)!;
    const i0 = r.ports.indexOf(net.ext[0]), i1 = r.ports.indexOf(net.ext[1]);
    return [[r.s[i0][i0], r.s[i0][i1]], [r.s[i1][i0], r.s[i1][i1]]];
  }
  // Not connected (e.g. through an open sample): no transmission; each side reflects on its own.
  const r0 = reduce(b0, [net.ext[0]]), r1 = reduce(b1, [net.ext[1]]);
  return [[r0 ? r0.s[0][0] : cplx(0), cplx(0)], [cplx(0), r1 ? r1.s[0][0] : cplx(0)]];
}

export interface SimResult {
  freqHz: number[];
  /** s[k] = 2×2 [start, end] at freqHz[k]. */
  s: Complex[][][];
  /**
   * |S_ij| in dB per key "11", "21", "12", "22": with wires of unknown length the power average over random phases of
   * those wires (the expected value), else the single solution.
   */
  mag: Record<string, number[]>;
  /** Ripple band: min/max |S_ij| (dB) over the random phases and the zero-length solution. */
  band?: Record<string, { min: number[]; max: number[] }>;
  draws: number;
}

/** Deterministic pseudo-random numbers (mulberry32). */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const KEYS = ['11', '21', '12', '22'] as const;
const dB = (c: Complex) => 20 * Math.log10(Math.max(abs(c), 1e-15));

/**
 * Sweep; `draws` > 0 adds the ripple band. Yields to the caller every `chunk` points (await) so the UI stays
 * responsive; `onProgress` gets 0…1.
 */
export async function sweep(net: SimNetwork, freqHz: number[], draws: number, onProgress?: (x: number) => void, chunk = 50): Promise<SimResult> {
  const unknown = net.wires.map((w, i) => (w.knownPhase ? -1 : i)).filter((i) => i >= 0);
  const doBand = draws > 0 && unknown.length > 0;
  const rand = rng(12345);
  const phases = doBand ? Array.from({ length: draws }, () => net.wires.map(() => 2 * Math.PI * rand())) : [];
  const s: Complex[][][] = [];
  const band = doBand ? Object.fromEntries(KEYS.map((k) => [k, { min: [] as number[], max: [] as number[] }])) : undefined;
  const mag: Record<string, number[]> = Object.fromEntries(KEYS.map((k) => [k, [] as number[]]));
  const four = (m: Complex[][]) => [m[0][0], m[1][0], m[0][1], m[1][1]];
  for (let k = 0; k < freqHz.length; k++) {
    const f = freqHz[k];
    const nominal = solveAt(net, f);
    s.push(nominal);
    if (band) {
      const v0 = four(nominal).map(dB);
      const lo = [...v0], hi = [...v0], pow = [0, 0, 0, 0];
      for (const ph of phases) {
        const m = four(solveAt(net, f, (i) => ph[i]));
        m.forEach((x, i) => { const d = dB(x); lo[i] = Math.min(lo[i], d); hi[i] = Math.max(hi[i], d); pow[i] += abs(x) ** 2; });
      }
      KEYS.forEach((key, i) => { band[key].min.push(lo[i]); band[key].max.push(hi[i]); mag[key].push(10 * Math.log10(Math.max(pow[i] / phases.length, 1e-30))); });
    } else four(nominal).forEach((x, i) => mag[KEYS[i]].push(dB(x)));
    if (k % chunk === chunk - 1) { onProgress?.((k + 1) / freqHz.length); await new Promise((r) => setTimeout(r, 0)); }
  }
  onProgress?.(1);
  return { freqHz, s, mag, band, draws: doBand ? draws : 0 };
}

/** Linear frequency grid. */
export function linGrid(f0: number, f1: number, n: number): number[] {
  if (n < 2) return [f0];
  return Array.from({ length: n }, (_, i) => f0 + ((f1 - f0) * i) / (n - 1));
}

/** "0.1 MHz", "20 GHz", "500k", "6e9" → Hz; undefined if not readable. */
export function parseFrequency(text: string): number | undefined {
  const m = /^\s*([0-9]*\.?[0-9]+(?:e[+-]?\d+)?)\s*(hz|khz|k|mhz|m|ghz|g)?\s*$/i.exec(text);
  if (!m) return undefined;
  const v = Number(m[1]);
  const u = (m[2] ?? 'hz').toLowerCase();
  const mult = u.startsWith('g') ? 1e9 : u.startsWith('m') ? 1e6 : u.startsWith('k') ? 1e3 : 1;
  return v * mult;
}
