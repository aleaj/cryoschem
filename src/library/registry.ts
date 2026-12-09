/**
 * Component-type registry: built-in types (componentTypes.ts) plus the user-defined types stored in
 * Setup.customTypes. Every lookup that may meet a custom type must go through typeOf(id, setup).
 */
import { PORT_KINDS, type ComponentType, type CustomTypeDef, type ParamValue, type Setup } from '../model/types';
import { COMPONENT_TYPES, TYPE_BY_ID } from './componentTypes';

const converted = new WeakMap<CustomTypeDef, ComponentType>();

/** View a stored custom definition as a ComponentType. Memoised per definition object (definitions are immutable). */
export function customToType(def: CustomTypeDef): ComponentType {
  let t = converted.get(def);
  if (!t) {
    t = {
      id: def.id, name: def.name, category: def.category, symbol: def.symbol, svg: def.svg,
      ports: () => def.ports, params: def.params, flow: def.flow, sim: def.sim,
      description: def.description, summary: def.summary, custom: true,
    };
    converted.set(def, t);
  }
  return t;
}

/** Look up a component type: built-in first, then the setup's custom types. Undefined if unknown. */
export function typeOf(id: string, setup?: Pick<Setup, 'customTypes'>): ComponentType | undefined {
  const builtin = TYPE_BY_ID[id];
  if (builtin) return builtin;
  const def = setup?.customTypes?.find((d) => d.id === id);
  return def ? customToType(def) : undefined;
}

/** All types available in a setup: built-ins (in palette order), then custom types (in stored order). */
export function allTypes(setup?: Pick<Setup, 'customTypes'>): ComponentType[] {
  return [...COMPONENT_TYPES, ...(setup?.customTypes ?? []).filter((d) => !TYPE_BY_ID[d.id]).map(customToType)];
}

/** Parameter defaults declared by a type ({} for an unknown type). */
export function defaultParams(typeId: string, setup?: Pick<Setup, 'customTypes'>): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  typeOf(typeId, setup)?.params.forEach((p) => { if (p.default !== undefined) out[p.key] = p.default; });
  return out;
}

// ───────────────────────── editing custom types (pure: Setup → Setup) ─────────────────────────

const ID_RE = /^[a-z0-9_-]+$/;
const SIDES = new Set(['top', 'bottom', 'left', 'right']);

/** Problems with a custom type definition, as readable sentences. Empty array = valid. */
export function validateCustomType(def: CustomTypeDef, _setup?: Setup): string[] {
  const errs: string[] = [];
  const id = def.id ?? '';
  if (!id.trim()) errs.push('Type id is empty.');
  else {
    if (!ID_RE.test(id)) errs.push(`Type id "${id}" may only contain lower-case letters, digits, "-" and "_".`);
    if (TYPE_BY_ID[id]) errs.push(`Type id "${id}" is already used by a built-in type.`);
  }
  if (!(def.name ?? '').trim()) errs.push('Name is empty.');

  const ports = def.ports ?? [];
  const portIds = new Set<string>();
  ports.forEach((p, i) => {
    if (!(p.id ?? '').trim()) errs.push(`Port ${i + 1} has an empty id.`);
    else if (portIds.has(p.id)) errs.push(`Port id "${p.id}" is used more than once.`);
    portIds.add(p.id);
    if (!SIDES.has(p.side)) errs.push(`Port "${p.id}": side must be top, bottom, left or right.`);
    if (p.kind !== undefined && !PORT_KINDS.includes(p.kind)) errs.push(`Port "${p.id}": kind must be ${PORT_KINDS.join(', ')}.`);
    if (p.offset !== undefined && !(Number.isFinite(p.offset) && p.offset >= 0 && p.offset <= 1)) {
      errs.push(`Port "${p.id}": offset ${p.offset} is outside 0..1.`);
    }
  });

  const params = def.params ?? [];
  const keys = new Set<string>();
  params.forEach((p, i) => {
    if (!(p.key ?? '').trim()) errs.push(`Parameter ${i + 1} has an empty key.`);
    else if (keys.has(p.key)) errs.push(`Parameter key "${p.key}" is used more than once.`);
    keys.add(p.key);
    if (p.default !== undefined) {
      const ok = p.kind === 'number' ? typeof p.default === 'number' && Number.isFinite(p.default)
        : p.kind === 'text' ? typeof p.default === 'string' : typeof p.default === 'boolean';
      if (!ok) errs.push(`Parameter "${p.key}": default value does not match its kind (${p.kind}).`);
    }
  });

  if (def.flow) {
    for (const f of def.flow) if (!portIds.has(f)) errs.push(`Signal flow refers to port "${f}", which does not exist.`);
  }

  const numParam = (k: string) => params.some((p) => p.key === k && p.kind === 'number');
  const sim = def.sim;
  if (!sim || typeof sim !== 'object') errs.push('Simulation model is missing.');
  else if (sim.kind === 'attenuator' && !numParam(sim.param)) {
    errs.push(`Simulation model "attenuator" refers to "${sim.param}", which is not a numeric parameter.`);
  } else if (sim.kind === 'amplifier' && !numParam(sim.gainParam)) {
    errs.push(`Simulation model "amplifier" refers to "${sim.gainParam}", which is not a numeric parameter.`);
  }
  return errs;
}

/** Add a custom type, or replace the one with the same id. Throws if the definition is invalid. */
export function upsertCustomType(setup: Setup, def: CustomTypeDef): Setup {
  const errs = validateCustomType(def, setup);
  if (errs.length) throw new Error(`Invalid component type "${def.id}": ${errs.join(' ')}`);
  const list = setup.customTypes ?? [];
  const i = list.findIndex((d) => d.id === def.id);
  return { ...setup, customTypes: i < 0 ? [...list, def] : list.map((d, k) => (k === i ? def : d)) };
}

/** Remove a custom type. Throws (readable message) if any component or part still uses it. */
export function removeCustomType(setup: Setup, id: string): Setup {
  const comps = setup.components.filter((c) => c.type === id).map((c) => c.id);
  const parts = setup.parts.filter((p) => p.type === id).map((p) => p.id);
  if (comps.length || parts.length) {
    const bits: string[] = [];
    if (comps.length) bits.push(`${comps.length} component(s) (${comps.join(', ')})`);
    if (parts.length) bits.push(`${parts.length} part(s) (${parts.join(', ')})`);
    throw new Error(`Cannot delete type "${id}": it is used by ${bits.join(' and ')}.`);
  }
  const rest = (setup.customTypes ?? []).filter((d) => d.id !== id);
  const out: Setup = { ...setup, customTypes: rest };
  if (!rest.length) delete out.customTypes;
  return out;
}

/** True if `id` is taken by a built-in or a custom type of the setup. */
export function typeIdTaken(id: string, setup?: Pick<Setup, 'customTypes'>): boolean {
  return !!typeOf(id, setup);
}

/** A valid, unused type id derived from a display name ("Cryo LNA (4–8 GHz)" → "cryo-lna-4-8-ghz"). */
export function slugifyTypeId(name: string, setup?: Pick<Setup, 'customTypes'>): string {
  const base = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '') || 'custom';
  return uniqueId(base, (id) => typeIdTaken(id, setup));
}

/** `base`, or `base-2`, `base-3`, … — the first one for which `taken` is false. */
export function uniqueId(base: string, taken: (id: string) => boolean): string {
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}
