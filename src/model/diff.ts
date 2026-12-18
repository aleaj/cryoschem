import { sortKeys } from './serialize';
import type { Connection, Instance, Setup } from './types';

export type ChangeKind = 'added' | 'removed' | 'changed';

export interface FieldChange { field: string; before: unknown; after: unknown }

export interface SetupDiff {
  components: Record<string, { kind: ChangeKind; fields?: FieldChange[] }>;
  connections: Record<string, { kind: ChangeKind }>;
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

/** A field as compared: terminated ports as a set (sorted, empty = absent); everything else as stored. */
const fieldOf = (c: Instance, f: keyof Instance): unknown =>
  f === 'terminatedPorts' ? (c.terminatedPorts?.length ? [...new Set(c.terminatedPorts)].sort() : undefined) : norm(c[f]);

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

/** The cable type of a connection (its catalogue entry: material, kind, …), compared as hardware. */
const cablePart = (s: Setup, c: Connection) => (c.cable?.part ? s.cables.find((x) => x.id === c.cable!.part) : undefined);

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

  const bk = new Map(before.connections.map((c) => [connKey(c), c]));
  const ak = new Map(after.connections.map((c) => [connKey(c), c]));
  for (const [k, c] of ak) {
    const b = bk.get(k);
    if (!b) out.connections[c.id] = { kind: 'added' };
    else if (!same(b.cable, c.cable) || !same(cablePart(before, b), cablePart(after, c))) out.connections[c.id] = { kind: 'changed' };
  }
  for (const [k, c] of bk) if (!ak.has(k)) out.connections[c.id] = { kind: 'removed' };
  return out;
}
