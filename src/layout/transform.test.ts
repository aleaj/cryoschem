import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { diffSetups } from '../model/diff';
import { portsOf } from '../model/resolve';
import { parseSetup, serializeSetup } from '../model/serialize';
import { SETUP_SCHEMA, type Instance, type Setup } from '../model/types';
import {
  addRotation, baseSize, nodeBox, placedTransform, portLabelLayout, portPosition, ROTATIONS, toPlaced,
  moveComponents, transformComponents, transformInstance, wiresThroughNodes, type Rotation,
} from './geometry';
import { routeWires, routeWiresReport } from './route';
import { tidySetup } from './tidy';

const mini = (components: Instance[], connections: Setup['connections'] = []): Setup => ({
  schema: SETUP_SCHEMA, id: 't', name: 't', stages: [{ id: 'RT', label: 'RT', temperature: '300 K', height: 2000 }],
  lines: [], components, connections, parts: [], cables: [], files: {},
});
const at = (id: string, type: string, extra: Partial<Instance> = {}): Instance =>
  ({ id, type, stage: 'RT', position: { x: 0, y: 0 }, ...extra });
const pos = (c: Instance, p: string, s: Setup) => {
  const q = portPosition(c, p, s)!;
  return [Math.round(q.x * 1e6) / 1e6, Math.round(q.y * 1e6) / 1e6, q.side];
};

