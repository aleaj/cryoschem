import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { diffSetups } from './diff';
import { diffGroups, diffSummary, formatDiff, hasChanges, paramChanges } from './diffText';
import type { CablePart, CustomTypeDef, Setup } from './types';

const clone = () => structuredClone(exampleSetup) as Setup;
const id = (s: Setup, cid: string) => s.components.find((c) => c.id === cid)!;

/** A setup with one custom type (used by one element) and one cable type (used by one wire). */
function withDefs(): Setup {
  const s = clone();
  const t: CustomTypeDef = {
    id: 'myamp', name: 'My amp', category: 'Mine', symbol: 'generic',
    ports: [{ id: 'in', side: 'left' }, { id: 'out', side: 'right' }], params: [{ key: 'gain', label: 'Gain', unit: 'dB', kind: 'number', default: 20 }],
    flow: ['in', 'out'], sim: { kind: 'amplifier', gainParam: 'gain' },
  };
  s.customTypes = [t];
  s.components.push({ id: 'my1', type: 'myamp', stage: '4K', line: 'out1', position: { x: 0, y: 0 } });
  const cable: CablePart = { id: 'cab1', name: 'Test cable', material: 'SS/SS', lossDbPerMAt: { freqGHz: 5, dB: 1 } };
  s.cables = [cable];
  s.connections[0].cable = { part: 'cab1', lengthM: 0.3 };
  return s;
}

describe('diff of definitions', () => {
  it('reports no definition changes for identical setups and for layout-only moves', () => {
    const a = withDefs(), b = withDefs();
    id(b, 'my1').position.x += 40;
    const d = diffSetups(a, b);
    expect(d.definitions).toBeUndefined();
    expect(hasChanges(d)).toBe(false);
  });

  it('custom type: ports added or removed, parameter and simulation edits', () => {
    const a = withDefs(), b = withDefs();
    b.customTypes![0].ports.push({ id: 'mon', side: 'bottom' });
    b.customTypes![0].params[0].default = 25;
    b.customTypes![0].sim = { kind: 'thru' };
    const d = diffSetups(a, b).definitions!['custom type:myamp'];
    expect(d.kind).toBe('changed');
    expect(d.details).toEqual(expect.arrayContaining(['port mon added', 'parameter gain default 20 → 25']));
    expect(d.details.some((x) => x.startsWith('simulation model'))).toBe(true);
    const r = diffSetups(b, a).definitions!['custom type:myamp'];
    expect(r.details).toContain('port mon removed');
  });

  it('custom type: symbol, category and description are not hardware; an unused type is ignored', () => {
    const a = withDefs(), b = withDefs();
    Object.assign(b.customTypes![0], { symbol: 'amplifier', category: 'Other', description: 'x', svg: '<svg/>' });
    expect(diffSetups(a, b).definitions).toBeUndefined();
    const c = withDefs();
    c.customTypes![0].ports.pop();
    c.components = c.components.filter((x) => x.id !== 'my1');
    const d = withDefs();
    d.components = d.components.filter((x) => x.id !== 'my1');
    expect(diffSetups(d, c).definitions).toBeUndefined(); // unused in both
    expect(diffSetups(withDefs(), c).definitions!['custom type:myamp']).toBeDefined(); // used before
  });

  it('cable type: loss or material edits show on the definition and on the wire using it', () => {
    const a = withDefs(), b = withDefs();
    b.cables[0].material = 'NbTi/NbTi';
    b.cables[0].lossDbPerMAt = { freqGHz: 5, dB: 2 };
    const d = diffSetups(a, b);
    expect(d.definitions!['cable:cab1'].details).toEqual(['material SS/SS → NbTi/NbTi', 'loss 1 dB/m at 5 GHz → 2 dB/m at 5 GHz']);
    const w = d.connections[a.connections[0].id];
    expect(w.kind).toBe('changed');
    expect(w.fields?.[0]).toMatchObject({ field: 'cable definition' });
  });

  it('wire: another cable or length is listed as fields', () => {
    const a = withDefs(), b = withDefs();
    b.connections[0].cable = { part: 'cab1', lengthM: 0.5 };
    const w = diffSetups(a, b).connections[a.connections[0].id];
    expect(w.fields).toEqual([{ field: 'cable length (m)', before: 0.3, after: 0.5 }]);
  });

  it('lines and stages: rename and role', () => {
    const a = clone(), b = clone();
    b.lines.find((l) => l.id === 'out3')!.label = 'Out 3b';
    b.stages.find((s) => s.id === '4K')!.temperature = '3.8 K';
    b.stages.find((s) => s.id === '4K')!.height += 10; // band height is layout
    const defs = diffSetups(a, b).definitions!;
    expect(Object.keys(defs).sort()).toEqual(['line:out3', 'stage:4K']);
    expect(defs['line:out3'].details).toEqual(['label Out 3 → Out 3b']);
  });

  it('tags, category colours and wire colours are not compared', () => {
    const a = clone(), b = clone();
    b.tags = [{ id: 't1', name: 'Alice', color: '#112233' }];
    id(b, 'in1-a4k').tags = ['t1'];
    b.categories = [{ name: 'Attenuators', color: '#445566' }];
    expect(hasChanges(diffSetups(a, b))).toBe(false);
  });
});

