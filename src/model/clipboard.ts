/**
 * Copy / paste of elements: a self-contained fragment of a setup (elements, the wires between them and the catalogue
 * entries they refer to), serialised as JSON so it can go through the system clipboard and be pasted into another
 * setup or another browser tab.
 *
 * A pasted element is a new physical unit: it gets a new id, and the unit-specific data (serial number, measured
 * S-parameters, unit attachments) are not copied. Label, part, parameters, port names, notes, tags, transform and
 * line are kept. Wires are copied only when both ends are copied.
 */
import { newId, stageAt } from './resolve';
import type { CablePart, Connection, CustomTypeDef, Instance, Part, Setup, TagDef } from './types';

export const FRAGMENT_SCHEMA = 'cryoschem/fragment@1' as const;

export interface Fragment {
  schema: typeof FRAGMENT_SCHEMA;
  components: Instance[];
  connections: Connection[];
  parts?: Part[];
  cables?: CablePart[];
  customTypes?: CustomTypeDef[];
  tags?: TagDef[];
}

const UNIT_ONLY = ['serial', 'measured', 'attachments'] as const;

/** Fragment of the given elements, or undefined when none of them exists. */
export function copyFragment(s: Setup, ids: Set<string>): Fragment | undefined {
  const components = s.components.filter((c) => ids.has(c.id)).map((c) => {
    const x: Instance = { ...c };
    for (const k of UNIT_ONLY) delete x[k];
    return x;
  });
  if (!components.length) return undefined;
  const connections = s.connections.filter((w) => ids.has(w.from.component) && ids.has(w.to.component));
  const partIds = new Set(components.map((c) => c.part).filter((p): p is string => !!p));
  const parts = s.parts.filter((p) => partIds.has(p.id));
  const typeIds = new Set([...components.map((c) => c.type), ...parts.map((p) => p.type)]);
  const customTypes = (s.customTypes ?? []).filter((t) => typeIds.has(t.id));
  const cableIds = new Set(connections.map((w) => w.cable?.part).filter((p): p is string => !!p));
  const cables = s.cables.filter((c) => cableIds.has(c.id));
  const tagIds = new Set([...components, ...connections].flatMap((x) => x.tags ?? []));
  const tags = (s.tags ?? []).filter((t) => tagIds.has(t.id));
  const f: Fragment = { schema: FRAGMENT_SCHEMA, components, connections };
  if (parts.length) f.parts = parts;
  if (cables.length) f.cables = cables;
  if (customTypes.length) f.customTypes = customTypes;
  if (tags.length) f.tags = tags;
  return f;
}

/** Parse clipboard text; undefined when it is not a CryoSchem fragment. */
export function parseFragment(text: string): Fragment | undefined {
  try {
    const f = JSON.parse(text) as Fragment;
    if (f?.schema !== FRAGMENT_SCHEMA || !Array.isArray(f.components) || !Array.isArray(f.connections)) return undefined;
    return f;
  } catch {
    return undefined;
  }
}

/** Top-left corner of the elements' positions. */
export function fragmentOrigin(f: Fragment): { x: number; y: number } {
  return {
    x: Math.min(...f.components.map((c) => c.position.x)),
    y: Math.min(...f.components.map((c) => c.position.y)),
  };
}

/**
 * Insert a fragment, moved by `offset`. Elements and wires get new ids; parts, cables, custom types and tags are added
 * only when the setup has no entry with that id (an existing entry is kept as it is). A line the setup does not have is
 * dropped from the element; the stage follows the new position. Returns the new setup and the new element ids.
 */
export function pasteFragment(s: Setup, f: Fragment, offset: { x: number; y: number }): { setup: Setup; ids: string[] } {
  const takenC = s.components.map((c) => c.id);
  const map = new Map<string, string>();
  for (const c of f.components) {
    const id = newId(c.type, takenC);
    takenC.push(id);
    map.set(c.id, id);
  }
  const lines = new Set(s.lines.map((l) => l.id));
  const components = f.components.map((c): Instance => {
    const position = { x: Math.round((c.position.x + offset.x) * 10) / 10, y: Math.round((c.position.y + offset.y) * 10) / 10 };
    const x: Instance = { ...c, id: map.get(c.id)!, position };
    x.stage = stageAt(position.y, s) || c.stage;
    if (x.line && !lines.has(x.line)) delete x.line;
    return x;
  });
  const takenW = s.connections.map((w) => w.id);
  const connections = f.connections.flatMap((w): Connection[] => {
    const a = map.get(w.from.component), b = map.get(w.to.component);
    if (!a || !b) return [];
    const id = newId('w', takenW);
    takenW.push(id);
    return [{ ...w, id, from: { ...w.from, component: a }, to: { ...w.to, component: b } }];
  });
  const addMissing = <T extends { id: string }>(have: T[] | undefined, add: T[] | undefined): T[] | undefined => {
    const ids = new Set((have ?? []).map((x) => x.id));
    const extra = (add ?? []).filter((x) => !ids.has(x.id));
    return extra.length ? [...(have ?? []), ...extra] : have;
  };
  const setup: Setup = {
    ...s,
    components: [...s.components, ...components],
    connections: [...s.connections, ...connections],
    parts: addMissing(s.parts, f.parts) ?? [],
    cables: addMissing(s.cables, f.cables) ?? [],
  };
  const ct = addMissing(s.customTypes, f.customTypes);
  if (ct) setup.customTypes = ct;
  const tags = addMissing(s.tags, f.tags);
  if (tags) setup.tags = [...tags].sort((p, q) => p.name.localeCompare(q.name));
  return { setup, ids: components.map((c) => c.id) };
}