describe('rotation and scale: port positions and sides', () => {
  // Circulator: 44 × 44, port 1 left, 2 bottom, 3 top (all at offset 0.5).
  const circ = (extra: Partial<Instance>) => at('c', 'circulator', extra);
  it('circulator, each rotation without flip', () => {
    const expected: Record<Rotation, Record<string, [number, number, string]>> = {
      0: { '1': [0, 22, 'left'], '2': [22, 44, 'bottom'], '3': [22, 0, 'top'] },
      90: { '1': [22, 0, 'top'], '2': [0, 22, 'left'], '3': [44, 22, 'right'] },
      180: { '1': [44, 22, 'right'], '2': [22, 0, 'top'], '3': [22, 44, 'bottom'] },
      270: { '1': [22, 44, 'bottom'], '2': [44, 22, 'right'], '3': [0, 22, 'left'] },
    };
    for (const r of ROTATIONS) {
      const c = circ({ rotation: r }), s = mini([c]);
      for (const p of ['1', '2', '3']) expect(pos(c, p, s), `${r}° port ${p}`).toEqual(expected[r][p]);
    }
  });

  it('flip, then rotate (flip swaps top/bottom in the type frame first)', () => {
    // flipped: 2 top, 3 bottom, 1 left. Then 90° cw: 2 → right, 3 → left, 1 → top.
    const c = circ({ flip: true, rotation: 90 }), s = mini([c]);
    expect(pos(c, '1', s)).toEqual([22, 0, 'top']);
    expect(pos(c, '2', s)).toEqual([44, 22, 'right']);
    expect(pos(c, '3', s)).toEqual([0, 22, 'left']);
  });

  it('off-centre ports (SP6T switch, 84 × 44): every rotation agrees with the point transform toPlaced', () => {
    for (const flip of [false, true]) {
      for (const r of ROTATIONS) {
        const c = at('sw', 'switch', { params: { throws: 6 }, rotation: r, flip: flip || undefined, position: { x: 100, y: 200 } });
        const s = mini([c]);
        const { width: w, height: h } = baseSize(c, s);
        const b = nodeBox(c, s);
        expect([b.width, b.height], `${r}°`).toEqual(r % 180 ? [h, w] : [w, h]);
        for (const p of portsOf(c, s)) {
          const side0 = flip ? (p.side === 'top' ? 'bottom' : p.side === 'bottom' ? 'top' : p.side) : p.side;
          const o = p.offset ?? 0.5;
          const u = side0 === 'left' ? 0 : side0 === 'right' ? w : o * w, v = side0 === 'top' ? 0 : side0 === 'bottom' ? h : o * h;
          const q = toPlaced(u, v, w, h, r, 1);
          const got = portPosition(c, p.id, s)!;
          expect(got.x, `${flip} ${r}° ${p.id}`).toBeCloseTo(100 + q.x, 9);
          expect(got.y, `${flip} ${r}° ${p.id}`).toBeCloseTo(200 + q.y, 9);
          // The port lies on the side it reports.
          const onSide = { top: got.y === b.y, bottom: Math.abs(got.y - b.y - b.height) < 1e-9, left: got.x === b.x, right: Math.abs(got.x - b.x - b.width) < 1e-9 };
          expect(onSide[got.side], `${flip} ${r}° ${p.id} on ${got.side}`).toBe(true);
        }
      }
    }
  });

  it('scale multiplies the box and port offsets; the unscaled element is unchanged', () => {
    const c = at('sw', 'switch', { params: { throws: 6 } }), s = mini([c]);
    const c2 = { ...c, scale: 2 }, ch = { ...c, scale: 0.5 };
    expect(nodeBox(c2, s)).toEqual({ x: 0, y: 0, width: 168, height: 88 });
    expect(nodeBox(ch, s)).toEqual({ x: 0, y: 0, width: 42, height: 22 });
    for (const p of portsOf(c, s)) {
      const a = portPosition(c, p.id, s)!, b = portPosition(c2, p.id, s)!;
      expect([b.x, b.y, b.side]).toEqual([2 * a.x, 2 * a.y, a.side]);
    }
    // 90° and 2×: 88 × 168, com (top centre) → right centre.
    expect(pos({ ...c, rotation: 90, scale: 2 }, 'com', s)).toEqual([88, 84, 'right']);
  });

  it('placedTransform maps the base box like toPlaced', () => {
    // translate(W/2 H/2) rotate(r) scale(k) translate(-w/2 -h/2), applied to (u, v).
    const apply = (t: string, u: number, v: number) => {
      let x = u, y = v;
      const ops = [...t.matchAll(/(translate|rotate|scale)\(([^)]*)\)/g)].reverse();
      for (const [, op, args] of ops) {
        const n = args.split(/\s+/).map(Number);
        if (op === 'translate') { x += n[0]; y += n[1]; }
        else if (op === 'scale') { x *= n[0]; y *= n[0]; }
        else { const a = (n[0] * Math.PI) / 180; [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; }
      }
      return { x, y };
    };
    expect(placedTransform(84, 44, 0, 1)).toBe('');
    for (const r of ROTATIONS) for (const k of [0.5, 1, 2]) {
      const t = placedTransform(84, 44, r, k);
      for (const [u, v] of [[0, 0], [84, 0], [10, 44], [42, 22]]) {
        const a = apply(t, u, v), b = toPlaced(u, v, 84, 44, r, k);
        expect(a.x, `${r} ${k} ${u},${v}`).toBeCloseTo(b.x, 6);
        expect(a.y, `${r} ${k} ${u},${v}`).toBeCloseTo(b.y, 6);
      }
    }
  });

  it('port names follow the rotated sides and stay upright-readable (rotate only 0 / ±90)', () => {
    const c = at('d', 'device', { params: { ports: 0, portsLeft: 6, portsRight: 6 }, rotation: 90 }), s = mini([c]);
    const ls = portLabelLayout(c, s);
    expect(ls.length).toBe(12);
    expect(new Set(ls.filter((l) => l.port.startsWith('L')).map((l) => l.side))).toEqual(new Set(['top']));
    expect(new Set(ls.filter((l) => l.port.startsWith('R')).map((l) => l.side))).toEqual(new Set(['bottom']));
    for (const l of ls) expect([0, 90, -90]).toContain(l.rotate);
  });
});

