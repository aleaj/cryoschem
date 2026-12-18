/**
 * Component library files ("cryoschem/components@1"): custom component types, catalogue parts and
 * cable parts, exchangeable between setups. A setup file can also be read as a library.
 */
import { byId, byName, sortKeys } from '../model/serialize';
import { normalizeColor } from '../model/categories';
import { SETUP_SCHEMA, type CablePart, type CategoryDef, type CustomTypeDef, type Part, type Setup } from '../model/types';
import { TYPE_BY_ID } from './componentTypes';
import { uniqueId, validateCustomType } from './registry';

export const COMPONENT_LIBRARY_SCHEMA = 'cryoschem/components@1' as const;

export interface ComponentLibrary {
  schema: typeof COMPONENT_LIBRARY_SCHEMA;
  types: CustomTypeDef[];
  parts: Part[];
  cables: CablePart[];
  /** Colours of the categories used by `types` (optional; older files have none). Sorted by name. */
  categories?: CategoryDef[];
  /** Vendor Touchstone files of the parts (Part.touchstone key → text), as Setup.files. Optional. */
  files?: Record<string, string>;
}

/** Deterministic JSON (sorted keys; types / parts / cables sorted by id; ports and params keep their order). */
export function serializeComponentLibrary(lib: ComponentLibrary): string {
  const norm: ComponentLibrary = {
    schema: COMPONENT_LIBRARY_SCHEMA,
    types: [...lib.types].sort(byId),
    parts: [...lib.parts].sort(byId),
    cables: [...lib.cables].sort(byId),
  };
  if (lib.categories?.length) norm.categories = [...lib.categories].sort(byName);
  if (lib.files && Object.keys(lib.files).length) norm.files = lib.files;
  return JSON.stringify(sortKeys(norm), null, 2) + '\n';
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function checkList<T>(raw: unknown, what: string, check: (o: Record<string, unknown>, where: string) => void): T[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`Invalid component library: "${what}" must be a list.`);
  raw.forEach((o, i) => {
    const where = `${what}[${i}]${isObj(o) && isStr(o.id) ? ` ("${o.id}")` : ''}`;
    if (!isObj(o)) throw new Error(`Invalid component library: ${where} is not an object.`);
    if (!isStr(o.id) || !o.id) throw new Error(`Invalid component library: ${where} has no id.`);
    check(o, where);
  });
  return raw as T[];
}

const fail = (where: string, msg: string): never => { throw new Error(`Invalid component library: ${where} ${msg}.`); };

/**
 * Read a component library, or a setup file (its customTypes, parts and cables are taken).
 * Checks the structure and throws an Error with a readable message otherwise.
 * Semantic checks on types (validateCustomType) are done by mergeLibrary.
 */
