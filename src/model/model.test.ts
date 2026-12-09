import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cooldown18 } from '../examples/cooldown18';
import { diffSetups } from './diff';
import { parseSetup, serializeSetup } from './serialize';
import { typeOf } from '../library/registry';
import { portsOf } from './resolve';

describe('example', () => {
  it('every connection refers to existing components and ports', () => {
    const byId = new Map(cooldown18.components.map((c) => [c.id, c]));
    for (const w of cooldown18.connections) {
      for (const end of [w.from, w.to]) {
        const c = byId.get(end.component);
        expect(c, `${w.id}: ${end.component}`).toBeTruthy();
        expect(typeOf(c!.type, cooldown18), c!.type).toBeTruthy();
        expect(portsOf(c!, cooldown18).map((p) => p.id), `${w.id}`).toContain(end.port);
      }
    }
  });
  it('ids are unique', () => {
    const ids = cooldown18.components.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('serialize', () => {
  it('round-trips and is order-independent', () => {
    const a = serializeSetup(cooldown18);
    const shuffled = { ...cooldown18, components: [...cooldown18.components].reverse() };
    expect(serializeSetup(shuffled)).toBe(a);
    expect(serializeSetup(parseSetup(a))).toBe(a);
  });
});

describe('diff', () => {
  it('reports added, removed, changed; ignores pure moves', () => {
    const after = structuredClone(cooldown18);
    after.components = after.components.filter((c) => c.id !== 'in2-ecco');
    after.components.find((c) => c.id === 'in1-a4k')!.params = { attenuationDb: 10 };
    after.components.find((c) => c.id === 'in1-amxc')!.position.x += 50;
    after.components.push({ id: 'new-att', type: 'attenuator', stage: 'MXC', position: { x: 0, y: 0 } });
    const d = diffSetups(cooldown18, after);
    expect(d.components['in2-ecco'].kind).toBe('removed');
    expect(d.components['in1-a4k'].kind).toBe('changed');
    expect(d.components['new-att'].kind).toBe('added');
    expect(d.components['in1-amxc']).toBeUndefined();
  });
});

describe('serialize (example file)', () => {
  it('serializeSetup(cooldown18) is byte-identical to setups/cooldown-18.json', () => {
    const file = readFileSync(new URL('../../setups/cooldown-18.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(serializeSetup(cooldown18)).toBe(file);
  });
  it('omits customTypes when empty and sorts them by id', () => {
    expect(serializeSetup({ ...cooldown18, customTypes: [] })).toBe(serializeSetup(cooldown18));
    const t = (id: string) => ({ id, name: id, category: 'X', symbol: 'generic', ports: [], params: [], sim: { kind: 'none' as const } });
    const a = serializeSetup({ ...cooldown18, customTypes: [t('b'), t('a')] });
    expect(a).toBe(serializeSetup({ ...cooldown18, customTypes: [t('a'), t('b')] }));
    expect(parseSetup(a).customTypes!.map((d) => d.id)).toEqual(['a', 'b']);
    expect(serializeSetup(parseSetup(a))).toBe(a);
  });
});
