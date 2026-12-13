/**
 * Upgrading files from before DC pins (one 'dc-pair' port per twisted pair) on load: model/migrate.ts.
 */
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { insertDcLooms } from '../library/templates';
import { migrateSetup } from './migrate';
import { orphanedConnections } from './resolve';
import { parseSetup, serializeSetup } from './serialize';
import type { Connection, CustomTypeDef, Instance, Setup } from './types';

const inst = (id: string, type: string, extra: Partial<Instance> = {}): Instance =>
  ({ id, type, stage: 'MXC', position: { x: 0, y: 0 }, ...extra });
const wire = (id: string, a: string, ap: string, b: string, bp: string, cable?: Connection['cable']): Connection =>
  ({ id, from: { component: a, port: ap }, to: { component: b, port: bp }, ...(cable ? { cable } : {}) });

/** A file as an older version wrote it: a loom with an RT connector with per-pair ports, a coil, a 2-channel source. */
function oldFile(): Setup {
  const { setup } = insertDcLooms(exampleSetup, { looms: 1 });
  // the old template: an RT connector (with "one port per pair") instead of the RT breakout
  const components = setup.components.map((c) => (c.id === 'dc1-rt'
    ? { ...c, type: 'dcconnector', flip: undefined, params: { ...c.params, pairPorts: true } } : c));
  for (const c of components) if (c.flip === undefined) delete c.flip;
  return {
    ...setup,
    components: [...components, inst('coil', 'dccoil'), inst('src', 'dccurrentsource', { stage: 'RT', params: { channels: 2 } })],
    connections: [
      ...setup.connections,
      wire('w-coil', 'dc1-breakout', 'p3', 'coil', 'pair', { notes: 'flux' }),
      wire('w-src', 'src', 'out2', 'dc1-rt', 'p1'),
    ],
  };
}

describe('migrating DC pair ports to pins', () => {
  it('old files have orphaned pair wires; after loading, every wire ends on a pin', () => {
    const old = oldFile();
    expect(orphanedConnections(old).map((w) => w.id).sort()).toEqual(['w-coil', 'w-src']);
    const s = parseSetup(JSON.stringify(old));
    expect(orphanedConnections(s)).toEqual([]);
    const ends = (id: string) => { const w = s.connections.find((c) => c.id === id)!; return `${w.from.component}.${w.from.port}→${w.to.component}.${w.to.port}`; };
    // pair 3 → pins 5, 6; coil pair → a, b; one wire per conductor, the cable kept
    expect(ends('w-coil')).toBe('dc1-breakout.pin5→coil.a');
    expect(ends('w-coil-2')).toBe('dc1-breakout.pin6→coil.b');
    expect(s.connections.find((c) => c.id === 'w-coil-2')!.cable).toEqual({ notes: 'flux' });
    // source channel 2 → out2p / out2n; connector pair 1 → pins 1, 2
    expect(ends('w-src')).toBe('src.out2p→dc1-rt.pin1');
    expect(ends('w-src-2')).toBe('src.out2n→dc1-rt.pin2');
    // loom wires untouched
    expect(s.connections.length).toBe(old.connections.length + 2);
  });

  it('is idempotent and leaves current files (and cooldown 18) unchanged', () => {
    const once = migrateSetup(oldFile());
    expect(migrateSetup(once)).toBe(once);
    expect(migrateSetup(exampleSetup)).toBe(exampleSetup);
    const looms = insertDcLooms(exampleSetup).setup;
    expect(migrateSetup(looms)).toBe(looms);
    expect(serializeSetup(parseSetup(serializeSetup(exampleSetup)))).toBe(serializeSetup(exampleSetup));
  });

  it('a pair port wired to a port that still exists (custom dc-pair type): first pin only, with a note', () => {
    const def: CustomTypeDef = {
      id: 'filterbox', name: 'Filter box', category: 'DC wiring', symbol: '', params: [], sim: { kind: 'none' },
      ports: [{ id: 'x', side: 'top', kind: 'dc-pair' }],
    };
    const s0: Setup = {
      ...structuredClone(exampleSetup), customTypes: [def],
      components: [...exampleSetup.components, inst('bo', 'dcbreakout', { params: { pairs: 4 } }), inst('fb', 'filterbox')],
      connections: [...exampleSetup.connections, wire('w', 'fb', 'x', 'bo', 'p4')],
    };
    const s = migrateSetup(s0);
    const w = s.connections.find((c) => c.id === 'w')!;
    expect(w.to).toEqual({ component: 'bo', port: 'pin7' });
    expect(w.cable?.notes).toMatch(/pin7 only; the second wire \(pin8\) is not drawn \[check\]/);
    expect(s.connections).toHaveLength(s0.connections.length);
  });

  it('pair numbers beyond the pin count are left alone (reported as orphaned, not guessed)', () => {
    const s0: Setup = {
      ...structuredClone(exampleSetup),
      components: [...exampleSetup.components, inst('bo', 'dcbreakout', { params: { pairs: 2 } }), inst('coil', 'dccoil')],
      connections: [...exampleSetup.connections, wire('w', 'bo', 'p5', 'coil', 'pair')],
    };
    const s = migrateSetup(s0);
    // the coil end still migrates (pair → a, b), but there is no pin pair for p5: one wire, the breakout end kept
    expect(s.connections.find((c) => c.id === 'w')!.from.port).toBe('p5');
    expect(orphanedConnections(s).map((c) => c.id)).toEqual(['w']);
  });
});
