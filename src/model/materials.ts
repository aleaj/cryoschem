/**
 * Cable materials (CablePart.material) and their wire colours. Pure helpers, Setup → Setup.
 *
 * The material is free text. Suggestions are names only: no conductivity, loss or thermal data is attached to
 * them (those depend on the exact product; take them from the cable's datasheet).
 *
 * Colour of a material = per-setup override (Setup.materials) < built-in default (DEFAULT_MATERIAL_COLORS) <
 * none (the wire keeps its normal colour). Names are matched case- and space-insensitively ("ss / ss" = "SS/SS").
 * Colours are presentation only: the diff ignores Setup.materials, while a change of CablePart.material is a
 * hardware change (see model/diff.ts).
 */
import { normalizeColor } from './categories';
import { byName } from './serialize';
import type { Connection, MaterialDef, Setup } from './types';

/** Offered in the material field (datalist). "A/B" = inner/outer conductor. */
export const MATERIAL_SUGGESTIONS: readonly string[] = [
  'NbTi/NbTi', 'NbTi', 'Al', 'Al/Al', 'SS/SS', 'CuNi', 'CuNi/CuNi', 'Ag-plated CuNi', 'BeCu', 'Cu', 'phosphor bronze', 'manganin',
];

/**
 * Default wire colours for common materials: a display convention of this app, chosen to be distinguishable
 * on white (superconductors purple/blue, steels grey, copper alloys warm, CuNi green). Not a standard.
 */
export const DEFAULT_MATERIAL_COLORS: readonly MaterialDef[] = [
  { name: 'NbTi/NbTi', color: '#6a3d9a' },
  { name: 'NbTi', color: '#6a3d9a' },
  { name: 'Al', color: '#1f78b4' },
  { name: 'Al/Al', color: '#1f78b4' },
  { name: 'SS/SS', color: '#4d4d4d' },
  { name: 'CuNi', color: '#1b9e77' },
  { name: 'CuNi/CuNi', color: '#1b9e77' },
  { name: 'Ag-plated CuNi', color: '#7f8c8d' },
  { name: 'BeCu', color: '#d95f02' },
  { name: 'Cu', color: '#a6501a' },
  { name: 'phosphor bronze', color: '#a6761d' },
  { name: 'manganin', color: '#c51b7d' },
];

/** Matching key of a material name: lower case, spaces collapsed, none around "/". */
export const materialKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*\/\s*/g, '/');

const DEFAULTS = new Map(DEFAULT_MATERIAL_COLORS.map((m) => [materialKey(m.name), m.color]));

/** Built-in default colour of a material, or undefined. */
export const defaultMaterialColor = (name: string): string | undefined => DEFAULTS.get(materialKey(name));

/** Per-setup override of a material's colour, or undefined. */
export function materialOverride(setup: Pick<Setup, 'materials'>, name: string): string | undefined {
  const k = materialKey(name);
  return setup.materials?.find((m) => materialKey(m.name) === k)?.color;
}

/** Colour of a material: override, else default, else undefined. Empty names have no colour. */
export function materialColor(setup: Pick<Setup, 'materials'>, name: string | undefined): string | undefined {
  if (!name?.trim()) return undefined;
  return materialOverride(setup, name) ?? defaultMaterialColor(name);
}

/** Material of a connection's cable type, or undefined. */
export function connectionMaterial(conn: Connection, setup: Pick<Setup, 'cables'>): string | undefined {
  const id = conn.cable?.part;
  const m = id ? setup.cables.find((c) => c.id === id)?.material : undefined;
  return m?.trim() ? m.trim() : undefined;
}

/** Wire colour of a connection (from its cable's material), or undefined. */
export function cableColor(conn: Connection, setup: Pick<Setup, 'cables' | 'materials'>): string | undefined {
  return materialColor(setup, connectionMaterial(conn, setup));
}

/**
 * Materials on the given connections (default: all), one entry per matching key with the first spelling seen,
 * sorted by name, each with its colour (or undefined).
 */
export function usedMaterials(setup: Pick<Setup, 'cables' | 'materials' | 'connections'>, connections = setup.connections): { name: string; color?: string }[] {
  const seen = new Map<string, string>();
  for (const c of connections) {
    const m = connectionMaterial(c, setup);
    if (m && !seen.has(materialKey(m))) seen.set(materialKey(m), m);
  }
  return [...seen.values()].map((name) => ({ name, color: materialColor(setup, name) })).sort(byName);
}

/**
 * Set (or with `color` undefined, remove) the colour override of a material. Returns the same object when nothing
 * changes. Throws for an empty name or an invalid colour (validate before calling inside a state updater).
 */
export function setMaterialColor(setup: Setup, name: string, color: string | undefined): Setup {
  const n = name.trim();
  if (!n) throw new Error('Material name is empty.');
  const k = materialKey(n);
  const list = setup.materials ?? [];
  const rest = list.filter((m) => materialKey(m.name) !== k);
  let next: MaterialDef[];
  if (color === undefined) {
    if (rest.length === list.length) return setup;
    next = rest;
  } else {
    const col = normalizeColor(color);
    if (!col) throw new Error(`"${color}" is not a colour of the form #rrggbb.`);
    if (list.some((m) => m.name === n && m.color === col) && rest.length === list.length - 1) return setup;
    next = [...rest, { name: n, color: col }];
  }
  const out: Setup = { ...setup, materials: [...next].sort(byName) };
  if (!next.length) delete out.materials;
  return out;
}
