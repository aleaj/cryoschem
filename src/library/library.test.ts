import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { effectiveParams, orphanedConnections, portsOf, stageTop, summary, wireStyle } from '../model/resolve';
import { serializeSetup } from '../model/serialize';
import type { CablePart, CustomTypeDef, Instance, Part, Setup } from '../model/types';
import { idealNetwork } from '../sim/models';
import {
  COMPONENT_LIBRARY_SCHEMA, libraryFromSetup, mergeLibrary, parseComponentLibrary, serializeComponentLibrary,
  type ComponentLibrary,
} from './componentLibrary';
import { COMPONENT_TYPES } from './componentTypes';
import {
  allTypes, defaultParams, removeCustomType, slugifyTypeId, typeOf, upsertCustomType, validateCustomType,
} from './registry';
import { insertDcLooms } from './templates';
import { nodeWidth, portPosition } from '../layout/geometry';

const lna: CustomTypeDef = {
  id: 'cryo-lna', name: 'Cryogenic LNA', category: 'Amplification', symbol: 'amplifier',
  ports: [{ id: 'in', side: 'top' }, { id: 'out', side: 'bottom' }, { id: 'vd', side: 'left', offset: 0.3 }],
  params: [
    { key: 'gainDb', label: 'Gain', unit: 'dB', kind: 'number', default: 30 },
    { key: 'fMinGHz', label: 'Band low', unit: 'GHz', kind: 'number' },
  ],
  flow: ['in', 'out'], sim: { kind: 'amplifier', gainParam: 'gainDb' },
  summary: '{gainDb} dB',
};

const withLna = (): Setup => upsertCustomType(structuredClone(exampleSetup), lna);
const inst = (id: string, type: string, extra: Partial<Instance> = {}): Instance =>
  ({ id, type, stage: 'MXC', position: { x: 0, y: 0 }, ...extra });

describe('registry', () => {
  it('finds built-in and custom types; built-ins win', () => {
    const s = withLna();
    expect(typeOf('attenuator')?.name).toBe('Attenuator');
    expect(typeOf('cryo-lna')).toBeUndefined();
    const t = typeOf('cryo-lna', s)!;
    expect(t.custom).toBe(true);
    expect(t.ports({}).map((p) => p.id)).toEqual(['in', 'out', 'vd']);
    expect(typeOf('cryo-lna', s)).toBe(t); // memoised per definition object
    expect(allTypes(s).map((x) => x.id)).toEqual([...COMPONENT_TYPES.map((x) => x.id), 'cryo-lna']);
    expect(defaultParams('cryo-lna', s)).toEqual({ gainDb: 30 });
    expect(defaultParams('nope', s)).toEqual({});
  });

  it('resolves params, ports, summary and sim model of a custom instance', () => {
    const s = withLna();
    const i = inst('x', 'cryo-lna', { params: { gainDb: 36 } });
    s.components.push(i);
    expect(effectiveParams(i, s)).toEqual({ gainDb: 36 });
    expect(portsOf(i, s)).toHaveLength(3);
    expect(summary(i, s)).toBe('36 dB');
    expect(idealNetwork(i, s)).toBeTruthy();
  });

  it('omits a custom summary when a referenced value is missing', () => {
    const s = upsertCustomType(withLna(), { ...lna, summary: '{gainDb} dB from {fMinGHz} GHz' });
    expect(summary(inst('x', 'cryo-lna'), s)).toBe('');
  });

  it('unknown type: no crash, no ports, summary shows the id', () => {
    const s = structuredClone(exampleSetup);
    const i = inst('ghost', 'deleted-type', { params: { a: 1 } });
    s.components.push(i);
    s.connections.push({ id: 'w-ghost', from: { component: 'ghost', port: '1' }, to: { component: 'sw1', port: '1' } });
    expect(portsOf(i, s)).toEqual([]);
    expect(summary(i, s)).toBe('deleted-type');
    expect(effectiveParams(i, s)).toEqual({ a: 1 });
    expect(idealNetwork(i, s)).toBeUndefined();
    expect(orphanedConnections(s).map((c) => c.id)).toEqual(['w-ghost']);
  });

  it('DC wiring summaries', () => {
    const s = structuredClone(exampleSetup);
    expect(summary(inst('a', 'dcconnector'), s)).toBe('12 pairs');
    expect(summary(inst('b', 'thermalanchor', { params: { pairs: 24 } }), s)).toBe('24 pairs');
    expect(summary(inst('c', 'dcfilter'), s)).toBe('RC · 12 pairs');
    expect(summary(inst('d', 'dcfilter', { params: { filterType: '' } }), s)).toBe('12 pairs');
  });
});

