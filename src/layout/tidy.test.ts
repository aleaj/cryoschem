import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { stageTop } from '../model/resolve';
import { serializeSetup } from '../model/serialize';
import { SETUP_SCHEMA, type Instance, type Setup } from '../model/types';
import { insertDcLooms } from '../library/templates';
import {
  approxRoute, nodeHeight, nodeWidth, portPosition, routeBetween, routeHitsBox, smoothstepRoute, terminationRects, wiresThroughNodes,
} from './geometry';
import { layoutReport, wireConflicts } from './layoutMetrics';
import { routeWires, routeWiresReport } from './route';
import { TIDY_COMPACT, TIDY_DEFAULTS, tidySetup } from './tidy';
import { couplerLoadFixture, dcLoomFixture, freeBottomPorts, rtEquipmentFixture, sidePortFixture, twelvePortFixture } from './tidyFixtures';

const MIN_STAGE = TIDY_DEFAULTS.minStageHeight as number;

/** Strip the fields tidy is allowed to change. */
const withoutLayout = (s: Setup) => ({
  ...s,
  stages: s.stages.map(({ height: _h, ...rest }) => rest),
  components: s.components.map(({ position: _p, ...rest }) => rest),
});

/** Connections whose two ends are a bottom-side and a top-side port (after flip). */
function verticalCapable(s: Setup) {
  const byId = new Map(s.components.map((c) => [c.id, c]));
  return s.connections.flatMap((w) => {
    const a = byId.get(w.from.component)!, b = byId.get(w.to.component)!;
    const pa = portPosition(a, w.from.port, s)!, pb = portPosition(b, w.to.port, s)!;
    const sides = [pa.side, pb.side].sort().join('/');
    return sides === 'bottom/top' ? [{ w, a, b, dx: pa.x - pb.x }] : [];
  });
}

function expectSaneLayout(before: Setup, after: Setup) {
  // only positions / stage heights change
  expect(withoutLayout(after)).toEqual(withoutLayout(before));
  for (const c of after.components) {
    // inside its own stage band
    const top = stageTop(c.stage, after);
    const h = after.stages.find((s) => s.id === c.stage)!.height;
    expect(c.position.y, c.id).toBeGreaterThanOrEqual(top);
    expect(c.position.y + nodeHeight(c, after), c.id).toBeLessThanOrEqual(top + h);
    // y on the grid (x may be off-grid where a port was aligned to a neighbour's port); x to 0.1
    expect(c.position.y % TIDY_DEFAULTS.grid, c.id).toBe(0);
    expect(Math.abs(c.position.x * 10 - Math.round(c.position.x * 10)), c.id).toBeLessThan(1e-6);
  }
  for (const s of after.stages) expect(s.height).toBeGreaterThanOrEqual(MIN_STAGE);
  // no overlapping boxes, element labels or outside port names (editor text estimates, labelBoxes.ts), and no
  // wire through a box it is not attached to — neither as the router draws it nor as a plain smoothstep path
  const r = layoutReport(after);
  expect(r.boxOverlaps).toEqual([]);
  expect(r.labelOverlaps).toEqual([]);
  expect(r.wiresThroughBoxes).toEqual([]);
  expect(wiresThroughNodes(after, 4, smoothstepRoute)).toEqual([]);
}

/** Proper crossings between different wires as the router draws them. */
const crossings = (s: Setup, ids?: string[]) => wireConflicts(routeWires(s), ids).crossings;

