import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { insertDcLooms } from '../library/templates';
import { portsOf } from '../model/resolve';
import { serializeSetup } from '../model/serialize';
import { SETUP_SCHEMA, type Instance, type Setup } from '../model/types';
import { nodeBox, portPosition, routeHitsBox, wiresThroughNodes, type Pt } from './geometry';
import { wireOverlap } from './layoutMetrics';
import { collinearOverlaps, longestSegmentMid, ROUTE_DEFAULTS, roundedPath, routeWires, routeWiresReport } from './route';
import { tidySetup } from './tidy';
import { dcLoomFixture, rtEquipmentFixture, sidePortFixture, twelvePortFixture } from './tidyFixtures';

/**
 * The user's case: the example setup plus a 12-port device below SW1 / SW2, wired from every free bottom port of both
 * switches (SW2 port 5 is taken by the Drive 2 coupler), device ports 1…11 left to right.
 */
function twelvePort(): Setup {
  const s = structuredClone(exampleSetup);
  const sw1 = s.components.find((c) => c.id === 'sw1')!, sw2 = s.components.find((c) => c.id === 'sw2')!;
  s.components.push({
    id: 'dev12', type: 'device', label: 'Device', stage: 'MXC', params: { ports: 12 },
    position: { x: sw1.position.x, y: Math.max(sw1.position.y, sw2.position.y) + 120 },
  });
  const used = new Set(s.connections.flatMap((w) => [`${w.from.component}.${w.from.port}`, `${w.to.component}.${w.to.port}`]));
  let k = 1;
  for (const sw of [sw1, sw2]) {
    for (const p of portsOf(sw, s).filter((q) => q.side === 'bottom')) {
      if (used.has(`${sw.id}.${p.id}`)) continue;
      s.connections.push({ id: `w-${sw.id}.${p.id}-dev12.${k}`, from: { component: sw.id, port: p.id }, to: { component: 'dev12', port: String(k) } });
      k++;
    }
  }
  return s;
}

const looms = (s: Setup) => insertDcLooms(s, { looms: 2, pairs: 12 }).setup;

const FIXTURES: [string, () => Setup][] = [
  ['the example setup', () => exampleSetup],
  ['the example setup after tidy', () => tidySetup(exampleSetup)],
  ['12-port device', twelvePort],
  ['12-port device after tidy', () => tidySetup(twelvePort())],
  ['the example setup + 2 DC looms', () => looms(exampleSetup)],
  ['the example setup after tidy + 2 DC looms', () => looms(tidySetup(exampleSetup))],
  // tidyFixtures: new elements dropped at arbitrary positions, as after a drag from the palette
  ['12-port device dropped beside the switches', twelvePortFixture],
  ['12-port device dropped beside the switches, after tidy', () => tidySetup(twelvePortFixture())],
  ['room-temperature equipment after tidy', () => tidySetup(rtEquipmentFixture())],
  ['DC loom with a flux coil', dcLoomFixture],
  ['device with side ports', sidePortFixture],
];

/** Parallel tracks of different wires closer than this count as drawn on top of each other. */
const TOO_CLOSE = ROUTE_DEFAULTS.minTrackSpacing - 0.05;

/** Seeded PRNG (mulberry32): the same layouts on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Moves as a user would by hand: some elements nudged by up to ±dx / ±dy (5 px grid), or one dragged far. */
function jitter(s: Setup, seed: number, dx: number, dy: number, share: number): Setup {
  const r = rng(seed);
  return {
    ...s,
    components: s.components.map((c) => (r() < share
      ? { ...c, position: { x: Math.round((c.position.x + (r() - 0.5) * 2 * dx) / 5) * 5, y: Math.round((c.position.y + (r() - 0.5) * 2 * dy) / 5) * 5 } }
      : c)),
  };
}
function drag(s: Setup, seed: number): Setup {
  const r = rng(seed), k = Math.floor(r() * s.components.length);
  const dx = Math.round((r() - 0.5) * 400), dy = Math.round((r() - 0.5) * 300);
  return { ...s, components: s.components.map((c, i) => (i === k ? { ...c, position: { x: c.position.x + dx, y: c.position.y + dy } } : c)) };
}
/** Two element boxes on top of each other (their ports may coincide: not a layout the router has to untangle). */
function boxesOverlap(s: Setup): boolean {
  const b = s.components.map((c) => nodeBox(c, s));
  return b.some((p, i) => b.some((q, j) => j > i && p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height));
}