describe('validateCustomType', () => {
  it('accepts a valid definition', () => {
    expect(validateCustomType(lna, exampleSetup)).toEqual([]);
  });
  const cases: [string, Partial<CustomTypeDef>, RegExp][] = [
    ['empty id', { id: '' }, /id is empty/],
    ['bad charset', { id: 'Cryo LNA' }, /may only contain/],
    ['built-in id', { id: 'hemt' }, /built-in/],
    ['empty name', { name: ' ' }, /Name is empty/],
    ['duplicate port', { ports: [{ id: 'in', side: 'top' }, { id: 'in', side: 'bottom' }], flow: undefined }, /"in" is used more than once/],
    ['empty port id', { ports: [{ id: '', side: 'top' }], flow: undefined }, /empty id/],
    ['offset out of range', { ports: [{ id: 'in', side: 'top', offset: 1.5 }, { id: 'out', side: 'bottom' }] }, /outside 0..1/],
    ['duplicate param', { params: [lna.params[0], lna.params[0]] }, /"gainDb" is used more than once/],
    ['flow port missing', { flow: ['in', 'nope'] }, /"nope", which does not exist/],
    ['sim param missing', { sim: { kind: 'amplifier', gainParam: 'g' } }, /"g", which is not a numeric parameter/],
    ['sim param not numeric', { params: [{ key: 'att', label: 'A', kind: 'text' }], sim: { kind: 'attenuator', param: 'att' } }, /not a numeric/],
    ['default kind mismatch', { params: [{ key: 'gainDb', label: 'G', kind: 'number', default: 'x' }] }, /does not match/],
  ];
  for (const [name, patch, re] of cases) {
    it(name, () => {
      const errs = validateCustomType({ ...lna, ...patch } as CustomTypeDef, exampleSetup);
      expect(errs.join('\n')).toMatch(re);
    });
  }
  it('slugifyTypeId gives a unique valid id', () => {
    const s = withLna();
    expect(slugifyTypeId('Cryogenic LNA (4–8 GHz)', s)).toBe('cryogenic-lna-4-8-ghz');
    expect(slugifyTypeId('Cryo LNA', s)).toBe('cryo-lna-2');
    expect(slugifyTypeId('HEMT', s)).toBe('hemt-2');
    expect(slugifyTypeId('Ünïcödé', s)).toBe('unicode');
    expect(slugifyTypeId('***', s)).toBe('custom');
    for (const n of ['Cryo LNA', 'x y', '¿?']) expect(validateCustomType({ ...lna, id: slugifyTypeId(n, s) }, s)).toEqual([]);
  });
});

describe('upsert / remove custom types', () => {
  it('adds, replaces, rejects invalid', () => {
    const s1 = withLna();
    expect(s1.customTypes).toHaveLength(1);
    const s2 = upsertCustomType(s1, { ...lna, name: 'Renamed' });
    expect(s2.customTypes).toHaveLength(1);
    expect(typeOf('cryo-lna', s2)!.name).toBe('Renamed');
    expect(s1.customTypes![0].name).toBe('Cryogenic LNA'); // pure
    expect(() => upsertCustomType(s1, { ...lna, id: 'hemt' })).toThrow(/built-in/);
  });

  it('refuses to remove a type in use, removes otherwise', () => {
    const s = withLna();
    s.components.push(inst('lna1', 'cryo-lna'));
    s.parts.push({ id: 'p1', type: 'cryo-lna', model: 'test' });
    expect(() => removeCustomType(s, 'cryo-lna')).toThrow(/used by 1 component\(s\) \(lna1\) and 1 part\(s\) \(p1\)/);
    const free = withLna();
    const after = removeCustomType(free, 'cryo-lna');
    expect(after.customTypes).toBeUndefined();
    expect(serializeSetup(after)).toBe(serializeSetup(exampleSetup));
  });
});