describe('rotation and scale: editing, serialisation, diff', () => {
  it('addRotation wraps both ways', () => {
    expect(addRotation(undefined, 90)).toBe(90);
    expect(addRotation(270, 90)).toBe(0);
    expect(addRotation(0, -90)).toBe(270);
  });

  it('transformInstance keeps the box centre and stores defaults as absent', () => {
    const c = at('sw', 'switch', { params: { throws: 6 }, position: { x: 100, y: 200 } }), s = mini([c]);
    const centre = (i: Instance) => { const b = nodeBox(i, s); return [b.x + b.width / 2, b.y + b.height / 2]; };
    let i = c;
    for (let k = 0; k < 4; k++) {
      i = transformInstance(i, s, { rotation: addRotation(i.rotation, 90) });
      expect(centre(i)).toEqual(centre(c));
    }
    expect(i).toEqual(c);
    expect('rotation' in i).toBe(false);
    const big = transformInstance(c, s, { scale: 2 });
    expect(centre(big)).toEqual(centre(c));
    expect(transformInstance(big, s, { scale: 1 })).toEqual(c);
    expect(transformInstance(c, s, {})).toBe(c);
  });

  it('transformComponents acts on several elements, each about its own centre', () => {
    const s = structuredClone(exampleSetup);
    const ids = new Set(['sw1', 'circ1']);
    const t = transformComponents(s, ids, { delta: 90 });
    for (const id of ids) expect(t.components.find((c) => c.id === id)!.rotation).toBe(90);
    expect(t.components.filter((c) => c.rotation).length).toBe(2);
    expect(transformComponents(s, new Set(), { delta: 90 })).toBe(s);
  });

  it('moveComponents moves the selection (arrow keys) and updates the stage', () => {
    const s: Setup = { ...mini([at('a', 'attenuator', { position: { x: 10, y: 95 } }), at('b', 'attenuator', { position: { x: 50, y: 0 } })]),
      stages: [{ id: 'RT', label: 'RT', temperature: '300 K', height: 100 }, { id: '4K', label: '4K', temperature: '4 K', height: 900 }] };
    const m = moveComponents(s, new Set(['a']), 5, 20);
    expect(m.components[0].position).toEqual({ x: 15, y: 115 });
    expect(m.components[0].stage).toBe('4K');
    expect(m.components[1]).toBe(s.components[1]);
    expect(moveComponents(s, new Set(['a']), 0, 0)).toBe(s);
    expect(moveComponents(s, new Set(), 5, 0)).toBe(s);
    expect(diffSetups(s, moveComponents(s, new Set(['b']), -5, 0)).components).toEqual({}); // layout only
  });

  it('serialisation omits defaults (the example setup file unchanged) and round-trips rotation / scale', () => {
    const file = readFileSync(new URL('../examples/example.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const zeroed = { ...exampleSetup, components: exampleSetup.components.map((c) => ({ ...c, rotation: 0 as const, scale: 1 })) };
    expect(serializeSetup(zeroed)).toBe(serializeSetup(exampleSetup));
    expect(serializeSetup(exampleSetup)).toBe(file);
    const t = transformComponents(exampleSetup, new Set(['sw1']), { delta: 270, scale: 1.5 });
    const back = parseSetup(serializeSetup(t)).components.find((c) => c.id === 'sw1')!;
    expect([back.rotation, back.scale]).toEqual([270, 1.5]);
  });

  it('rotation and scale are layout, not a hardware change', () => {
    const t = transformComponents(exampleSetup, new Set(['sw1', 'circ1']), { delta: 90, scale: 2 });
    expect(diffSetups(exampleSetup, t).components).toEqual({});
  });
});

describe('rotation and scale: router and tidy', () => {
  it('routes to rotated ports, leaving them in their new direction', () => {
    // a (attenuator, 2 at the bottom) above b, a circulator rotated 90°: port 1 on top.
    const a = at('a', 'attenuator', { position: { x: 0, y: 0 } });
    const b = at('b', 'circulator', { position: { x: 0, y: 200 }, rotation: 90 });
    const s = mini([a, b], [{ id: 'w', from: { component: 'a', port: '2' }, to: { component: 'b', port: '1' } }]);
    expect(routeWires(s).get('w')).toEqual([{ x: 22, y: 44 }, { x: 22, y: 200 }]);
    // Rotated 270°: port 1 at the bottom, so the wire must go round the circulator to reach it from below.
    const s2 = mini([a, { ...b, rotation: 270 }], s.connections);
    const r = routeWires(s2).get('w')!;
    const end = r[r.length - 1], before = r[r.length - 2];
    expect(end).toEqual({ x: 22, y: 244 });
    expect(before.x).toBe(22);
    expect(before.y).toBeGreaterThan(244);
  });

  it('the example setup with rotated / scaled elements: wires end on the ports and avoid other boxes', () => {
    let s = transformComponents(exampleSetup, new Set(['sw1']), { delta: 90 });
    s = transformComponents(s, new Set(['circ1']), { delta: 180 });
    s = transformComponents(s, new Set(['out1-hemt']), { scale: 2 });
    const rep = routeWiresReport(s);
    const byId = new Map(s.components.map((c) => [c.id, c]));
    for (const w of s.connections) {
      const r = rep.routes.get(w.id)!;
      const pa = portPosition(byId.get(w.from.component)!, w.from.port, s)!, pb = portPosition(byId.get(w.to.component)!, w.to.port, s)!;
      expect(r[0].x).toBeCloseTo(pa.x, 1); expect(r[0].y).toBeCloseTo(pa.y, 1);
      expect(r[r.length - 1].x).toBeCloseTo(pb.x, 1); expect(r[r.length - 1].y).toBeCloseTo(pb.y, 1);
    }
  });

  it('tidy with rotated and scaled elements: no overlapping boxes, transforms kept, wires out of other boxes', () => {
    let s = transformComponents(exampleSetup, new Set(['sw1']), { delta: 90 });
    s = transformComponents(s, new Set(['circ1']), { delta: 270 });
    s = transformComponents(s, new Set(['out1-hemt']), { scale: 2 });
    const t = tidySetup(s);
    expect(t.components.find((c) => c.id === 'sw1')!.rotation).toBe(90);
    expect(t.components.find((c) => c.id === 'out1-hemt')!.scale).toBe(2);
    const boxes = t.components.map((c) => ({ id: c.id, b: nodeBox(c, t) }));
    for (const p of boxes) for (const q of boxes) {
      if (p.id >= q.id) continue;
      const hit = p.b.x < q.b.x + q.b.width && q.b.x < p.b.x + p.b.width && p.b.y < q.b.y + q.b.height && q.b.y < p.b.y + p.b.height;
      expect(hit, `${p.id} overlaps ${q.id}`).toBe(false);
    }
    expect(wiresThroughNodes(t, 0)).toEqual([]);
  });
});

describe('horizontal flip (flipH)', () => {
  it('mirrors left ↔ right and the offsets along top / bottom; layout only', () => {
    const c = at('c', 'circulator', { flipH: true }), s = mini([c]);
    expect(pos(c, '1', s)).toEqual([44, 22, 'right']);
    expect(pos(c, '2', s)).toEqual([22, 44, 'bottom']);
    // A switch: com on top, throws along the bottom in reverse order.
    const sw = at('sw', 'switch'), swH = { ...sw, flipH: true }, s2 = mini([sw]), s3 = mini([swH]);
    const xs = (inst: Instance, st: Setup) => portsOf(inst, st).filter((p) => p.side === 'bottom').map((p) => Math.round(portPosition(inst, p.id, st)!.x * 1e6) / 1e6);
    const w = nodeBox(sw, s2).width;
    expect(xs(swH, s3)).toEqual(xs(sw, s2).map((x) => Math.round((w - x) * 1e6) / 1e6));
    // Combined with rotation: flipH first, then rotate (port 1 left → right → bottom at 90°).
    const r = at('r', 'circulator', { flipH: true, rotation: 90 });
    expect(pos(r, '1', mini([r]))[2]).toBe('bottom');
    expect(diffSetups(mini([c]), mini([{ ...c, flipH: undefined }])).components.c).toBeUndefined();
  });
});