/** Proper crossings (interior points of both segments) between different wires. */
function crossings(routes: Map<string, Pt[]>): string[] {
  const segs: { id: string; p: Pt; q: Pt }[] = [];
  for (const [id, pts] of routes) for (let i = 0; i + 1 < pts.length; i++) segs.push({ id, p: pts[i], q: pts[i + 1] });
  const out: string[] = [];
  for (const a of segs) for (const b of segs) {
    if (a.id >= b.id) continue;
    const ah = a.p.y === a.q.y, bh = b.p.y === b.q.y;
    if (ah === bh) continue;
    const [h, v] = ah ? [a, b] : [b, a];
    const x = v.p.x, y = h.p.y;
    if (x > Math.min(h.p.x, h.q.x) && x < Math.max(h.p.x, h.q.x) && y > Math.min(v.p.y, v.q.y) && y < Math.max(v.p.y, v.q.y)) out.push(`${a.id} × ${b.id}`);
  }
  return out;
}

const P = (id: string, x: number, y: number, extra: Partial<Instance> = {}): Instance =>
  ({ id, type: 'attenuator', stage: 'RT', position: { x, y }, ...extra });
const mini = (components: Instance[], connections: Setup['connections']): Setup => ({
  schema: SETUP_SCHEMA, id: 't', name: 't', stages: [{ id: 'RT', label: 'RT', temperature: '300 K', height: 2000 }],
  lines: [], components, connections, parts: [], cables: [], files: {},
});

