/**
 * Legend and parts-table (BOM) data for the exporter, derived from the Setup only.
 */
import { allTypes, typeOf } from '../library/registry';
import { partOf, summary, wireStyle } from '../model/resolve';
import type { ComponentType, Setup } from '../model/types';

export interface LegendEntry {
  typeId: string;
  /** Full type name, e.g. "Circulator (3-port)". */
  name: string;
  /** Name without parenthetical remarks, e.g. "Circulator". */
  shortName: string;
  count: number;
  type: ComponentType;
}

export const shortTypeName = (name: string) => name.replace(/\s*\([^)]*\)/g, '').replace(/\s{2,}/g, ' ').trim() || name;

/** One entry per component type used in the setup, in palette order (built-ins, then custom types). Unknown types are skipped. */
export function legendEntries(setup: Setup): LegendEntry[] {
  const counts = new Map<string, number>();
  for (const c of setup.components) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  return allTypes(setup)
    .filter((t) => counts.has(t.id))
    .map((t) => ({ typeId: t.id, name: t.name, shortName: shortTypeName(t.name), count: counts.get(t.id)!, type: t }));
}

/** True if any connection is drawn as a DC loom (bus). */
export function hasBusWires(setup: Setup): boolean {
  return setup.connections.some((c) => wireStyle(c, setup).bus);
}

export interface BomRow {
  /** Part id, or "" for elements without a catalogue part. */
  part: string;
  /** "Manufacturer model", or "generic · <summary>" for elements without a part. */
  model: string;
  type: string;
  count: number;
  serials: string[];
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Parts table: one row per catalogue part used, then one row per (type, summary) of elements without a part.
 * Rows are sorted by type (palette order), then by model text, so the table is stable.
 */
export function bomRows(setup: Setup): BomRow[] {
  const typeOrder = new Map(allTypes(setup).map((t, i) => [t.id, i]));
  const rows = new Map<string, BomRow & { typeId: string }>();
  for (const c of setup.components) {
    const part = partOf(c, setup);
    const tName = typeOf(c.type, setup)?.name ?? c.type;
    let key: string, row: Omit<BomRow, 'count' | 'serials'>;
    if (part) {
      key = `p:${part.id}`;
      row = { part: part.id, model: part.manufacturer ? `${part.manufacturer} ${part.model}` : part.model, type: tName };
    } else {
      const s = summary(c, setup);
      key = `g:${c.type}|${s}`;
      row = { part: '', model: s ? `generic · ${s}` : 'generic', type: tName };
    }
    let r = rows.get(key);
    if (!r) { r = { ...row, count: 0, serials: [], typeId: c.type }; rows.set(key, r); }
    r.count++;
    if (c.serial) r.serials.push(c.serial);
  }
  return [...rows.values()]
    .sort((a, b) => (typeOrder.get(a.typeId) ?? 1e9) - (typeOrder.get(b.typeId) ?? 1e9) || cmp(a.part === '' ? '1' : '0', b.part === '' ? '1' : '0') || cmp(a.model, b.model))
    .map(({ typeId: _t, serials, ...r }) => ({ ...r, serials: [...serials].sort(cmp) }));
}

export interface CableRow { name: string; connections: number; totalLengthM?: number }

/** Cable types used on connections, with number of connections and total length (where lengths are given). */
export function cableRows(setup: Setup): CableRow[] {
  const out = new Map<string, CableRow>();
  for (const w of setup.connections) {
    const id = w.cable?.part;
    if (!id) continue;
    const cab = setup.cables.find((c) => c.id === id);
    const name = cab?.name ?? id;
    let r = out.get(id);
    if (!r) { r = { name, connections: 0 }; out.set(id, r); }
    r.connections++;
    if (w.cable?.lengthM !== undefined && Number.isFinite(w.cable.lengthM)) r.totalLengthM = (r.totalLengthM ?? 0) + w.cable.lengthM;
  }
  return [...out.values()].sort((a, b) => cmp(a.name, b.name));
}
