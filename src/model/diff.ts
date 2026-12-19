import { sortKeys } from './serialize';
import type { CablePart, Connection, CustomTypeDef, Instance, Line, Setup, Stage } from './types';

export type ChangeKind = 'added' | 'removed' | 'changed';

export interface FieldChange { field: string; before: unknown; after: unknown }

/** Setup-level definitions that can change besides elements and wires. */
export type DefinitionKind = 'custom type' | 'cable' | 'line' | 'stage';

/** A changed definition (custom type, cable type, line, stage). `details` are short English phrases ("port 3 added"). */
export interface DefinitionChange { what: DefinitionKind; id: string; name: string; kind: ChangeKind; details: string[] }

export interface SetupDiff {
  components: Record<string, { kind: ChangeKind; fields?: FieldChange[] }>;
  /** `fields` of a changed wire: cable part, length, notes, and edits to its cable type ('cable definition'). */
  connections: Record<string, { kind: ChangeKind; fields?: FieldChange[] }>;
  /**
   * Edited definitions, keyed `<what>:<id>` (e.g. "custom type:myamp"). Custom types and cable types only when an
   * element or wire uses them (in either version). Absent when there are none.
   */
  definitions?: Record<string, DefinitionChange>;
}

/**
 * Fields that count as a physical change. Position-only moves are layout, not hardware. Setup-level presentation
 * (Setup.tags and the `tags` of elements and wires, Setup.categories colours, Setup.materials wire colours, stage band heights) is not compared at all. Attachments
 * (datasheets) count like notes: documentation of the element. A 50 Ω termination on a port (terminatedPorts) is
 * hardware, like a termination element and its wire.
 */
const COMPONENT_FIELDS: (keyof Instance)[] = ['type', 'part', 'serial', 'stage', 'line', 'flip', 'params', 'portLabels', 'terminatedPorts', 'measured', 'attachments', 'label', 'notes'];

/** Key-order-independent comparison ({a, b} equals {b, a}). */
const same = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a ?? null)) === JSON.stringify(sortKeys(b ?? null));

/** Empty values (false, '', {}, []) count as absent: `flip: false` is the same hardware as no flip. */
const norm = (v: unknown): unknown =>
  v === false || v === '' || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) ? undefined : v;

/**
 * Without empty entries ('' or null values, empty objects), at any depth: `params: { connector: '' }` is no parameter
 * and `cable: {}` no cable data. `false` and 0 inside an object stay (a false parameter can override a true default).
 */
const dropEmpty = (v: unknown): unknown => {
  if (v === '' || v === null) return undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) { const y = dropEmpty(x); if (y !== undefined) out[k] = y; }
  return Object.keys(out).length ? out : undefined;
};

/** A field as compared: terminated ports as a set (sorted, empty = absent); everything else as stored, empty = absent. */
const fieldOf = (c: Instance, f: keyof Instance): unknown =>
  f === 'terminatedPorts' ? (c.terminatedPorts?.length ? [...new Set(c.terminatedPorts)].sort() : undefined) : norm(dropEmpty(c[f]));

/** Catalogue part of an element; edits to it (model, values, vendor data) change every element that uses it. */
const partOfInst = (s: Setup, c: Instance) => (c.part ? s.parts.find((p) => p.id === c.part) : undefined);
/** The differing fields of a part, as short text for before and after ("model X, params {…}"). */
function partDelta(b: Record<string, unknown>, a: Record<string, unknown>): [string, string] {
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !same(norm(b[k]), norm(a[k]))).sort();
  const text = (o: Record<string, unknown>) => keys.map((k) => `${k} ${o[k] === undefined ? '∅' : typeof o[k] === 'object' ? JSON.stringify(sortKeys(o[k])) : String(o[k])}`).join(', ');
  return [text(b), text(a)];
}

const connKey = (c: Connection) => {
  const a = `${c.from.component}.${c.from.port}`;
  const b = `${c.to.component}.${c.to.port}`;
  return a < b ? `${a}~${b}` : `${b}~${a}`; // undirected identity
};
const endsText = (c: Connection) => `${c.from.component}:${c.from.port} – ${c.to.component}:${c.to.port}`;

/** The cable type of a connection (its catalogue entry: material, kind, …), compared as hardware. */
const cablePart = (s: Setup, c: Connection) => (c.cable?.part ? s.cables.find((x) => x.id === c.cable!.part) : undefined);

const show = (v: unknown): string => (v === undefined || v === '' ? '∅' : typeof v === 'object' ? JSON.stringify(sortKeys(v)) : String(v));
const loss = (l: CablePart['lossDbPerMAt']) => (l ? `${l.dB} dB/m at ${l.freqGHz} GHz${l.temperature ? ` (${l.temperature})` : ''}` : '∅');