describe('routeWires', () => {
  it('is deterministic and independent of component / connection order', () => {
    const s = twelvePort();
    const a = routeWires(s);
    const shuffled = { ...s, components: [...s.components].reverse(), connections: [...s.connections].reverse() };
    const b = routeWires(shuffled);
    const sorted = (m: Map<string, Pt[]>) => JSON.stringify([...m].sort((p, q) => (p[0] < q[0] ? -1 : 1)));
    expect(sorted(b)).toBe(sorted(a));
    expect(sorted(routeWires(s))).toBe(sorted(a));
  });

  it('draws facing, aligned ports with nothing in between as one straight segment', () => {
    // attenuator: port 1 on top, port 2 at the bottom; boxes 44 × 44, ports at x + 22
    const s = mini([P('a', 0, 0), P('b', 0, 200)], [{ id: 'w', from: { component: 'a', port: '2' }, to: { component: 'b', port: '1' } }]);
    expect(routeWires(s).get('w')).toEqual([{ x: 22, y: 44 }, { x: 22, y: 200 }]);
    // reversed direction (from the lower element's top port)
    const r = mini(s.components, [{ id: 'w', from: { component: 'b', port: '1' }, to: { component: 'a', port: '2' } }]);
    expect(routeWires(r).get('w')).toEqual([{ x: 22, y: 200 }, { x: 22, y: 44 }]);
  });

  it('goes around a box in the way instead of through it', () => {
    const s = mini([P('a', 0, 0), P('m', 0, 100), P('b', 0, 300)],
      [{ id: 'w', from: { component: 'a', port: '2' }, to: { component: 'b', port: '1' } }]);
    const r = routeWires(s).get('w')!;
    expect(r.length).toBeGreaterThan(2);
    expect(routeHitsBox(r, nodeBox(s.components[1], s), 4)).toBe(false);
  });

  it('separates parallel wires that would share a track', () => {
    // two wires from the bottom ports of a and b to the top ports of c and d, crossing over sideways
    const s = mini([P('a', 0, 0), P('b', 60, 0), P('c', 300, 200), P('d', 360, 200)], [
      { id: 'w1', from: { component: 'a', port: '2' }, to: { component: 'c', port: '1' } },
      { id: 'w2', from: { component: 'b', port: '2' }, to: { component: 'd', port: '1' } },
    ]);
    const rep = routeWiresReport(s);
    expect(rep.overlaps).toEqual([]);
    expect(crossings(rep.routes)).toEqual([]);
  });

  it('separates the wires of the room-temperature equipment as dropped (elements close to / over each other)', () => {
    const rep = routeWiresReport(rtEquipmentFixture());
    expect(rep.overlaps).toEqual([]);
    expect(wireOverlap(rep.routes, TOO_CLOSE).pairs).toEqual([]);
  });

  it('separates the end segments of two ports that happen to lie on one line', () => {
    // a.2 (bottom) and b.1 (top) on x = 22, not wired to each other; both wires turn off towards the right, so
    // before the fix both end segments ran along x = 22 and overlapped. Only the stubs may stay on the port line.
    for (const gap of [150, 60]) { // 60: the ports face each other 16 apart, closer than two stubs
      const s = mini([P('a', 0, 0), P('b', 0, gap), P('x', 200, 300), P('y', 200, -300)], [
        { id: 'w1', from: { component: 'a', port: '2' }, to: { component: 'x', port: '1' } },
        { id: 'w2', from: { component: 'y', port: '2' }, to: { component: 'b', port: '1' } },
      ]);
      const rep = routeWiresReport(s);
      expect(wireOverlap(rep.routes).pairs, `gap ${gap}`).toEqual([]);
      expect(wireOverlap(rep.routes, TOO_CLOSE).pairs, `gap ${gap}`).toEqual([]);
      const w1 = rep.routes.get('w1')!, w2 = rep.routes.get('w2')!;
      // each wire still leaves / enters its port straight
      expect(w1[1].x).toBe(22); expect(w1[1].y).toBeGreaterThan(44 + 2);
      expect(w2[w2.length - 2].x).toBe(22); expect(w2[w2.length - 2].y).toBeLessThan(gap - 2);
    }
  });

  it('lets two wires on one port share only the stub', () => {
    // Several wires on one port (the validator warns about it): they meet at the port, then part.
    const s = mini([P('a', 0, 0), P('x', 200, 300), P('y', -200, 300)], [
      { id: 'w1', from: { component: 'a', port: '2' }, to: { component: 'x', port: '1' } },
      { id: 'w2', from: { component: 'a', port: '2' }, to: { component: 'y', port: '1' } },
    ]);
    const routes = routeWires(s);
    const o = wireOverlap(routes);
    expect(o.length).toBeLessThanOrEqual(ROUTE_DEFAULTS.stub);
    // the one going left stays left
    expect(routes.get('w2')![2].x).toBeLessThan(routes.get('w1')![2].x);
    expect(crossings(routes)).toEqual([]);
  });

  for (const [name, make] of FIXTURES) {
    describe(name, () => {
      const s = make();
      const rep = routeWiresReport(s);
      it('routes every drawable connection, orthogonal, simplified, on the 0.1 grid, port to port', () => {
        const byId = new Map(s.components.map((c) => [c.id, c]));
        expect(rep.routes.size).toBe(s.connections.length);
        for (const w of s.connections) {
          const r = rep.routes.get(w.id)!;
          const a = portPosition(byId.get(w.from.component)!, w.from.port, s)!, b = portPosition(byId.get(w.to.component)!, w.to.port, s)!;
          expect(r[0].x, w.id).toBeCloseTo(a.x, 1); expect(r[0].y, w.id).toBeCloseTo(a.y, 1);
          expect(r[r.length - 1].x, w.id).toBeCloseTo(b.x, 1); expect(r[r.length - 1].y, w.id).toBeCloseTo(b.y, 1);
          for (const p of r) { expect(Math.round(p.x * 10) / 10).toBe(p.x); expect(Math.round(p.y * 10) / 10).toBe(p.y); }
          for (let i = 0; i + 1 < r.length; i++) {
            const horiz = r[i].y === r[i + 1].y, vert = r[i].x === r[i + 1].x;
            expect(horiz !== vert, `${w.id}: segment ${i} must be orthogonal with length > 0`).toBe(true);
            if (i + 2 < r.length) expect(horiz === (r[i + 1].y === r[i + 2].y), `${w.id}: collinear middle point ${i + 1}`).toBe(false);
          }
        }
      });
      it('runs no wire through a node box it is not attached to', () => {
        expect(rep.through).toEqual([]);
        expect(wiresThroughNodes(s, 0)).toEqual([]);
      });
      it('leaves no collinear overlap between different wires', () => {
        expect(rep.overlaps).toEqual([]);
        expect(collinearOverlaps(rep.routes)).toEqual([]);
        expect(wireOverlap(rep.routes).pairs).toEqual([]);
      });
      it('keeps parallel tracks of different wires at least minTrackSpacing apart', () => {
        expect(wireOverlap(rep.routes, TOO_CLOSE).pairs).toEqual([]);
      });
    });
  }

  it('keeps facing aligned wires straight on the example setup after tidy', () => {
    const t = tidySetup(exampleSetup);
    const routes = routeWires(t);
    const byId = new Map(t.components.map((c) => [c.id, c]));
    let aligned = 0;
    for (const w of t.connections) {
      const a = portPosition(byId.get(w.from.component)!, w.from.port, t)!, b = portPosition(byId.get(w.to.component)!, w.to.port, t)!;
      const facing = [a.side, b.side].sort().join('/') === 'bottom/top' && Math.abs(a.x - b.x) < 1e-9
        && (a.side === 'bottom' ? b.y > a.y : a.y > b.y);
      const blocked = t.components.some((c) => c.id !== w.from.component && c.id !== w.to.component && routeHitsBox([a, b], nodeBox(c, t), 0));
      if (!facing || blocked) continue;
      aligned++;
      expect(routes.get(w.id)!.length, w.id).toBe(2);
    }
    expect(aligned).toBeGreaterThan(30);
  });

  it('routes the 12-port bundle without crossings except the one forced by the Drive 2 coupler wire', () => {
    const routes = routeWires(twelvePort());
    const bundle = crossings(routes).filter((c) => c.includes('dev12'));
    // cpl2.out enters SW2 port 5 from below, between port 6 and its target on the device: one crossing is forced.
    expect(bundle).toEqual(['w-cpl2.out-sw2.5 × w-sw2.6-dev12.11']);
  });

  it('routes DC looms as straight verticals', () => {
    const s = looms(exampleSetup);
    const loomIds = new Set(s.components.filter((c) => c.id.startsWith('dc')).map((c) => c.id));
    const routes = routeWires(s);
    const wires = s.connections.filter((w) => loomIds.has(w.from.component) && loomIds.has(w.to.component));
    expect(wires.length).toBeGreaterThan(5);
    for (const w of wires) {
      const r = routes.get(w.id)!;
      expect(r.length, w.id).toBe(2);
      expect(r[0].x, w.id).toBe(r[1].x);
    }
  });

  describe('on layouts moved by hand (seeded): no wire drawn on top of another', () => {
    const bases: [string, () => Setup][] = [
      ['the example setup', () => exampleSetup],
      ['the example setup after tidy', () => tidySetup(exampleSetup)],
      ['12-port device', twelvePortFixture],
      ['room-temperature equipment after tidy', () => tidySetup(rtEquipmentFixture())],
      ['DC loom with a flux coil after tidy', () => tidySetup(dcLoomFixture())],
    ];
    const layouts = (s: Setup) => Array.from({ length: 6 }, (_, k) => [
      jitter(s, k, 60, 40, 0.4), jitter(s, 100 + k, 20, 15, 0.8), drag(s, 200 + k),
    ]).flat().filter((t) => !boxesOverlap(t));
    for (const [name, make] of bases) {
      it(name, () => {
        const all = layouts(make());
        expect(all.length).toBeGreaterThan(10);
        for (const [k, s] of all.entries()) {
          const routes = routeWires(s);
          expect(wireOverlap(routes).pairs, `layout ${k}`).toEqual([]);
          // Where a channel is too narrow for minTrackSpacing the tracks are squeezed, but never closer than 1.
          expect(wireOverlap(routes, 1).pairs, `layout ${k}`).toEqual([]);
        }
      }, 30_000);
    }
    it('with the export track spacing', () => {
      for (const s of layouts(twelvePortFixture()).slice(0, 6)) {
        const routes = routeWires(s, { trackSpacing: 8, minTrackSpacing: 4 });
        expect(wireOverlap(routes).pairs).toEqual([]);
        expect(wireOverlap(routes, 1).pairs).toEqual([]);
      }
    }, 30_000);
    it('is deterministic', () => {
      const s = drag(twelvePortFixture(), 3);
      const shuffled = { ...s, components: [...s.components].reverse(), connections: [...s.connections].reverse() };
      const sorted = (m: Map<string, Pt[]>) => JSON.stringify([...m].sort((p, q) => (p[0] < q[0] ? -1 : 1)));
      expect(sorted(routeWires(shuffled))).toBe(sorted(routeWires(s)));
    });
  });

  it('is fast: the example setup + two 12-pair looms well under 50 ms', () => {
    for (const s of [looms(exampleSetup), looms(tidySetup(exampleSetup)), twelvePort()]) {
      routeWires(s); // warm-up (JIT)
      const t0 = performance.now();
      for (let i = 0; i < 5; i++) routeWires(s);
      const ms = (performance.now() - t0) / 5;
      expect(ms).toBeLessThan(50);
    }
  });

  it('stores nothing in the Setup', () => {
    const before = serializeSetup(exampleSetup);
    routeWires(exampleSetup);
    routeWires(tidySetup(exampleSetup));
    expect(serializeSetup(exampleSetup)).toBe(before);
    const file = readFileSync(new URL('../examples/example.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(serializeSetup(exampleSetup)).toBe(file);
  });
});

describe('roundedPath', () => {
  it('draws a straight polyline without corners', () => {
    expect(roundedPath([{ x: 0, y: 0 }, { x: 0, y: 50 }], 4)).toBe('M0 0 L0 50');
  });
  it('rounds each corner with a quadratic curve through the square corner', () => {
    expect(roundedPath([{ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 30, y: 20 }], 4)).toBe('M0 0 L0 16 Q0 20 4 20 L30 20');
  });
  it('clamps the radius to half the shorter adjacent segment', () => {
    // middle segment of 6: both corners get radius 3
    expect(roundedPath([{ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 6, y: 20 }, { x: 6, y: 40 }], 4))
      .toBe('M0 0 L0 17 Q0 20 3 20 L3 20 Q6 20 6 23 L6 40');
  });
  it('drops zero-length and collinear points first', () => {
    expect(roundedPath([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 30 }], 4)).toBe('M0 0 L0 30');
  });
});

describe('longestSegmentMid', () => {
  it('is the midpoint of the longest segment', () => {
    expect(longestSegmentMid([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 30 }])).toEqual({ x: 50, y: 10 });
  });
});

