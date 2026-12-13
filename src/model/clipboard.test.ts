import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { copyFragment, fragmentOrigin, parseFragment, pasteFragment } from './clipboard';
import { parseSetup, serializeSetup } from './serialize';
import type { Setup } from './types';

const s0 = exampleSetup;
/** Two elements joined by a wire, plus one wire leaving the pair. */
function pick(s: Setup) {
  const w = s.connections.find((x) => x.from.component !== x.to.component)!;
  return { ids: new Set([w.from.component, w.to.component]), wire: w };
}

describe('copy / paste of elements', () => {
  it('copies the elements and only the wires between them', () => {
    const { ids } = pick(s0);
    const f = copyFragment(s0, ids)!;
    expect(f.components.map((c) => c.id).sort()).toEqual([...ids].sort());
    expect(f.connections.length).toBeGreaterThan(0);
    for (const w of f.connections) expect(ids.has(w.from.component) && ids.has(w.to.component)).toBe(true);
    expect(copyFragment(s0, new Set(['nope']))).toBeUndefined();
  });

  it('drops unit-only data and round-trips through text', () => {
    const s: Setup = { ...s0, components: s0.components.map((c, i) => (i === 0 ? { ...c, serial: 'SN1', attachments: [{ name: 'cal.pdf', file: 'units/x/cal.pdf' }] } : c)) } as Setup;
    const f = copyFragment(s, new Set([s.components[0].id]))!;
    expect(f.components[0].serial).toBeUndefined();
    expect(f.components[0].attachments).toBeUndefined();
    expect(parseFragment(JSON.stringify(f))).toEqual(f);
    expect(parseFragment('{"schema":"cryoschem/setup@1"}')).toBeUndefined();
    expect(parseFragment('not json')).toBeUndefined();
  });

  it('pastes with new ids, shifted, rewiring the copied wires', () => {
    const { ids } = pick(s0);
    const f = copyFragment(s0, ids)!;
    const { setup, ids: newIds } = pasteFragment(s0, f, { x: 40, y: 0 });
    expect(newIds).toHaveLength(ids.size);
    expect(setup.components).toHaveLength(s0.components.length + ids.size);
    expect(setup.connections).toHaveLength(s0.connections.length + f.connections.length);
    const all = setup.components.map((c) => c.id);
    expect(new Set(all).size).toBe(all.length);
    const wires = setup.connections.map((w) => w.id);
    expect(new Set(wires).size).toBe(wires.length);
    const fresh = new Set(newIds);
    for (const w of setup.connections.slice(s0.connections.length)) expect(fresh.has(w.from.component) && fresh.has(w.to.component)).toBe(true);
    const o0 = fragmentOrigin(f);
    const o1 = fragmentOrigin({ ...f, components: setup.components.filter((c) => fresh.has(c.id)) });
    expect(o1).toEqual({ x: o0.x + 40, y: o0.y });
    // the result is still a valid setup
    expect(() => parseSetup(serializeSetup(setup))).not.toThrow();
    // the original is untouched
    expect(s0.components.length).toBe(exampleSetup.components.length);
  });

  it('brings parts, cables and tags into another setup, keeps existing ones, drops unknown lines', () => {
    const withPart = s0.components.find((c) => c.part && c.line)!;
    const tag = { id: 't-x', name: 'Readout', color: '#d9480f' };
    const src: Setup = { ...s0, tags: [tag], components: s0.components.map((c) => (c.id === withPart.id ? { ...c, tags: ['t-x'] } : c)) };
    const f = copyFragment(src, new Set([withPart.id]))!;
    expect(f.parts?.map((p) => p.id)).toEqual([withPart.part]);
    const empty: Setup = { ...s0, components: [], connections: [], parts: [], cables: [], lines: [], tags: undefined };
    const { setup, ids } = pasteFragment(empty, f, { x: 0, y: 0 });
    const c = setup.components.find((x) => x.id === ids[0])!;
    expect(setup.parts.map((p) => p.id)).toEqual([withPart.part]);
    expect(setup.tags).toEqual([tag]);
    expect(c.line).toBeUndefined();
    // pasting again into the same setup does not duplicate the part
    const again = pasteFragment(setup, f, { x: 20, y: 20 }).setup;
    expect(again.parts).toHaveLength(1);
    expect(again.tags).toHaveLength(1);
  });
});