/** Phrases for the differences between two cable types (material, loss, …). Empty when only unrelated fields differ. */
export function cableDelta(b: CablePart, a: CablePart): string[] {
  const out: string[] = [];
  const f = (label: string, x: unknown, y: unknown) => { if (!same(norm(x), norm(y))) out.push(`${label} ${show(x)} → ${show(y)}`); };
  f('name', b.name, a.name); f('kind', b.kind, a.kind); f('pairs', b.pairs, a.pairs); f('material', b.material, a.material);
  f('diameter (mm)', b.diameterMm, a.diameterMm); f('catalogue loss model', b.catalog, a.catalog);
  if (!same(b.lossDbPerMAt, a.lossDbPerMAt)) out.push(`loss ${loss(b.lossDbPerMAt)} → ${loss(a.lossDbPerMAt)}`);
  f('datasheet URL', b.datasheetUrl, a.datasheetUrl); f('notes', b.notes, a.notes);
  return out;
}

/** Phrases for the differences between two custom type definitions: ports, parameters, flow, simulation model. */
export function typeDelta(b: CustomTypeDef, a: CustomTypeDef): string[] {
  const out: string[] = [];
  if (b.name !== a.name) out.push(`name ${b.name} → ${a.name}`);
  const bp = new Map(b.ports.map((p) => [p.id, p])), ap = new Map(a.ports.map((p) => [p.id, p]));
  for (const id of ap.keys()) if (!bp.has(id)) out.push(`port ${id} added`);
  for (const id of bp.keys()) if (!ap.has(id)) out.push(`port ${id} removed`);
  for (const [id, p] of ap) {
    const o = bp.get(id);
    if (!o) continue;
    if ((o.kind ?? 'rf') !== (p.kind ?? 'rf')) out.push(`port ${id} kind ${o.kind ?? 'rf'} → ${p.kind ?? 'rf'}`);
    if ((o.label ?? '') !== (p.label ?? '')) out.push(`port ${id} name ${show(o.label)} → ${show(p.label)}`);
  }
  if (!same(b.flow, a.flow)) out.push(`flow ${b.flow ? b.flow.join(' → ') : '∅'} → ${a.flow ? a.flow.join(' → ') : '∅'}`);
  const bq = new Map(b.params.map((p) => [p.key, p])), aq = new Map(a.params.map((p) => [p.key, p]));
  for (const k of aq.keys()) if (!bq.has(k)) out.push(`parameter ${k} added`);
  for (const k of bq.keys()) if (!aq.has(k)) out.push(`parameter ${k} removed`);
  for (const [k, p] of aq) {
    const o = bq.get(k);
    if (!o) continue;
    for (const key of ['label', 'unit', 'kind', 'default'] as const) {
      if (!same(norm(o[key]), norm(p[key]))) out.push(`parameter ${k} ${key} ${show(o[key])} → ${show(p[key])}`);
    }
  }
  if (!same(b.sim, a.sim)) out.push(`simulation model ${show(b.sim)} → ${show(a.sim)}`);
  return out;
}

function lineDelta(b: Line, a: Line): string[] {
  const out: string[] = [];
  if (b.label !== a.label) out.push(`label ${b.label} → ${a.label}`);
  if (b.role !== a.role) out.push(`role ${b.role} → ${a.role}`);
  if (!same(norm(b.notes), norm(a.notes))) out.push('notes changed');
  return out;
}

function stageDelta(b: Stage, a: Stage): string[] {
  const out: string[] = [];
  if (b.label !== a.label) out.push(`label ${b.label} → ${a.label}`);
  if (b.temperature !== a.temperature) out.push(`temperature ${b.temperature} → ${a.temperature}`);
  if (b.temperatureK !== a.temperatureK) out.push(`temperature (K) ${show(b.temperatureK)} → ${show(a.temperatureK)}`);
  return out;
}

/** Added / removed / changed entries of one id-keyed list; `delta` gives the phrases of a changed entry (none = unchanged). */
function diffDefs<T extends { id: string }>(
  what: DefinitionKind, bl: T[], al: T[], nameOf: (x: T) => string, delta: (b: T, a: T) => string[], keep: (x: T, side: 'before' | 'after') => boolean,
  out: Record<string, DefinitionChange>,
) {
  const bm = new Map(bl.map((x) => [x.id, x])), am = new Map(al.map((x) => [x.id, x]));
  for (const [id, a] of am) {
    const b = bm.get(id);
    if (!b) { if (keep(a, 'after')) out[`${what}:${id}`] = { what, id, name: nameOf(a), kind: 'added', details: [] }; continue; }
    if (!keep(a, 'after') && !keep(b, 'before')) continue;
    const details = delta(b, a);
    if (details.length) out[`${what}:${id}`] = { what, id, name: nameOf(a), kind: 'changed', details };
  }
  for (const [id, b] of bm) if (!am.has(id) && keep(b, 'before')) out[`${what}:${id}`] = { what, id, name: nameOf(b), kind: 'removed', details: [] };
}