describe('component library', () => {
  const part: Part = { id: 'lna-a', type: 'cryo-lna', model: 'unit A', params: { gainDb: 32 } };
  const cable: CablePart = { id: 'tp12', name: 'Twisted-pair loom, 12 pairs', kind: 'twisted-pair', pairs: 12 };
  const lib: ComponentLibrary = { schema: COMPONENT_LIBRARY_SCHEMA, types: [lna], parts: [part], cables: [cable] };

  it('round-trips and is order-independent', () => {
    const other: CustomTypeDef = { ...lna, id: 'a-first', summary: undefined };
    const text = serializeComponentLibrary({ ...lib, types: [lna, other] });
    expect(serializeComponentLibrary({ ...lib, types: [other, lna] })).toBe(text);
    const back = parseComponentLibrary(text);
    expect(back.types.map((t) => t.id)).toEqual(['a-first', 'cryo-lna']);
    expect(serializeComponentLibrary(back)).toBe(text);
    expect(back.types[1]).toEqual(lna);
  });

  it('reads a setup file as a library, and extracts a library from a setup', () => {
    const s = withLna();
    s.parts.push(part);
    s.cables.push(cable);
    const fromFile = parseComponentLibrary(serializeSetup(s));
    expect(fromFile.types.map((t) => t.id)).toEqual(['cryo-lna']);
    expect(fromFile.parts).toHaveLength(exampleSetup.parts.length + 1);
    const fromSetup = libraryFromSetup(s);
    expect(fromSetup.parts.map((p) => p.id)).toEqual(['lna-a']); // only parts of custom types
    expect(fromSetup.cables.map((c) => c.id)).toEqual(['tp12']);
  });

  it('rejects malformed files with readable errors', () => {
    expect(() => parseComponentLibrary('{')).toThrow(/Not a JSON file/);
    expect(() => parseComponentLibrary('{"schema":"x"}')).toThrow(/Unsupported file/);
    expect(() => parseComponentLibrary(JSON.stringify({ schema: COMPONENT_LIBRARY_SCHEMA, types: {} }))).toThrow(/"types" must be a list/);
    expect(() => parseComponentLibrary(JSON.stringify({ schema: COMPONENT_LIBRARY_SCHEMA, types: [{ ...lna, ports: 3 }] })))
      .toThrow(/types\[0\] \("cryo-lna"\) has an invalid port list/);
    expect(() => parseComponentLibrary(JSON.stringify({ schema: COMPONENT_LIBRARY_SCHEMA, parts: [{ id: 'p' }] }))).toThrow(/has no type/);
  });

  it('merge skips identical, renames conflicting, rewrites part.type', () => {
    const s = withLna();
    s.cables.push(cable);
    // identical type and cable → skipped; part new → added
    const r1 = mergeLibrary(s, lib);
    expect(r1.skipped).toEqual(['type:cryo-lna', 'cable:tp12']);
    expect(r1.added).toEqual(['part:lna-a']);
    expect(r1.renamed).toEqual({});

    // conflicting type, part and cable → renamed; part follows its renamed type
    const changed: ComponentLibrary = {
      ...lib,
      types: [{ ...lna, name: 'Another LNA' }],
      parts: [part],
      cables: [{ ...cable, material: 'unknown alloy' }],
    };
    const r2 = mergeLibrary(r1.setup, changed);
    expect(r2.renamed).toEqual({ 'type:cryo-lna': 'cryo-lna-2', 'part:lna-a': 'lna-a-2', 'cable:tp12': 'tp12-2' });
    expect(r2.setup.customTypes!.map((t) => t.id)).toEqual(['cryo-lna', 'cryo-lna-2']);
    const p2 = r2.setup.parts.find((p) => p.id === 'lna-a-2')!;
    expect(p2.type).toBe('cryo-lna-2');
    expect(r2.setup.parts.find((p) => p.id === 'lna-a')!.type).toBe('cryo-lna');
    expect(r1.setup.parts.some((p) => p.id === 'lna-a-2')).toBe(false); // pure

    // a library type with a built-in id is renamed too
    const r3 = mergeLibrary(exampleSetup, { ...lib, types: [{ ...lna, id: 'hemt' }], parts: [{ ...part, type: 'hemt' }], cables: [] });
    expect(r3.renamed['type:hemt']).toBe('hemt-2');
    expect(r3.setup.parts.find((p) => p.id === 'lna-a')!.type).toBe('hemt-2');

    // invalid type → throws
    expect(() => mergeLibrary(exampleSetup, { ...lib, types: [{ ...lna, flow: ['in', 'x'] }] })).toThrow(/Cannot import type/);
  });

  it('carries a part\'s vendor Touchstone file; drops a reference without data', () => {
    const ts = '# GHz S DB R 50\n4 -20 0 30 0 -40 0 -20 0\n8 -20 0 30 0 -40 0 -20 0\n';
    const s = withLna();
    s.parts.push({ ...part, touchstone: 'parts/lna-a/a.s2p' });
    s.files = { ...(s.files ?? {}), 'parts/lna-a/a.s2p': ts };
    const text = serializeComponentLibrary(libraryFromSetup(s));
    const back = parseComponentLibrary(text);
    expect(back.files).toEqual({ 'parts/lna-a/a.s2p': ts });
    const into = mergeLibrary(exampleSetup, back).setup;
    expect(into.parts.find((p) => p.id === 'lna-a')!.touchstone).toBe('parts/lna-a/a.s2p');
    expect(into.files?.['parts/lna-a/a.s2p']).toBe(ts);
    const bare = mergeLibrary(exampleSetup, { ...back, files: undefined }).setup;
    expect(bare.parts.find((p) => p.id === 'lna-a')!.touchstone).toBeUndefined();
  });
});

