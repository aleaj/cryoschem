/**
 * Tags (Setup.tags): named colours that mark parts of the setup as belonging to someone or something (a person,
 * an experiment). Many-to-many: an element or a wire lists tag ids in its own `tags`. Pure helpers, Setup → Setup.
 * Presentation only: the diff does not count tags as hardware changes. Functions that validate throw; check
 * with tagProblem first when calling inside a state updater.
 */
import { normalizeColor } from './categories';
import type { Setup, TagDef } from './types';

/** Items a tag is assigned to: element ids and wire (connection) ids. */
export interface TagTargets { components?: ReadonlySet<string>; connections?: ReadonlySet<string> }

const byName = (a: TagDef, b: TagDef) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Why `name` cannot be used for a (new or renamed) tag, or undefined. Names are unique ignoring case. */
export function tagProblem(setup: Pick<Setup, 'tags'>, name: string, exceptId?: string): string | undefined {
  const n = name.trim();
  if (!n) return 'The tag name is empty.';
  if ((setup.tags ?? []).some((t) => t.id !== exceptId && t.name.toLowerCase() === n.toLowerCase())) return `There is already a tag "${n}".`;
  return undefined;
}

const withTags = (setup: Setup, list: TagDef[]): Setup => {
  const out: Setup = { ...setup, tags: [...list].sort(byName) };
  if (!list.length) delete out.tags;
  return out;
};

const tagById = (setup: Pick<Setup, 'tags'>, id: string) => setup.tags?.find((t) => t.id === id);

function newTagId(setup: Pick<Setup, 'tags'>, name: string): string {
  const base = 'tag-' + (name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x');
  const used = new Set((setup.tags ?? []).map((t) => t.id));
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Add a tag; returns the new setup and the tag's id. Throws for a bad name or colour. */
export function createTag(setup: Setup, name: string, color: string): { setup: Setup; id: string } {
  const problem = tagProblem(setup, name);
  if (problem) throw new Error(problem);
  const col = normalizeColor(color);
  if (!col) throw new Error(`"${color}" is not a colour of the form #rrggbb.`);
  const id = newTagId(setup, name.trim());
  return { setup: withTags(setup, [...(setup.tags ?? []), { id, name: name.trim(), color: col }]), id };
}

export function renameTag(setup: Setup, id: string, name: string): Setup {
  const t = tagById(setup, id);
  if (!t) return setup;
  const problem = tagProblem(setup, name, id);
  if (problem) throw new Error(problem);
  if (t.name === name.trim()) return setup;
  return withTags(setup, setup.tags!.map((x) => (x.id === id ? { ...x, name: name.trim() } : x)));
}

export function recolourTag(setup: Setup, id: string, color: string): Setup {
  const t = tagById(setup, id);
  if (!t) return setup;
  const col = normalizeColor(color);
  if (!col) throw new Error(`"${color}" is not a colour of the form #rrggbb.`);
  if (t.color === col) return setup;
  return withTags(setup, setup.tags!.map((x) => (x.id === id ? { ...x, color: col } : x)));
}

const dropId = (tags: string[] | undefined, id: string) => {
  const rest = (tags ?? []).filter((x) => x !== id);
  return rest.length ? rest : undefined;
};

/** Delete a tag and remove it from every element and wire. */
export function deleteTag(setup: Setup, id: string): Setup {
  if (!tagById(setup, id)) return setup;
  const out = withTags(setup, setup.tags!.filter((t) => t.id !== id));
  return {
    ...out,
    components: out.components.map((c) => (c.tags?.includes(id) ? { ...c, tags: dropId(c.tags, id) } : c)),
    connections: out.connections.map((c) => (c.tags?.includes(id) ? { ...c, tags: dropId(c.tags, id) } : c)),
  };
}

/** Tag assignment of one item: set (`on`) or clear, keeping the id list sorted. Same object when unchanged. */
function setOn<T extends { id: string; tags?: string[] }>(items: T[], ids: ReadonlySet<string> | undefined, tag: string, on: boolean): T[] {
  if (!ids?.size) return items;
  return items.map((x) => {
    if (!ids.has(x.id) || !!x.tags?.includes(tag) === on) return x;
    return { ...x, tags: on ? [...(x.tags ?? []), tag].sort() : dropId(x.tags, tag) };
  });
}

function assign(setup: Setup, tag: string, targets: TagTargets, on: boolean): Setup {
  if (!tagById(setup, tag)) return setup;
  const components = setOn(setup.components, targets.components, tag, on);
  const connections = setOn(setup.connections, targets.connections, tag, on);
  const changed = components.some((c, i) => c !== setup.components[i]) || connections.some((c, i) => c !== setup.connections[i]);
  return changed ? { ...setup, components, connections } : setup;
}

export const assignTag = (setup: Setup, tag: string, targets: TagTargets): Setup => assign(setup, tag, targets, true);
export const unassignTag = (setup: Setup, tag: string, targets: TagTargets): Setup => assign(setup, tag, targets, false);

/** Do all the targets have the tag? (An empty target set counts as no.) */
export function allTagged(setup: Setup, tag: string, targets: TagTargets): boolean {
  const cs = setup.components.filter((c) => targets.components?.has(c.id));
  const ws = setup.connections.filter((c) => targets.connections?.has(c.id));
  return cs.length + ws.length > 0 && [...cs, ...ws].every((x) => x.tags?.includes(tag));
}

/** Toggle for a selection: if every target has the tag it is removed from all, else added to all. */
export function toggleTag(setup: Setup, tag: string, targets: TagTargets): Setup {
  return allTagged(setup, tag, targets) ? unassignTag(setup, tag, targets) : assignTag(setup, tag, targets);
}

/** The tags of an item, as defined in the setup (unknown ids ignored), sorted by name. */
export function tagsOf(setup: Pick<Setup, 'tags'>, item: { tags?: string[] }): TagDef[] {
  if (!item.tags?.length) return [];
  return (setup.tags ?? []).filter((t) => item.tags!.includes(t.id)).sort(byName);
}

/** Colour an item is drawn in: that of its first tag by name, or undefined. */
export function tagColor(setup: Pick<Setup, 'tags'>, item: { tags?: string[] }): string | undefined {
  return tagsOf(setup, item)[0]?.color;
}

/** How many elements and wires carry the tag. */
export function tagCount(setup: Setup, id: string): { components: number; connections: number } {
  return {
    components: setup.components.filter((c) => c.tags?.includes(id)).length,
    connections: setup.connections.filter((c) => c.tags?.includes(id)).length,
  };
}

/** Tags carried by at least one element or wire, sorted by name (for legends). */
export function usedTags(setup: Setup): TagDef[] {
  const used = new Set<string>();
  [...setup.components, ...setup.connections].forEach((x) => x.tags?.forEach((t) => used.add(t)));
  return (setup.tags ?? []).filter((t) => used.has(t.id)).sort(byName);
}