/** Compare two versions of a setup (before → after). Identity is the stable component id. */
export function diffSetups(before: Setup, after: Setup): SetupDiff {
  const out: SetupDiff = { components: {}, connections: {} };
  const bc = new Map(before.components.map((c) => [c.id, c]));
  const ac = new Map(after.components.map((c) => [c.id, c]));
  for (const [id, a] of ac) {
    const b = bc.get(id);
    if (!b) { out.components[id] = { kind: 'added' }; continue; }
    const fields = COMPONENT_FIELDS
      .filter((f) => !same(fieldOf(b, f), fieldOf(a, f)))
      .map((f): FieldChange => ({ field: f, before: b[f], after: a[f] }));
    const bp = partOfInst(before, b), ap = partOfInst(after, a);
    if (b.part === a.part && bp && ap && !same(bp, ap)) {
      const [x, y] = partDelta(bp as unknown as Record<string, unknown>, ap as unknown as Record<string, unknown>);
      if (x || y) fields.push({ field: 'catalogue part', before: x, after: y });
    }
    if (fields.length) out.components[id] = { kind: 'changed', fields };
  }
  for (const id of bc.keys()) if (!ac.has(id)) out.components[id] = { kind: 'removed' };

  // Wires are matched by their ends (a wire deleted and drawn again is the same hardware); a wire that kept its id
  // but got other ends (reconnected by dragging an end) is one changed wire, with the old ends in field "ends".
  const bk = new Map(before.connections.map((c) => [connKey(c), c]));
  const ak = new Map(after.connections.map((c) => [connKey(c), c]));
  const connFields = (b: Connection, c: Connection) => {
    const fields: FieldChange[] = [];
    const field = (name: string, x: unknown, y: unknown) => { if (!same(norm(x), norm(y))) fields.push({ field: name, before: x, after: y }); };
    field('cable part', b.cable?.part, c.cable?.part); field('cable length (m)', b.cable?.lengthM, c.cable?.lengthM); field('cable notes', b.cable?.notes, c.cable?.notes);
    const bp = cablePart(before, b), ap = cablePart(after, c);
    if (b.cable?.part === c.cable?.part && bp && ap && !same(bp, ap)) {
      const d = cableDelta(bp, ap);
      if (d.length) fields.push({ field: 'cable definition', before: bp.id, after: d.join('; ') });
    }
    // Any other difference of the cable data (or its type) still counts as a change, even without a described field.
    return { fields, changed: fields.length > 0 || !same(dropEmpty(b.cable), dropEmpty(c.cable)) || !same(bp, ap) };
  };
  // `pair`: newer wire id → its older wire. First by ends; then a wire no end matched goes to the newer wire with its
  // id (reconnected), even one already matched by ends (deleted wire A, wire B dragged onto A's ports): that one's
  // older wire then counts as removed instead. So a removed wire never shares its id with a wire of the newer setup
  // (the diff is keyed by id). Ends terminate: each older wire moves at most once, onto the newer wire with its own id.
  const pair = new Map<string, Connection>();
  for (const [k, c] of ak) { const b = bk.get(k); if (b) pair.set(c.id, b); }
  const paired = new Set([...pair.values()]);
  const removed = new Map(before.connections.filter((b) => !paired.has(b)).map((b) => [b.id, b]));
  const afterById = new Map(after.connections.map((c) => [c.id, c]));
  const queue = [...removed.values()];
  while (queue.length) {
    const b = queue.shift()!;
    const a = afterById.get(b.id);
    if (!a || pair.get(a.id) === b) continue;
    const was = pair.get(a.id);
    pair.set(a.id, b);
    removed.delete(b.id);
    if (was) { removed.set(was.id, was); queue.push(was); }
  }
  for (const c of after.connections) {
    const b = pair.get(c.id);
    if (!b) { out.connections[c.id] = { kind: 'added' }; continue; }
    if (connKey(b) !== connKey(c)) {
      out.connections[c.id] = { kind: 'changed', fields: [{ field: 'ends', before: endsText(b), after: endsText(c) }, ...connFields(b, c).fields] };
      continue;
    }
    const r = connFields(b, c);
    if (r.changed) out.connections[c.id] = { kind: 'changed', fields: r.fields };
  }
  for (const c of removed.values()) out.connections[c.id] = { kind: 'removed' };

  const defs: Record<string, DefinitionChange> = {};
  const usedTypes = (s: Setup) => new Set(s.components.map((c) => c.type));
  const usedCables = (s: Setup) => new Set(s.connections.map((c) => c.cable?.part).filter(Boolean));
  const ut = { before: usedTypes(before), after: usedTypes(after) }, uc = { before: usedCables(before), after: usedCables(after) };
  diffDefs('custom type', before.customTypes ?? [], after.customTypes ?? [], (t) => t.name, typeDelta, (t, side) => ut[side].has(t.id), defs);
  diffDefs('cable', before.cables, after.cables, (c) => c.name, cableDelta, (c, side) => uc[side].has(c.id), defs);
  diffDefs('line', before.lines, after.lines, (l) => l.label, lineDelta, () => true, defs);
  diffDefs('stage', before.stages, after.stages, (s) => s.label, stageDelta, () => true, defs);
  if (Object.keys(defs).length) out.definitions = defs;
  return out;
}