describe('wireOverlap (layoutMetrics)', () => {
  const m = (...ws: [string, [number, number][]][]) => new Map(ws.map(([id, pts]) => [id, pts.map(([x, y]) => ({ x, y }))]));
  it('sums the length along which different wires share a line', () => {
    const r = wireOverlap(m(['a', [[0, 0], [100, 0], [100, 50]]], ['b', [[40, 0], [200, 0]]], ['c', [[100, 20], [100, 80]]]));
    // a/b share y = 0 from 40 to 100; a/c share x = 100 from 20 to 50
    expect(r.pairs).toEqual([['a', 'b', 60], ['a', 'c', 30]]);
    expect(r.length).toBe(90);
  });
  it('counts nothing for crossings, end-to-end touching, or parallel tracks further apart than sep', () => {
    const routes = m(['a', [[0, 0], [100, 0]]], ['b', [[50, -50], [50, 50]]], ['c', [[100, 0], [200, 0]]], ['d', [[0, 3], [100, 3]]]);
    expect(wireOverlap(routes).length).toBe(0);
    expect(wireOverlap(routes, 2.45).length).toBe(0);
    expect(wireOverlap(routes, 3.5).pairs).toEqual([['a', 'd', 100]]);
  });
  it('ignores a wire running over itself', () => {
    expect(wireOverlap(m(['a', [[0, 0], [100, 0], [100, 10], [0, 10], [0, 0], [50, 0]]])).length).toBe(0);
  });
});
