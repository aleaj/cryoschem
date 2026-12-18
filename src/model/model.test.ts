import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exampleSetup } from '../examples/example';
import { diffSetups } from './diff';
import { parseSetup, serializeSetup } from './serialize';
import { typeOf } from '../library/registry';
import { portsOf } from './resolve';

describe('example', () => {
  it('every connection refers to existing components and ports', () => {
    const byId = new Map(exampleSetup.components.map((c) => [c.id, c]));
    for (const w of exampleSetup.connections) {
      for (const end of [w.from, w.to]) {
        const c = byId.get(end.component);
        expect(c, `${w.id}: ${end.component}`).toBeTruthy();
        expect(typeOf(c!.type, exampleSetup), c!.type).toBeTruthy();
        expect(portsOf(c!, exampleSetup).map((p) => p.id), `${w.id}`).toContain(end.port);
      }
    }
  });
  it('ids are unique', () => {
    const ids = exampleSetup.components.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('serialize', () => {
  it('round-trips and is order-independent', () => {
    const a = serializeSetup(exampleSetup);
    const shuffled = { ...exampleSetup, components: [...exampleSetup.components].reverse() };
    expect(serializeSetup(shuffled)).toBe(a);
    expect(serializeSetup(parseSetup(a))).toBe(a);
  });
});

describe('diff', () => {
  it('reports added, removed, changed; ignores pure moves', () => {
    const after = structuredClone(exampleSetup);
    after.components = after.components.filter((c) => c.id !== 'in2-ecco');
    after.components.find((c) => c.id === 'in1-a4k')!.params = { attenuationDb: 10 };
    after.components.find((c) => c.id === 'in1-amxc')!.position.x += 50;
    after.components.push({ id: 'new-att', type: 'attenuator', stage: 'MXC', position: { x: 0, y: 0 } });
    const d = diffSetups(exampleSetup, after);
    expect(d.components['in2-ecco'].kind).toBe('removed');
    expect(d.components['in1-a4k'].kind).toBe('changed');
    expect(d.components['new-att'].kind).toBe('added');
    expect(d.components['in1-amxc']).toBeUndefined();
  });
  it('an edit of a catalogue part changes the elements using it; empty values count as absent', () => {
    const after = structuredClone(exampleSetup);
    const p = after.parts.find((x) => x.id === 'iso-4-8')!;
    p.model = 'XYZ-ISO-2';
    after.components.find((c) => c.id === 'in1-a4k')!.flip = false;
    const d = diffSetups(exampleSetup, after);
    expect(d.components['out1-iso'].fields?.[0]).toMatchObject({ field: 'catalogue part', after: 'model XYZ-ISO-2' });
    expect(d.components['in1-a4k']).toBeUndefined();
  });
});

describe('serialize (example file)', () => {
  it('serializeSetup(exampleSetup) is byte-identical to src/examples/example.json', () => {
    const file = readFileSync(new URL('../examples/example.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(serializeSetup(exampleSetup)).toBe(file);
  });
  it('omits customTypes when empty and sorts them by id', () => {
    expect(serializeSetup({ ...exampleSetup, customTypes: [] })).toBe(serializeSetup(exampleSetup));
    const t = (id: string) => ({ id, name: id, category: 'X', symbol: 'generic', ports: [], params: [], sim: { kind: 'none' as const } });
    const a = serializeSetup({ ...exampleSetup, customTypes: [t('b'), t('a')] });
    expect(a).toBe(serializeSetup({ ...exampleSetup, customTypes: [t('a'), t('b')] }));
    expect(parseSetup(a).customTypes!.map((d) => d.id)).toEqual(['a', 'b']);
    expect(serializeSetup(parseSetup(a))).toBe(a);
  });
});