export function parseComponentLibrary(text: string): ComponentLibrary {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { throw new Error(`Not a JSON file: ${(e as Error).message}`); }
  if (!isObj(raw)) throw new Error('Invalid component library: the file does not contain a JSON object.');
  let src: { types: unknown; parts: unknown; cables: unknown; categories: unknown; files: unknown };
  if (raw.schema === COMPONENT_LIBRARY_SCHEMA) src = { types: raw.types, parts: raw.parts, cables: raw.cables, categories: raw.categories, files: raw.files };
  else if (raw.schema === SETUP_SCHEMA) src = { types: raw.customTypes, parts: raw.parts, cables: raw.cables, categories: raw.categories, files: raw.files };
  else throw new Error(`Unsupported file: expected schema "${COMPONENT_LIBRARY_SCHEMA}" or "${SETUP_SCHEMA}", got "${String(raw.schema)}".`);

  const types = checkList<CustomTypeDef>(src.types, 'types', (o, w) => {
    if (!isStr(o.name)) fail(w, 'has no name');
    if (!isStr(o.category)) fail(w, 'has no category');
    if (!isStr(o.symbol)) fail(w, 'has no symbol');
    if (o.svg !== undefined && !isStr(o.svg)) fail(w, 'has an svg that is not text');
    if (!Array.isArray(o.ports) || !o.ports.every((p) => isObj(p) && isStr(p.id) && isStr(p.side))) fail(w, 'has an invalid port list');
    if (!Array.isArray(o.params) || !o.params.every((p) => isObj(p) && isStr(p.key) && isStr(p.kind))) fail(w, 'has an invalid parameter list');
    if (o.flow !== undefined && !(Array.isArray(o.flow) && o.flow.length === 2 && o.flow.every(isStr))) fail(w, 'has an invalid signal flow');
    if (!isObj(o.sim) || !isStr(o.sim.kind)) fail(w, 'has no simulation model');
  });
  const parts = checkList<Part>(src.parts, 'parts', (o, w) => {
    if (!isStr(o.type)) fail(w, 'has no type');
    if (!isStr(o.model)) fail(w, 'has no model');
    if (o.params !== undefined && !isObj(o.params)) fail(w, 'has invalid params');
  });
  const cables = checkList<CablePart>(src.cables, 'cables', (o, w) => {
    if (!isStr(o.name)) fail(w, 'has no name');
  });
  let categories: CategoryDef[] | undefined;
  if (src.categories !== undefined) {
    if (!Array.isArray(src.categories)) throw new Error('Invalid component library: "categories" must be a list.');
    categories = src.categories.map((o, i) => {
      if (!isObj(o) || !isStr(o.name) || !o.name.trim()) throw new Error(`Invalid component library: categories[${i}] has no name.`);
      const color = isStr(o.color) ? normalizeColor(o.color) : undefined;
      if (!color) throw new Error(`Invalid component library: category "${o.name}" has an invalid colour (expected #rrggbb).`);
      return { name: o.name, color };
    });
  }
  const lib: ComponentLibrary = { schema: COMPONENT_LIBRARY_SCHEMA, types, parts, cables };
  if (categories?.length) lib.categories = categories;
  if (src.files !== undefined) {
    if (!isObj(src.files) || !Object.values(src.files).every(isStr)) throw new Error('Invalid component library: "files" must map names to text.');
    // Only the files the parts refer to (a setup file also holds measured data of its units).
    const keep = Object.entries(src.files).filter(([k]) => parts.some((p) => p.touchstone === k));
    if (keep.length) lib.files = Object.fromEntries(keep) as Record<string, string>;
  }
  return lib;
}

/**
 * The shareable library content of a setup: all custom types, the parts whose type is custom, and all cable
 * parts, and the colours of the categories those types use. Cables are not tied to a component type, and Setup.cables is itself a catalogue the user curated
 * (including loom definitions), so all of them are exported, used or not.
 */
export function libraryFromSetup(setup: Setup): ComponentLibrary {
  const custom = new Set((setup.customTypes ?? []).map((d) => d.id));
  const used = new Set((setup.customTypes ?? []).map((d) => d.category));
  const lib: ComponentLibrary = {
    schema: COMPONENT_LIBRARY_SCHEMA,
    types: [...(setup.customTypes ?? [])],
    parts: setup.parts.filter((p) => custom.has(p.type) && !TYPE_BY_ID[p.type]),
    cables: [...setup.cables],
  };
  const files = Object.fromEntries(lib.parts.flatMap((p) => (p.touchstone && setup.files?.[p.touchstone] !== undefined ? [[p.touchstone, setup.files[p.touchstone]]] : [])));
  if (Object.keys(files).length) lib.files = files;
  const categories = (setup.categories ?? []).filter((c) => used.has(c.name));
  if (categories.length) lib.categories = categories;
  return lib;
}