describe('DC looms', () => {
  it('insertDcLooms adds 2 × 12-pair looms through every stage', () => {
    const { setup: s, added } = insertDcLooms(exampleSetup);
    const n = exampleSetup.stages.length;
    expect(added).toHaveLength(2 * (1 + (n - 1) + 1));
    expect(s.components.length).toBe(exampleSetup.components.length + added.length);
    expect(s.connections.length).toBe(exampleSetup.connections.length + 2 * n);
    expect(added.slice(0, n + 1)).toEqual(['dc1-rt', 'dc1-50k', 'dc1-4k', 'dc1-still', 'dc1-cp', 'dc1-mxc', 'dc1-breakout']);

    const newLines = s.lines.slice(exampleSetup.lines.length);
    expect(newLines).toEqual([{ id: 'dc1', label: 'DC 1', role: 'dc' }, { id: 'dc2', label: 'DC 2', role: 'dc' }]);

    expect(orphanedConnections(s)).toEqual([]);
    const cables = s.cables.filter((c) => c.kind === 'twisted-pair');
    expect(cables).toEqual([{ id: 'twisted-pair-12', name: 'Twisted-pair loom, 12 pairs', kind: 'twisted-pair', pairs: 12 }]);
    const loomConns = s.connections.filter((c) => c.cable?.part === 'twisted-pair-12');
    expect(loomConns).toHaveLength(2 * n);
    for (const c of loomConns) expect(wireStyle(c, s)).toEqual({ kind: 'bus', bus: true, pairs: 12 });
    expect(wireStyle(exampleSetup.connections[0], s)).toEqual({ kind: 'coax', bus: false });

    const maxX = Math.max(...exampleSetup.components.map((c) => c.position.x));
    for (const id of added) {
      const c = s.components.find((x) => x.id === id)!;
      const st = s.stages.find((x) => x.id === c.stage)!;
      const top = stageTop(st.id, s);
      expect(c.position.y, id).toBeGreaterThanOrEqual(top);
      expect(c.position.y + 44, id).toBeLessThanOrEqual(top + st.height);
      expect(c.position.x).toBeGreaterThan(maxX);
    }
    const types = added.map((id) => s.components.find((c) => c.id === id)!.type);
    // RT: a breakout box mounted flipped (loom at the bottom, 24 pins on top); base: a breakout (pins at the bottom)
    expect(types[0]).toBe('dcbreakout');
    expect(s.components.find((c) => c.id === 'dc1-rt')!.flip).toBe(true);
    expect(types[n]).toBe('dcbreakout');
    expect(s.components.find((c) => c.id === 'dc1-breakout')!.flip).toBeUndefined();
    expect(portPosition(s.components.find((c) => c.id === 'dc1-rt')!, 'pin1', s)!.side).toBe('top');
    expect(portPosition(s.components.find((c) => c.id === 'dc1-rt')!, 'bus', s)!.side).toBe('bottom');
    expect(new Set(types.slice(1, n))).toEqual(new Set(['thermalanchor']));
    // Columns 185 px apart, widened so a 12-pair breakout ((24 + 1) · 12 = 300 wide, one pin per wire)
    // plus its label clears the next column: 300 + 130 → 430; 2 pairs: 60 + 130 → 190.
    const dx = (t: Setup, a: string, b: string) => t.components.find((c) => c.id === b)!.position.x - t.components.find((c) => c.id === a)!.position.x;
    expect(dx(s, 'dc1-rt', 'dc2-rt')).toBe(430);
    expect(dx(insertDcLooms(exampleSetup, { pairs: 2 }).setup, 'dc1-rt', 'dc2-rt')).toBe(190);
    expect(dx(insertDcLooms(exampleSetup, { pairs: 1 }).setup, 'dc1-rt', 'dc2-rt')).toBe(185);
    // every loom element is centred on its column axis: the loom ports line up vertically
    for (const id of added) {
      const c = s.components.find((x) => x.id === id)!;
      const rt = s.components.find((x) => x.id === `${c.line}-rt`)!;
      expect(c.position.x + nodeWidth(c, s) / 2, id).toBe(rt.position.x + nodeWidth(rt, s) / 2);
    }
  });

  it('second insertion reuses the cable and picks fresh labels / ids; other pair counts get their own cable', () => {
    const a = insertDcLooms(exampleSetup).setup;
    const b = insertDcLooms(a, { looms: 1 });
    expect(b.added).toEqual(['dc3-rt', 'dc3-50k', 'dc3-4k', 'dc3-still', 'dc3-cp', 'dc3-mxc', 'dc3-breakout']);
    expect(b.setup.cables.filter((c) => c.kind === 'twisted-pair')).toHaveLength(1);
    const c = insertDcLooms(b.setup, { looms: 1, pairs: 24 });
    expect(c.setup.cables.find((x) => x.pairs === 24)?.id).toBe('twisted-pair-24');
    const conn = c.setup.connections.find((w) => w.from.component === c.added[0])!;
    expect(wireStyle(conn, c.setup)).toEqual({ kind: 'bus', bus: true, pairs: 24 });
    expect(orphanedConnections(c.setup)).toEqual([]);
  });

  it('wireStyle falls back to the endpoint pairs param when the cable has none', () => {
    const s = structuredClone(exampleSetup);
    s.components.push(inst('f', 'dcfilter', { params: { pairs: 6 } }), inst('t', 'termination'));
    const w = { id: 'w', from: { component: 'f', port: 'b' }, to: { component: 't', port: 'p' } };
    expect(wireStyle(w, s)).toEqual({ kind: 'bus', bus: true, pairs: 6 });
  });
});
