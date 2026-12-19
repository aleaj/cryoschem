import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { insertDcLooms } from '../library/templates';
import { cableLabelText, repeatedCableLabels } from './cableRuns';
import type { Connection, Setup } from './types';

describe('cable labels once per run', () => {
  it('labels only the top segment of each DC loom', () => {
    const { setup } = insertDcLooms(exampleSetup, { looms: 2, pairs: 12 });
    const cabled = setup.connections.filter((w) => w.cable?.part);
    const shown = cabled.filter((w) => !repeatedCableLabels(setup).has(w.id));
    expect(cabled.length).toBeGreaterThan(2);
    expect(shown).toHaveLength(2); // one per loom
    const stageIdx = new Map(setup.stages.map((s, i) => [s.id, i]));
    const top = (w: Connection) => Math.min(...[w.from.component, w.to.component].map((id) => stageIdx.get(setup.components.find((c) => c.id === id)!.stage)!));
    for (const w of shown) expect(top(w)).toBe(0); // starts at RT
  });

  it('keeps labels that differ (another cable or another length)', () => {
    const s: Setup = {
      ...exampleSetup,
      cables: [{ id: 'cu', name: 'CuNi', kind: 'coax' }, { id: 'nb', name: 'NbTi', kind: 'coax' }],
      connections: exampleSetup.connections.map((w, i) => ({ ...w, cable: { part: i % 2 ? 'cu' : 'nb', lengthM: i < 4 ? 0.3 : undefined } })),
    };
    const rep = repeatedCableLabels(s);
    // A repeated wire always has a neighbour with the same text; alternating cables along a chain repeat nothing.
    for (const id of rep) {
      const w = s.connections.find((x) => x.id === id)!;
      const t = cableLabelText(w, s);
      const ends = [w.from.component, w.to.component];
      expect(s.connections.some((o) => o.id !== id && cableLabelText(o, s) === t && ends.some((e) => o.from.component === e || o.to.component === e))).toBe(true);
    }
    expect(cableLabelText(s.connections[0], s)).toBe('NbTi · 0.3 m');
    expect(cableLabelText({ ...s.connections[0], cable: { lengthM: 2 } }, s)).toBe('2 m');
    expect(cableLabelText({ ...s.connections[0], cable: undefined }, s)).toBeUndefined();
  });

  it('labels nothing as repeated without cables', () => {
    expect(repeatedCableLabels(exampleSetup).size).toBe(0);
  });
});

describe('cable labels at fan-outs', () => {
  it('keeps the label of every line leaving or entering a multi-port element with the same cable', () => {
    const at = (id: string, type: string, stage: string, x: number, y: number) => ({ id, type, stage, position: { x, y } });
    const w = (id: string, a: string, ap: string, b: string, bp: string, part: string): Connection =>
      ({ id, from: { component: a, port: ap }, to: { component: b, port: bp }, cable: { part } });
    const s: Setup = {
      ...exampleSetup, lines: [], tags: [],
      cables: [{ id: 'ss', name: 'SS/SS', kind: 'coax' }, { id: 'cu', name: 'Cu', kind: 'coax' }],
      components: [
        at('vna', 'vna4', 'RT', 0, 30), at('a1', 'attenuator', '4K', 0, 240), at('a2', 'attenuator', '4K', 200, 240),
        at('b1', 'attenuator', 'Still', 0, 380), at('chip', 'device', 'MXC', 0, 700),
      ],
      connections: [
        w('w1top', 'vna', '1', 'a1', '1', 'ss'), w('w2top', 'vna', '2', 'a2', '1', 'ss'),
        w('w1mid', 'a1', '2', 'b1', '1', 'ss'),
        w('w1bot', 'b1', '2', 'chip', '1', 'cu'), w('w2bot', 'a2', '2', 'chip', '2', 'cu'),
      ],
    };
    // Only w1mid repeats (SS/SS through the attenuator a1); both lines keep their labels at the VNA and at the chip.
    expect([...repeatedCableLabels(s)]).toEqual(['w1mid']);
  });
});