describe('geometry', () => {
  const sw = exampleSetup.components.find((c) => c.id === 'sw1')!;
  it('reproduces editor widths', () => {
    expect(nodeWidth(sw, exampleSetup)).toBe(84); // SP6T
    expect(nodeWidth(exampleSetup.components.find((c) => c.id === 'in1-a4k')!, exampleSetup)).toBe(44);
  });
  it('port positions honour offset and flip', () => {
    const p = portPosition({ ...sw, position: { x: 0, y: 0 } }, '1', exampleSetup)!;
    expect(p).toEqual({ x: 12, y: 44, side: 'bottom' });
    const hemt = exampleSetup.components.find((c) => c.id === 'out1-hemt')!; // flipped
    expect(portPosition({ ...hemt, position: { x: 0, y: 0 } }, '1', exampleSetup)).toEqual({ x: 22, y: 44, side: 'bottom' });
  });
  it('routes wires with React Flow’s own smoothstep (incl. its detour into a left port)', () => {
    const P = (x: number, y: number, side: 'top' | 'bottom' | 'left' | 'right') => ({ x, y, side });
    // in line: one straight vertical
    expect(routeBetween(P(0, 0, 'bottom'), P(0, 100, 'top'))).toEqual([{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    // bottom → left port with the source right of (port − 20): down 20, left past the port, down, right into it
    const r = routeBetween(P(100, 0, 'bottom'), P(90, 200, 'left'));
    expect(r[0]).toEqual({ x: 100, y: 0 });
    expect(r[r.length - 1]).toEqual({ x: 90, y: 200 });
    // a vertical leg at x = port − 20 = 70 spans most of the height
    expect(r.some((q, i) => i > 0 && q.x === 70 && r[i - 1].x === 70 && Math.abs(q.y - r[i - 1].y) > 150)).toBe(true);
    expect(Math.min(...r.map((q) => q.x))).toBe(70);
    // the approximation is kept as a documented fallback
    expect(approxRoute(P(0, 100, 'top'), P(30, 50, 'top'))).toEqual([P(0, 100, 'top'), { x: 0, y: 30 }, { x: 30, y: 30 }, P(30, 50, 'top')]);
  });
  it('detects the smoothstep wire through term1 in the untidied coupler-load fixture (loads where v1.0 had them)', () => {
    // (the orthogonal router goes around it; tidy wants wires straight, so it checks smoothstep paths)
    expect(wiresThroughNodes(exampleSetup, 4, smoothstepRoute)).toEqual([]);
    expect(wiresThroughNodes(couplerLoadFixture(), 4, smoothstepRoute)).toEqual([
      { node: 'term1', wire: 'w-in3-ecco.2-cpl1.cpl' },
    ]);
  });
});

describe('tidySetup on the example setup', () => {
  const input = structuredClone(exampleSetup);
  const t = tidySetup(exampleSetup);
  const byId = new Map(t.components.map((c) => [c.id, c]));

  it('does not mutate its input, nor the stored example', () => {
    expect(exampleSetup).toEqual(input);
    expect(serializeSetup(exampleSetup)).toBe(readFileSync(join(process.cwd(), 'src', 'examples', 'example.json'), 'utf8'));
  });
  it('changes only positions and stage heights; layout is sane', () => expectSaneLayout(exampleSetup, t));
  it('is idempotent and deterministic', () => {
    expect(tidySetup(t)).toEqual(t);
    expect(tidySetup(structuredClone(exampleSetup))).toEqual(t);
    // independent of the order of components and connections in the file
    const shuffled = { ...exampleSetup, components: [...exampleSetup.components].reverse(), connections: [...exampleSetup.connections].reverse() };
    const ts = tidySetup(shuffled);
    for (const c of ts.components) expect(c.position, c.id).toEqual(byId.get(c.id)!.position);
  });

  it('makes every same-line top/bottom connection exactly vertical', () => {
    const same = verticalCapable(t).filter(({ a, b }) => a.line && a.line === b.line);
    expect(same.length).toBeGreaterThan(20);
    for (const { w, dx } of same) expect(dx, w.id).toBe(0);
  });

  it('makes the coupler connections exactly vertical (off-grid x where needed)', () => {
    const vc = new Map(verticalCapable(t).map((v) => [v.w.id, v.dx]));
    for (const id of ['w-cpl1.out-out3-iso2.1', 'w-cpl1.in-sw2.com', 'w-cpl2.in-sample.1', 'w-circ1.3-out1-iso2.1', 'w-circ1.2-sw1.com']) {
      expect(Math.abs(vc.get(id)!), id).toBeLessThan(1e-6);
    }
  });

  it('keeps centred boxes on the grid', () => {
    for (const id of ['in1-a4k', 'out3-iso2', 'drive2-ecco', 'in1-rt']) {
      expect(byId.get(id)!.position.x % TIDY_DEFAULTS.grid, id).toBe(0);
    }
  });

  it('puts coupler cpl1 under Out 3 (out port aligned with out3-iso2), SW2 below it, In 3 feeding it from the left', () => {
    const cpl = byId.get('cpl1')!, iso = byId.get('out3-iso2')!, sw2 = byId.get('sw2')!;
    expect(Math.abs(portPosition(cpl, 'out', t)!.x - portPosition(iso, '1', t)!.x)).toBeLessThan(1e-6);
    expect(Math.abs(portPosition(sw2, 'com', t)!.x - portPosition(cpl, 'in', t)!.x)).toBeLessThan(1e-6);
    expect(sw2.position.y).toBeGreaterThan(cpl.position.y);
    expect(portPosition(cpl, 'cpl', t)!.x - portPosition(byId.get('in3-ecco')!, '2', t)!.x).toBeGreaterThanOrEqual(TIDY_DEFAULTS.sideGap);
  });

  it('puts circulator circ1 under Out 1 with In 1 entering from the left, SW1 below it', () => {
    const circ = byId.get('circ1')!;
    expect(portPosition(circ, '1', t)!.x - portPosition(byId.get('in1-ecco')!, '2', t)!.x).toBeGreaterThanOrEqual(TIDY_DEFAULTS.sideGap);
    expect(byId.get('sw1')!.position.y).toBeGreaterThan(circ.position.y);
  });

  it('keeps the 50 Ω terminations on the couplers’ iso ports clear of every wire', () => {
    for (const id of ['cpl1', 'cpl2']) expect(byId.get(id)!.terminatedPorts, id).toEqual(['iso']);
    const glyphs = ['cpl1', 'cpl2'].flatMap((id) => terminationRects(byId.get(id)!, t))
      .map((r) => ({ x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0 }));
    expect(glyphs).toHaveLength(2);
    for (const [id, route] of routeWires(t)) for (const g of glyphs) expect(routeHitsBox(route, g, 0), id).toBe(false);
  });

  it('places the drive-line coupler below SW2 (fed from port 5), the sample under it; Drive 2 reaches its cpl port clear of every element', () => {
    // cpl is on the left side (below iso, next to in): the drive line comes in from the left.
    expect(routeWiresReport(t).through.filter((x) => x.wire === 'w-drive2-ecco.2-cpl2.cpl')).toEqual([]);
    expect(Math.abs(portPosition(byId.get('sample')!, '1', t)!.x - portPosition(byId.get('cpl2')!, 'in', t)!.x)).toBeLessThan(1e-6);
    expect(byId.get('cpl2')!.position.y).toBeGreaterThan(byId.get('sw2')!.position.y);
  });

  it('aligns rows across columns', () => {
    const y = (id: string) => byId.get(id)!.position.y;
    expect(y('in1-a4k')).toBe(y('out1-hemt'));
    expect(y('in1-amxc')).toBe(y('out2-a0'));
  });

  const order = (s: Setup) => [...new Set(s.components.filter((c) => c.line).sort((a, b) => a.position.x - b.position.x).map((c) => c.line))];

  it('keeps the line order of the input by default (the user wants the lines in their order)', () => {
    expect(order(t)).toEqual(exampleSetup.lines.map((l) => l.id));
  });

  it('has at most 1 wire crossing as routed (2 with cpl at the bottom of the coupler, 3 with the previous tidy)', () => {
    expect(crossings(t)).toBeLessThanOrEqual(1);
  });

  it('reorderLines: true never adds crossings (here the input order is kept: the one crossing left is at coupler cpl2)', () => {
    // Drive 2 enters cpl2.cpl (left side) from the left, so cpl2 sits right of the Drive 2 column, while its out port
    // is fed from SW2.5 (Out 3 column, further left): the SW2 → cpl2.out wire crosses Drive 2's run into cpl. No line
    // order avoids that while Out 3 stays left of Drive 2.
    const r = tidySetup(exampleSetup, { reorderLines: true });
    expect(order(r)).toEqual(exampleSetup.lines.map((l) => l.id));
    expect(crossings(r)).toBeLessThanOrEqual(crossings(t));
    expect(crossings(r)).toBeLessThanOrEqual(1);
    const ss = (s: Setup) => wireConflicts(new Map(s.connections.map((w) => [w.id, smoothstepRoute(w, s)!]))).crossings;
    expect(ss(r)).toBeLessThanOrEqual(ss(t));
    expectSaneLayout(exampleSetup, r);
  });
});

describe('50 Ω load elements on the couplers’ iso ports (left side), the drive wires into cpl from the left', () => {
  const s = couplerLoadFixture();
  const t = tidySetup(s);
  const byId = new Map(t.components.map((c) => [c.id, c]));

  it('is sane, idempotent and deterministic', () => {
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
    const shuffled = { ...s, components: [...s.components].reverse(), connections: [...s.connections].reverse() };
    for (const c of tidySetup(shuffled).components) expect(c.position, c.id).toEqual(byId.get(c.id)!.position);
  });

  it('hangs each load in the row above its coupler, left of the iso port, with a ⊓ wire over it', () => {
    // The coupler's own row is taken on the left by the wire into cpl (In 3 / Drive 2 come in from the left).
    for (const [load, cpl] of [['term1', 'cpl1'], ['term2', 'cpl2']] as const) {
      const l = byId.get(load)!, c = byId.get(cpl)!;
      const iso = portPosition(c, 'iso', t)!;
      expect(c.position.y - l.position.y, load).toBe(TIDY_DEFAULTS.rowPitch);
      expect(l.position.x + 44 + TIDY_DEFAULTS.stubGap, load).toBeLessThanOrEqual(iso.x);
      expect(iso.x - (l.position.x + 22), load).toBeLessThan(TIDY_DEFAULTS.colPitch / 2);
      const w = t.connections.find((x) => x.to.component === load || x.from.component === load)!;
      expect(Math.min(...smoothstepRoute(w, t)!.map((q) => q.y)), load).toBe(l.position.y - 20); // ⊓ over the load
    }
  });

  it('has at most 2 wire crossings as routed, like the example with terminatedPorts', () => {
    expect(crossings(t)).toBeLessThanOrEqual(2);
  });
});

describe('the user’s case: a 12-port device fed by SW1 and SW2, SW3 unconnected', () => {
  const s = twelvePortFixture();
  const t = tidySetup(s);
  const byId = new Map(t.components.map((c) => [c.id, c]));
  const fanIn = t.connections.filter((w) => w.to.component === 'dev12').map((w) => w.id);

  it('fixture: 6 + 5 feeds, SW3 without wires', () => {
    expect(freeBottomPorts(exampleSetup, 'sw2')).toEqual(['1', '2', '3', '4', '6']);
    expect(fanIn).toHaveLength(11);
    expect(t.connections.some((w) => w.from.component === 'sw3' || w.to.component === 'sw3')).toBe(false);
  });
  it('is sane, idempotent and deterministic', () => {
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
    expect(tidySetup(s)).toEqual(t);
  });
  it('parks SW3 at the right edge of the MXC stage, in its top row', () => {
    const sw3 = byId.get('sw3')!;
    const mxc = t.components.filter((c) => c.stage === 'MXC' && c.id !== 'sw3');
    for (const c of mxc) expect(sw3.position.x, c.id).toBeGreaterThan(c.position.x + nodeWidth(c, t));
    expect(sw3.position.y).toBe(Math.min(...mxc.map((c) => c.position.y)));
  });
  it('puts the device under its feeding switches, centred between them', () => {
    const dev = byId.get('dev12')!, sw1 = byId.get('sw1')!, sw2 = byId.get('sw2')!;
    expect(dev.position.y).toBeGreaterThan(Math.max(sw1.position.y, sw2.position.y));
    const c = (i: Instance) => i.position.x + nodeWidth(i, t) / 2;
    expect(c(dev)).toBeGreaterThan(c(sw1));
    expect(c(dev)).toBeLessThan(c(sw2));
  });
  it('has no crossings among the fan-in wires (router and smoothstep)', () => {
    expect(crossings(t, fanIn)).toBe(0);
    const ss = new Map(fanIn.map((id) => [id, smoothstepRoute(t.connections.find((w) => w.id === id)!, t)!]));
    expect(wireConflicts(ss).crossings).toBe(0);
  });
  it('leaves room between the switch row and the device row for the 11 horizontal runs', () => {
    const dev = byId.get('dev12')!, sw2 = byId.get('sw2')!;
    expect(dev.position.y - (sw2.position.y + nodeHeight(sw2, t))).toBeGreaterThanOrEqual(12 * TIDY_DEFAULTS.trackSpacing);
  });
  it('has at most 3 wire crossings as routed (72 with the previous tidy)', () => {
    expect(crossings(t)).toBeLessThanOrEqual(3);
  });
});

describe('a device with 6 ports on the left and 6 on the right', () => {
  const s = sidePortFixture();
  const t = tidySetup(s);
  const byId = new Map(t.components.map((c) => [c.id, c]));
  it('is sane and idempotent', () => {
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
  });
  it('sits between its feeders, each entering on its own side', () => {
    const dev = byId.get('dev26')!;
    const l = portPosition(dev, 'L1', t)!, r = portPosition(dev, 'R1', t)!;
    expect(l.x - portPosition(byId.get('in2-ecco')!, '2', t)!.x).toBeGreaterThanOrEqual(TIDY_DEFAULTS.sideGap);
    expect(portPosition(byId.get('out2-iso2')!, '1', t)!.x - r.x).toBeGreaterThanOrEqual(TIDY_DEFAULTS.sideGap);
    expect(dev.position.y).toBeGreaterThan(byId.get('out2-iso2')!.position.y);
  });
});

// ── small hand-made setups ───────────────────────────────────────────────
const stages: Setup['stages'] = [
  { id: 'RT', label: 'RT', temperature: '300 K', height: 200 },
  { id: 'MXC', label: 'MXC', temperature: '10 mK', height: 400 },
];
const mk = (components: Instance[], connections: Setup['connections']): Setup => ({
  schema: SETUP_SCHEMA, id: 't', name: 't', stages, lines: [
    { id: 'a', label: 'A', role: 'input' }, { id: 'b', label: 'B', role: 'output' }, { id: 'c', label: 'C', role: 'other' },
  ], components, connections, parts: [], cables: [], files: {},
});
const at = (x: number, y: number) => ({ x, y });

describe('tidySetup on small setups', () => {
  // Line A: terminal → attenuator → coupler.cpl (left). Line B: terminal → attenuator → coupler.out (top).
  const s = mk([
    { id: 'a-rt', type: 'terminal', line: 'a', stage: 'RT', position: at(3, 17) },
    { id: 'a-att', type: 'attenuator', line: 'a', stage: 'MXC', position: at(10, 230) },
    { id: 'b-rt', type: 'terminal', line: 'b', stage: 'RT', position: at(240, 40) },
    { id: 'b-att', type: 'attenuator', line: 'b', stage: 'MXC', position: at(250, 260), flip: true },
    { id: 'cpl', type: 'coupler', stage: 'MXC', position: at(150, 390) },
    { id: 'lonely', type: 'termination', stage: 'MXC', position: at(900, 333) },
  ], [
    { id: 'w1', from: { component: 'a-rt', port: 'p' }, to: { component: 'a-att', port: '1' } },
    { id: 'w2', from: { component: 'b-rt', port: 'p' }, to: { component: 'b-att', port: '2' } },
    { id: 'w3', from: { component: 'a-att', port: '2' }, to: { component: 'cpl', port: 'cpl' } },
    { id: 'w4', from: { component: 'cpl', port: 'out' }, to: { component: 'b-att', port: '1' } },
  ]);
  const t = tidySetup(s);
  const byId = new Map(t.components.map((c) => [c.id, c]));

  it('is sane and idempotent', () => {
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
  });

  it('aligns the coupler out port exactly with its neighbour', () => {
    const d = portPosition(byId.get('cpl')!, 'out', t)!.x - portPosition(byId.get('b-att')!, '1', t)!.x;
    expect(Math.abs(d)).toBeLessThan(1e-6);
    expect(byId.get('cpl')!.position.x % TIDY_DEFAULTS.grid).not.toBe(0); // off-grid on purpose
  });

  it('uses the minimum column pitch, keeps left-to-right order, parks the unconnected load on the right', () => {
    const centre = (id: string) => byId.get(id)!.position.x + 22;
    expect(centre('b-att') - centre('a-att')).toBe(TIDY_DEFAULTS.colPitch);
    expect(centre('lonely')).toBeGreaterThan(centre('b-att'));
    expect(centre('a-rt')).toBe(centre('a-att'));
  });

  it('removes empty rows and shrinks stages to fit', () => {
    const empty = mk([{ id: 'x', type: 'attenuator', line: 'a', stage: 'MXC', position: at(0, 580) }], []);
    const e = tidySetup(empty);
    expect(e.stages[0].height).toBe(MIN_STAGE);
    expect(e.components[0].position.y).toBe(e.stages[0].height + TIDY_DEFAULTS.padTop);
    expect(e.stages[1].height).toBeLessThan(150);
  });

  it('keeps top-to-bottom order of elements that share a level in one column', () => {
    const two = mk([
      { id: 'p', type: 'attenuator', line: 'a', stage: 'MXC', position: at(0, 250) },
      { id: 'q', type: 'attenuator', line: 'a', stage: 'MXC', position: at(5, 260) },
    ], []);
    const r = tidySetup(two);
    expect(r.components[1].position.y - r.components[0].position.y).toBe(TIDY_DEFAULTS.rowPitch);
    expectSaneLayout(two, r);
  });

  it('spreads terminations on switch outputs in port order under the switch, without crossings', () => {
    const sw: Instance = { id: 'sw', type: 'switch', line: 'a', stage: 'MXC', params: { throws: 4 }, position: at(0, 250) };
    const loads = ['l1', 'l2', 'l3', 'l4'].map((id, i): Instance => ({ id, type: 'termination', stage: 'MXC', position: at(400 - 90 * i, 300 + 7 * i) }));
    const fan = mk([sw, ...loads], loads.map((l, i) => ({ id: `w-${l.id}`, from: { component: 'sw', port: String(i + 1) }, to: { component: l.id, port: 'p' } })));
    const r = tidySetup(fan);
    expectSaneLayout(fan, r);
    const x = (id: string) => r.components.find((c) => c.id === id)!.position.x;
    expect(x('l1')).toBeLessThan(x('l2'));
    expect(x('l2')).toBeLessThan(x('l3'));
    expect(x('l3')).toBeLessThan(x('l4'));
    expect(crossings(r)).toBe(0);
    expect(tidySetup(r)).toEqual(r);
  });

  it('accepts a per-element label width', () => {
    const wide = tidySetup(s, { labelWidth: (inst) => (inst.id === 'a-att' ? 400 : 0) });
    const c = (id: string) => wide.components.find((q) => q.id === id)!.position.x;
    expect(c('b-att') - c('a-att')).toBeGreaterThanOrEqual(44 + 400);
    // only the row holding the wide label is affected: the RT terminals may still be colPitch apart
    const narrow = tidySetup(s, { labelWidth: 0 });
    const n = (id: string) => narrow.components.find((q) => q.id === id)!.position.x;
    expect(n('b-att') - n('a-att')).toBe(TIDY_DEFAULTS.colPitch);
  });
});

describe('compact preset', () => {
  it('is sane on the example setup and more compact than the editor preset', () => {
    const c = tidySetup(exampleSetup, TIDY_COMPACT);
    const e = tidySetup(exampleSetup);
    expect(withoutLayout(c)).toEqual(withoutLayout(exampleSetup));
    expect(tidySetup(c, TIDY_COMPACT)).toEqual(c);
    const h = (s: Setup) => s.stages.reduce((a, st) => a + st.height, 0);
    const w = (s: Setup) => Math.max(...s.components.map((q) => q.position.x)) - Math.min(...s.components.map((q) => q.position.x));
    expect(h(c)).toBeLessThan(h(e));
    expect(w(c)).toBeLessThan(w(e));
    expect(layoutReport(c).boxOverlaps).toEqual([]);
  });
});

describe('tidySetup with DC looms', () => {
  const s = insertDcLooms(exampleSetup).setup;
  const t = tidySetup(s);
  it('is sane (incl. no wire through a node) and idempotent', () => {
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
  });
  it('keeps every loom a straight column', () => {
    const loom = verticalCapable(t).filter(({ a, b }) => a.line?.startsWith('dc') && a.line === b.line);
    expect(loom.length).toBeGreaterThan(0);
    for (const { w, dx } of loom) expect(dx, w.id).toBe(0);
  });
  it('hangs a DC coil straight under its breakout pair (both pins)', () => {
    const f = dcLoomFixture();
    const r = tidySetup(f);
    expectSaneLayout(f, r);
    expect(tidySetup(r)).toEqual(r);
    const ws = r.connections.filter((c) => c.to.component === 'coil1');
    expect(ws.map((w) => w.to.port).sort()).toEqual(['a', 'b']);
    for (const w of ws) {
      const a = portPosition(r.components.find((c) => c.id === w.from.component)!, w.from.port, r)!;
      const b = portPosition(r.components.find((c) => c.id === 'coil1')!, w.to.port, r)!;
      expect(Math.abs(a.x - b.x)).toBeLessThan(1e-6);
      expect(b.y).toBeGreaterThan(a.y);
    }
  });
});

describe('stub placement fallbacks (load on a top port)', () => {
  // Line b: attenuator → port 1 of a device with two top ports; a 50 Ω load on its port 2. (Until the coupler got
  // its iso port on the left side, these used the coupler's iso port; a top port keeps them on the top-stub slots.)
  const base = (extra: Instance[], wires: Setup['connections'], feed = 'b-att') => mk([
    { id: 'b-att', type: 'attenuator', line: 'b', stage: 'MXC', position: at(185, 250) },
    { id: 'cpl', type: 'device', params: { ports: 2 }, stage: 'MXC', position: at(180, 430) },
    { id: 'load', type: 'termination', stage: 'MXC', position: at(140, 340) },
    ...extra,
  ], [
    { id: 'w-feed-cpl', from: { component: feed, port: '2' }, to: { component: 'cpl', port: '1' } },
    { id: 'w-load', from: { component: 'load', port: 'p' }, to: { component: 'cpl', port: '2' } },
    ...wires,
  ]);
  const y = (s: Setup, id: string) => s.components.find((c) => c.id === id)!.position.y;

  it('uses a new row when the slot above the host is taken in its column', () => {
    const s = base([{ id: 'b-iso', type: 'isolator', line: 'b', stage: 'MXC', position: at(185, 340) }], [
      { id: 'w-att-iso', from: { component: 'b-att', port: '2' }, to: { component: 'b-iso', port: '1' } },
    ], 'b-iso');
    const t = tidySetup(s);
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
    expect(y(t, 'cpl') - y(t, 'load')).toBe(TIDY_DEFAULTS.rowPitch);
    expect(y(t, 'load') - y(t, 'b-iso')).toBe(TIDY_DEFAULTS.rowPitch);
  });

  it('keeps the load clear of a wire that runs past the slot', () => {
    // a-att (column a, row 0) → bias tee dc port (column c, row 1): its horizontal leg crosses column b at row 1.
    const s = base([
      { id: 'a-att', type: 'attenuator', line: 'a', stage: 'MXC', position: at(0, 250) },
      { id: 'bt', type: 'biastee', line: 'c', stage: 'MXC', position: at(370, 340) },
    ], [
      { id: 'w-a-bt', from: { component: 'a-att', port: '2' }, to: { component: 'bt', port: 'dc' } },
    ]);
    const t = tidySetup(s);
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
    expect(y(t, 'load')).toBeLessThan(y(t, 'cpl'));
  });
});

describe('stub on a side port: a load on a coupler’s iso port (left)', () => {
  // Line b: attenuator → coupler.out (top); the load on iso (left, next to out).
  const base = (extra: Instance[], wires: Setup['connections']) => mk([
    { id: 'b-att', type: 'attenuator', line: 'b', stage: 'MXC', position: at(185, 250) },
    { id: 'cpl', type: 'coupler', stage: 'MXC', position: at(180, 430) },
    { id: 'load', type: 'termination', stage: 'MXC', position: at(140, 340) },
    ...extra,
  ], [
    { id: 'w-feed-cpl', from: { component: 'b-att', port: '2' }, to: { component: 'cpl', port: 'out' } },
    { id: 'w-load', from: { component: 'load', port: 'p' }, to: { component: 'cpl', port: 'iso' } },
    ...wires,
  ]);
  const pos = (s: Setup, id: string) => s.components.find((c) => c.id === id)!.position;
  const check = (s: Setup) => {
    const t = tidySetup(s);
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
    const iso = portPosition(t.components.find((c) => c.id === 'cpl')!, 'iso', t)!;
    expect(pos(t, 'load').x + 44 + TIDY_DEFAULTS.sideGap).toBeLessThanOrEqual(iso.x); // left of the coupler
    return t;
  };

  it('sits in the coupler’s row while cpl is free', () => {
    const t = check(base([], []));
    expect(pos(t, 'load').y).toBe(pos(t, 'cpl').y);
  });

  it('moves to the row above when a wire comes into cpl from the left (it would run through the load)', () => {
    const t = check(base([{ id: 'a-att', type: 'attenuator', line: 'a', stage: 'MXC', position: at(0, 250) }],
      [{ id: 'w-a-cpl', from: { component: 'a-att', port: '2' }, to: { component: 'cpl', port: 'cpl' } }]));
    expect(pos(t, 'cpl').y - pos(t, 'load').y).toBe(TIDY_DEFAULTS.rowPitch);
    expect(pos(t, 'a-att').x + 44).toBeLessThanOrEqual(pos(t, 'load').x); // In from the left, past the load
  });
});

describe('room-temperature equipment above the lines', () => {
  const s = rtEquipmentFixture();
  const t = tidySetup(s);
  const byId = new Map(t.components.map((c) => [c.id, c]));
  const RT_EQUIPMENT = ['vna', 'opx', 'octave', 'rtamp', 'vsrc'];
  const terminals = t.components.filter((c) => c.type === 'terminal');
  const conn = t.components.find((c) => c.type === 'dcbreakout' && c.stage === 'RT')!; // RT breakout box (flipped)
  const cxOf = (c: Instance) => c.position.x + nodeWidth(c, t) / 2;
  const px = (id: string, p: string) => portPosition(byId.get(id)!, p, t)!.x;

  it('is sane (no overlaps, no wire through a box), idempotent and deterministic', () => {
    expectSaneLayout(s, t);
    expect(tidySetup(t)).toEqual(t);
    const shuffled = { ...s, components: [...s.components].reverse(), connections: [...s.connections].reverse() };
    expect(tidySetup(shuffled).components.map((c) => c.position)).toEqual(
      shuffled.components.map((c) => byId.get(c.id)!.position));
  });

  it('keeps the RT equipment in the RT band, above the line terminals; terminals and the RT breakout share one row', () => {
    const y0 = terminals[0].position.y;
    for (const c of [...terminals, conn]) expect(c.position.y, c.id).toBe(y0);
    for (const id of RT_EQUIPMENT) {
      const c = byId.get(id)!;
      expect(c.stage, id).toBe('RT');
      expect(c.position.y + nodeHeight(c, t), id).toBeLessThan(y0);
    }
    expect(t.stages[0].height).toBeGreaterThan(s.stages[0].height); // the RT band grew to fit
  });

  it('keeps the line order', () => {
    const order = [...new Set(t.components.filter((c) => c.line).sort((a, b) => a.position.x - b.position.x).map((c) => c.line))];
    expect(order).toEqual(s.lines.map((l) => l.id));
  });

  it('stacks the Octave straight under the OPX+ (AO/I-Q wires vertical) and centres them over the lines they feed', () => {
    for (const [a, b] of [['ao1', 'i1'], ['ao4', 'q2'], ['ai1', 'ifout1']]) expect(Math.abs(px('opx', a) - px('octave', b)), a).toBeLessThan(1e-6);
    const oc = cxOf(byId.get('octave')!);
    expect(oc).toBeGreaterThan(cxOf(byId.get('in2-rt')!));
    expect(oc).toBeLessThan(cxOf(byId.get('out2-rt')!));
  });

  it('puts the RT amplifier straight above Out 2, the DC source straight above its breakout pins, the VNA between In 1 and Out 1', () => {
    expect(Math.abs(px('rtamp', '1') - px('out2-rt', 'rt'))).toBeLessThan(1e-6);
    expect(Math.abs(px('vsrc', 'out1p') - px(conn.id, 'pin1'))).toBeLessThan(1e-6);
    expect(Math.abs(px('vsrc', 'out1n') - px(conn.id, 'pin2'))).toBeLessThan(1e-6);
    const v = cxOf(byId.get('vna')!);
    expect(v).toBeGreaterThan(cxOf(byId.get('in1-rt')!));
    expect(v).toBeLessThan(cxOf(byId.get('out1-rt')!));
  });

  it('stacks a chain instrument → variable attenuator → RT amplifier → terminal vertically above its line', () => {
    const c = structuredClone(exampleSetup);
    const add = (id: string, type: string, x: number, y: number): Instance => ({ id, type, stage: 'RT', position: { x, y } });
    const chain: Setup = {
      ...c,
      components: [...c.components, add('vna', 'vna2', 900, 0), add('va', 'varatt', 30, 40), add('amp', 'rtamp', 700, 20)],
      connections: [...c.connections,
        { id: 'c1', from: { component: 'vna', port: 'p1' }, to: { component: 'va', port: '1' } },
        { id: 'c2', from: { component: 'va', port: '2' }, to: { component: 'amp', port: '1' } },
        { id: 'c3', from: { component: 'amp', port: '2' }, to: { component: 'in3-rt', port: 'rt' } }],
    };
    const r = tidySetup(chain);
    expectSaneLayout(chain, r);
    expect(tidySetup(r)).toEqual(r);
    const P = (id: string, p: string) => portPosition(r.components.find((q) => q.id === id)!, p, r)!;
    for (const [a, ap, b, bp] of [['vna', 'p1', 'va', '1'], ['va', '2', 'amp', '1'], ['amp', '2', 'in3-rt', 'rt']]) {
      expect(Math.abs(P(a, ap).x - P(b, bp).x), `${a}-${b}`).toBeLessThan(1e-6);
      expect(P(a, ap).y, `${a}-${b}`).toBeLessThan(P(b, bp).y);
    }
    // the other terminals stay in the terminals' row
    const ys = new Set(r.components.filter((q) => q.type === 'terminal').map((q) => q.position.y));
    expect(ys.size).toBe(1);
  });

  it('compact (publication) preset: no overlapping boxes, equipment above the terminals', () => {
    const c = tidySetup(s, TIDY_COMPACT);
    expect(layoutReport(c).boxOverlaps).toEqual([]);
    expect(tidySetup(c, TIDY_COMPACT)).toEqual(c);
    const y0 = c.components.find((q) => q.type === 'terminal')!.position.y;
    for (const id of RT_EQUIPMENT) {
      const q = c.components.find((x) => x.id === id)!;
      expect(q.position.y + nodeHeight(q, c), id).toBeLessThan(y0);
    }
  });
});