export interface MergeResult {
  setup: Setup;
  /** Ids (after renaming) of what was added, prefixed "type:", "part:" or "cable:". */
  added: string[];
  /** Ids of entries identical to what the setup already had, prefixed as above. */
  skipped: string[];
  /** Imported id → new id, for entries whose id was taken by a different definition. Keys prefixed as above. */
  renamed: Record<string, string>;
  /**
   * Categories whose colour in the file differs from the colour the setup already had; the setup's colour is kept.
   * (Added and identical category colours are listed in `added` / `skipped` with the prefix "category:".)
   */
  keptColours: { category: string; kept: string; imported: string }[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

/**
 * Merge a library into a setup (pure). Identical entries are skipped; an id taken by a different definition
 * (or by a built-in type) gets a new id `<id>-2`, `<id>-3`, …, and imported parts referring to a renamed type
 * are rewritten. Category colours are added where the setup has none; an existing colour is kept (reported in
 * keptColours). Throws, changing nothing, if an imported type is invalid.
 */
export function mergeLibrary(setup: Setup, lib: ComponentLibrary): MergeResult {
  const added: string[] = [];
  const skipped: string[] = [];
  const renamed: Record<string, string> = {};
  const keptColours: MergeResult['keptColours'] = [];

  const types = [...(setup.customTypes ?? [])];
  const typeRename = new Map<string, string>();
  for (const t of lib.types) {
    const existing = types.find((d) => d.id === t.id);
    if (existing && same(existing, t)) { skipped.push(`type:${t.id}`); continue; }
    let def = t;
    if (existing || TYPE_BY_ID[t.id]) {
      const id = uniqueId(t.id, (x) => !!TYPE_BY_ID[x] || types.some((d) => d.id === x));
      def = { ...t, id };
      typeRename.set(t.id, id);
      renamed[`type:${t.id}`] = id;
    }
    const errs = validateCustomType(def);
    if (errs.length) throw new Error(`Cannot import type "${t.id}": ${errs.join(' ')}`);
    types.push(def);
    added.push(`type:${def.id}`);
  }

  const parts = [...setup.parts];
  const files = { ...(setup.files ?? {}) };
  for (const p0 of lib.parts) {
    let p = typeRename.has(p0.type) ? { ...p0, type: typeRename.get(p0.type)! } : p0;
    // A part's vendor Touchstone file comes along when the library has it; a reference without data is dropped.
    const tsText = p.touchstone ? lib.files?.[p.touchstone] : undefined;
    if (p.touchstone && tsText === undefined && files[p.touchstone] === undefined) { const { touchstone: _drop, ...rest } = p; p = rest; }
    const existing = parts.find((x) => x.id === p.id);
    if (existing && same(existing, p)) { skipped.push(`part:${p.id}`); continue; }
    let part = p;
    if (existing) {
      const id = uniqueId(p.id, (x) => parts.some((q) => q.id === x));
      part = { ...p, id };
      renamed[`part:${p.id}`] = id;
    }
    if (part.touchstone && tsText !== undefined) {
      const key = `parts/${part.id}/${part.touchstone.split('/').pop()}`;
      if (files[key] !== undefined && files[key] !== tsText) throw new Error(`Cannot import part "${part.id}": the setup already has a different file ${key}.`);
      files[key] = tsText;
      part = { ...part, touchstone: key };
    }
    parts.push(part);
    added.push(`part:${part.id}`);
  }

  const cables = [...setup.cables];
  for (const c of lib.cables) {
    const existing = cables.find((x) => x.id === c.id);
    if (existing && same(existing, c)) { skipped.push(`cable:${c.id}`); continue; }
    let cable = c;
    if (existing) {
      const id = uniqueId(c.id, (x) => cables.some((q) => q.id === x));
      cable = { ...c, id };
      renamed[`cable:${c.id}`] = id;
    }
    cables.push(cable);
    added.push(`cable:${cable.id}`);
  }

  const colours = [...(setup.categories ?? [])];
  for (const c of lib.categories ?? []) {
    const existing = colours.find((x) => x.name === c.name);
    if (!existing) { colours.push(c); added.push(`category:${c.name}`); }
    else if (existing.color === c.color) skipped.push(`category:${c.name}`);
    else keptColours.push({ category: c.name, kept: existing.color, imported: c.color });
  }

  const out: Setup = { ...setup, parts, cables };
  if (Object.keys(files).length) out.files = files;
  if (types.length) out.customTypes = types;
  if (colours.length) out.categories = colours.sort(byName);
  return { setup: out, added, skipped, renamed, keptColours };
}