describe('formatDiff', () => {
  it('says so when nothing changed (also for pure moves)', () => {
    const b = clone();
    id(b, 'in1-a4k').position.y += 30;
    expect(formatDiff(exampleSetup, b)).toBe('No hardware changes.\n');
    expect(formatDiff(exampleSetup, b, { markdown: true })).toContain('No hardware changes.');
  });

  it('groups by line, with added, removed and changed items', () => {
    const b = clone();
    b.components = b.components.filter((c) => c.id !== 'in2-ecco');
    id(b, 'in1-a4k').params = { attenuationDb: 23 };
    b.components.push({ id: 'ISO-2', type: 'isolator', stage: '4K', line: 'out3', position: { x: 0, y: 0 } });
    b.components.push({ id: 'free1', type: 'attenuator', stage: 'MXC', position: { x: 0, y: 0 } });
    const text = formatDiff(exampleSetup, b);
    const out3 = text.slice(text.indexOf('\nOut 3\n'));
    expect(out3).toMatch(/^\nOut 3\n {2}\+ isolator ISO-2 \(4 K\)\n/);
    expect(text).toMatch(/\nIn 1\n( {2}.*\n)*? {2}~ attenuator in1-a4k changed: Attenuation \d+(\.\d+)? dB → 23 dB\n/);
    expect(text).toMatch(/\nIn 2\n( {2}.*\n)*? {2}- eccosorb .*in2-ecco \(MXC\)\n/);
    expect(text).toMatch(/\nOther\n {2}\+ attenuator free1 \(MXC\)\n/);
    expect(text.indexOf('\nIn 1\n')).toBeLessThan(text.indexOf('\nOut 3\n')); // order of Setup.lines
    expect(text.indexOf('\nOther\n')).toBeGreaterThan(text.indexOf('\nOut 3\n'));
    expect(text.startsWith('elements: ')).toBe(true);
  });

  it('wires belong to the line of an end; removed wires keep their old line', () => {
    const b = clone();
    const w = b.connections.find((c) => id(b, c.from.component).line === 'in1' || id(b, c.to.component).line === 'in1')!;
    b.connections = b.connections.filter((c) => c !== w);
    const groups = diffGroups(exampleSetup, b);
    const g = groups.find((x) => x.title === 'In 1')!;
    expect(g.items).toHaveLength(1);
    expect(g.items[0].mark).toBe('-');
    expect(g.items[0].name.startsWith('wire ')).toBe(true);
  });

  it('a wire reconnected under the same id is one changed wire, not lost', () => {
    const b = clone();
    b.components.push({ id: 'att9', type: 'attenuator', stage: '4K', position: { x: 0, y: 0 } });
    const w = b.connections[0];
    const old = structuredClone(w);
    w.to = { component: 'att9', port: 'in' };
    const d = diffSetups(exampleSetup, b);
    expect(d.connections[w.id]).toMatchObject({ kind: 'changed', fields: [{ field: 'ends' }] });
    expect(Object.values(d.connections).filter((x) => x.kind === 'removed')).toHaveLength(0);
    const items = diffGroups(exampleSetup, b).flatMap((g) => g.items).filter((i) => i.mark === '~' && i.name.startsWith('wire '));
    expect(items).toHaveLength(1);
    expect(items[0].detail).toMatch(/^was /);
    expect(items[0].detail).toContain(old.to.port);
    expect(items[0].ref).toEqual({ kind: 'connection', id: w.id }); // the app selects the wire from the list
    const added = diffGroups(exampleSetup, b).flatMap((g) => g.items).find((i) => i.mark === '+');
    expect(added?.ref).toEqual({ kind: 'component', id: 'att9' });
  });

  it('wire A deleted and wire B dragged onto its ports: B reconnected and A removed, no id listed twice', () => {
    const b = clone();
    const [wa, wb] = b.connections;
    b.connections = b.connections.filter((w) => w.id !== wa.id);
    wb.from = structuredClone(wa.from); wb.to = structuredClone(wa.to);
    const d = diffSetups(exampleSetup, b);
    expect(d.connections[wb.id]).toMatchObject({ kind: 'changed', fields: [{ field: 'ends' }] });
    expect(d.connections[wa.id]).toEqual({ kind: 'removed' });
    expect(Object.keys(d.connections)).toHaveLength(2);
    const items = diffGroups(exampleSetup, b).flatMap((g) => g.items).filter((i) => i.name.startsWith('wire '));
    expect(items.map((i) => i.mark).sort()).toEqual(['-', '~']);
    // Two wires swapping ids (same hardware) are no change.
    const s = clone();
    const [x, y] = s.connections;
    [x.id, y.id] = [y.id, x.id];
    expect(hasChanges(diffSetups(exampleSetup, s))).toBe(false);
  });

  it('empty values count as absent: cable {} or empty notes, a parameter set to ""', () => {
    const b = clone();
    b.connections[0].cable = {};
    b.connections[1].cable = { ...b.connections[1].cable, notes: '' };
    const t = b.components.find((c) => c.type === 'terminal')!;
    t.params = { ...t.params, connector: '' };
    expect(diffSetups(exampleSetup, b)).toEqual({ components: {}, connections: {} });
    expect(paramChanges({ a: 1, connector: '' }, { a: 2 }, [])).toEqual([{ key: 'params.a', name: 'a', before: '1', after: '2' }]);
  });

  it('describes catalogue-part edits, stage moves and removed ports', () => {
    const b = clone();
    b.parts.find((p) => p.id === 'iso-4-8')!.model = 'XYZ-ISO-2';
    id(b, 'in1-a4k').stage = 'Still';
    const text = formatDiff(exampleSetup, b);
    expect(text).toContain('catalogue part: model');
    expect(text).toContain('stage 4 K → Still');
  });

  it('definitions come last', () => {
    const a = withDefs(), b = withDefs();
    b.customTypes![0].ports.pop();
    b.cables[0].material = 'NbTi/NbTi';
    const text = formatDiff(a, b);
    const defs = text.slice(text.indexOf('\nDefinitions\n'));
    expect(defs).toContain('~ custom type My amp (1 element) changed: port out removed');
    expect(defs).toContain('~ cable type Test cable changed: material SS/SS → NbTi/NbTi');
  });

  it('markdown: heading, names and one bullet per change', () => {
    const b = clone();
    id(b, 'in1-a4k').params = { attenuationDb: 23 };
    const md = formatDiff(exampleSetup, b, { markdown: true, names: ['a.json', 'b.json'] });
    expect(md.startsWith('### Setup changes\n\n`a.json` → `b.json`\n')).toBe(true);
    expect(md).toContain('**In 1**');
    expect(md).toMatch(/- \*\*changed\*\*: attenuator in1-a4k — Attenuation/);
  });

  it('is deterministic', () => {
    const b = withDefs();
    expect(formatDiff(exampleSetup, b)).toBe(formatDiff(exampleSetup, b));
  });
});

describe('diffSummary / paramChanges', () => {
  it('counts per kind', () => {
    const b = clone();
    b.components = b.components.filter((c) => c.id !== 'in2-ecco');
    b.components.push({ id: 'n1', type: 'attenuator', stage: '4K', position: { x: 0, y: 0 } });
    b.components.push({ id: 'n2', type: 'attenuator', stage: '4K', position: { x: 0, y: 0 } });
    expect(diffSummary(diffSetups(exampleSetup, b))).toBe('elements: 2 added, 1 removed');
  });
  it('labels parameters with their unit', () => {
    const defs = [{ key: 'attenuationDb', label: 'Attenuation', unit: 'dB', kind: 'number' as const }];
    expect(paramChanges({ attenuationDb: 20 }, { attenuationDb: 23 }, defs)).toEqual([{ key: 'params.attenuationDb', name: 'Attenuation', before: '20 dB', after: '23 dB' }]);
  });
});
