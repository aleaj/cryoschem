import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exampleSetup } from '../examples/example';
import { diffSetups } from './diff';
import { parseSetup, serializeSetup } from './serialize';
import {
  allTagged, assignTag, createTag, deleteTag, recolourTag, renameTag, tagColor, tagCount, tagProblem, tagsOf, toggleTag, unassignTag, usedTags,
} from './tags';

const [c1, c2, c3] = exampleSetup.components;
const w1 = exampleSetup.connections[0];
const base = () => structuredClone(exampleSetup);

describe('tags', () => {
  it('exampleSetup stays byte-identical (no tags fields)', () => {
    expect(serializeSetup(exampleSetup)).toBe(readFileSync(new URL('../examples/example.json', import.meta.url), 'utf8'));
  });

  it('create: unique ids and names, normalised colour, sorted by name, validation', () => {
    const a = createTag(base(), 'Experiment B', '#0072B2');
    const b = createTag(a.setup, 'Alejandro', '#e69f00');
    expect(b.setup.tags!.map((t) => t.name)).toEqual(['Alejandro', 'Experiment B']);
    expect(b.setup.tags![1].color).toBe('#0072b2');
    expect(a.id).not.toBe(b.id);
    expect(tagProblem(b.setup, ' alejandro ')).toMatch(/already/);
    expect(() => createTag(b.setup, 'ALEJANDRO', '#e69f00')).toThrow(/already/);
    expect(() => createTag(b.setup, '  ', '#e69f00')).toThrow(/empty/);
    expect(() => createTag(b.setup, 'X', 'red')).toThrow(/colour/);
    expect(exampleSetup.tags).toBeUndefined(); // input not mutated
  });

  it('assign / unassign / toggle on elements and wires, many-to-many, sorted ids', () => {
    const a = createTag(base(), 'Alejandro', '#e69f00');
    const b = createTag(a.setup, 'Experiment B', '#0072b2');
    const ids = new Set([c1.id, c2.id, c3.id]);
    let s = assignTag(b.setup, b.id, { components: ids, connections: new Set([w1.id]) });
    s = assignTag(s, a.id, { components: new Set([c2.id]) });
    expect(s.components.filter((c) => c.tags?.includes(b.id))).toHaveLength(3);
    expect(s.connections.find((c) => c.id === w1.id)!.tags).toEqual([b.id]);
    expect(s.components.find((c) => c.id === c2.id)!.tags).toEqual([a.id, b.id].sort());
    expect(assignTag(s, b.id, { components: ids })).toBe(s); // no-op: same object
    expect(allTagged(s, b.id, { components: ids })).toBe(true);
    expect(allTagged(s, a.id, { components: ids })).toBe(false);
    // toggle: not all have it -> add to all; all have it -> remove from all
    const t1 = toggleTag(s, a.id, { components: ids });
    expect(allTagged(t1, a.id, { components: ids })).toBe(true);
    const t2 = toggleTag(t1, a.id, { components: ids });
    expect(t2.components.some((c) => c.tags?.includes(a.id))).toBe(false);
    expect(unassignTag(s, b.id, { components: ids, connections: new Set([w1.id]) }).components.every((c) => !c.tags?.includes(b.id))).toBe(true);
    // unassigning the last tag omits the field
    expect(unassignTag(s, b.id, { components: new Set([c1.id]) }).components.find((c) => c.id === c1.id)!.tags).toBeUndefined();
    expect(assignTag(s, 'tag-nope', { components: ids })).toBe(s);
    expect(tagsOf(s, s.components.find((c) => c.id === c2.id)!).map((t) => t.name)).toEqual(['Alejandro', 'Experiment B']);
    expect(tagColor(s, s.components.find((c) => c.id === c2.id)!)).toBe('#e69f00'); // first by name
    expect(tagCount(s, b.id)).toEqual({ components: 3, connections: 1 });
    expect(usedTags(s).map((t) => t.name)).toEqual(['Alejandro', 'Experiment B']);
  });

  it('rename and recolour keep assignments; rename rejects duplicates; delete removes from everything', () => {
    const a = createTag(base(), 'Alejandro', '#e69f00');
    const b = createTag(a.setup, 'Experiment B', '#0072b2');
    let s = assignTag(b.setup, a.id, { components: new Set([c1.id]), connections: new Set([w1.id]) });
    s = assignTag(s, b.id, { components: new Set([c1.id]) });
    expect(() => renameTag(s, a.id, 'experiment b')).toThrow(/already/);
    expect(renameTag(s, a.id, 'Alejandro')).toBe(s);
    const r = recolourTag(renameTag(s, a.id, 'Zed'), a.id, '#009E73');
    expect(r.tags!.map((t) => t.name)).toEqual(['Experiment B', 'Zed']); // re-sorted
    expect(tagsOf(r, r.components.find((c) => c.id === c1.id)!).map((t) => t.name)).toEqual(['Experiment B', 'Zed']);
    expect(r.tags!.find((t) => t.id === a.id)!.color).toBe('#009e73');
    const d = deleteTag(s, a.id);
    expect(d.tags!.map((t) => t.id)).toEqual([b.id]);
    expect(d.components.find((c) => c.id === c1.id)!.tags).toEqual([b.id]);
    expect(d.connections.find((c) => c.id === w1.id)!.tags).toBeUndefined();
    const none = deleteTag(d, b.id);
    expect(none.tags).toBeUndefined();
    expect(serializeSetup(none)).toBe(serializeSetup(exampleSetup));
  });

  it('serialisation: sorted, omitted when empty, round-trips', () => {
    const a = createTag(base(), 'B', '#e69f00');
    const b = createTag(a.setup, 'A', '#0072b2');
    const s = assignTag(b.setup, a.id, { components: new Set([c1.id]) });
    const s2 = { ...s, components: s.components.map((c) => (c.id === c1.id ? { ...c, tags: [a.id, b.id].sort().reverse() } : c)) };
    const json = serializeSetup(s2);
    const back = parseSetup(json);
    expect(back.tags!.map((t) => t.name)).toEqual(['A', 'B']);
    expect(back.components.find((c) => c.id === c1.id)!.tags).toEqual([a.id, b.id].sort());
    expect(serializeSetup(back)).toBe(json);
    expect(serializeSetup({ ...s2, tags: [], components: s2.components.map((c) => ({ ...c, tags: [] })) })).toBe(serializeSetup(exampleSetup));
  });

  it('is not a hardware change in the diff', () => {
    const a = createTag(base(), 'Alejandro', '#e69f00');
    const s = assignTag(a.setup, a.id, { components: new Set([c1.id, c2.id]), connections: new Set([w1.id]) });
    const d = diffSetups(exampleSetup, s);
    expect(d.components).toEqual({});
    expect(d.connections).toEqual({});
  });
});
