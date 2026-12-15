/**
 * 50 Ω terminations mounted on ports (Instance.terminatedPorts): model/terminations.ts and everything that reads it
 * (serialisation, diff, validation, geometry, router, exporter, simulation).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import {
  nodeBox, portLabelLayout, portPosition, routeHitsBox, terminationGlyphs, terminationRects, termLength, TERM_GLYPH, wireRoute,
} from '../layout/geometry';
import { rightPortTextWidth } from '../layout/labelBoxes';
import { renderSetupSvg } from '../render/exportSvg';
import { buildNetwork, solveAt } from '../sim/solve';
import { abs } from '../sim/complex';
import { TerminationMark } from '../symbols/Symbol';
import { diffSetups } from './diff';
import { hiddenPortIds, portsOf } from './resolve';
import { parseSetup, serializeSetup } from './serialize';
import { acceptsWire, isTerminated, setPortTerminated, terminatedPortIds, terminationBlocker } from './terminations';
import type { Connection, Instance, Setup } from './types';
import { validateSetup } from './validate';

const inst = (id: string, type: string, extra: Partial<Instance> = {}): Instance =>
  ({ id, type, stage: 'MXC', position: { x: 400, y: 900 }, ...extra });
const wire = (id: string, a: string, ap: string, b: string, bp: string): Connection =>
  ({ id, from: { component: a, port: ap }, to: { component: b, port: bp } });
const mk = (components: Instance[], connections: Connection[] = []): Setup =>
  ({ ...structuredClone(exampleSetup), components, connections, parts: [], cables: [] });

describe('terminatedPorts in the model', () => {
  it('serialises sorted, without duplicates, omitted when empty; round-trips', () => {
    const s = mk([inst('c', 'coupler', { terminatedPorts: ['out', 'iso', 'iso'] }), inst('d', 'attenuator', { terminatedPorts: [] })]);
    const text = serializeSetup(s);
    const back = parseSetup(text);
    expect(back.components.find((c) => c.id === 'c')!.terminatedPorts).toEqual(['iso', 'out']);
    expect('terminatedPorts' in back.components.find((c) => c.id === 'd')!).toBe(false);
    expect(serializeSetup(back)).toBe(text);
  });

  it('is a hardware change in the diff (order does not matter)', () => {
    const a = mk([inst('c', 'coupler')]);
    const b = setPortTerminated(a, 'c', 'iso', true);
    expect(diffSetups(a, b).components.c?.fields?.map((f) => f.field)).toEqual(['terminatedPorts']);
    const x = mk([inst('c', 'coupler', { terminatedPorts: ['iso', 'out'] })]);
    const y = mk([inst('c', 'coupler', { terminatedPorts: ['out', 'iso'] })]);
    expect(diffSetups(x, y).components).toEqual({});
    expect(diffSetups(mk([inst('c', 'coupler', { terminatedPorts: [] })]), a).components).toEqual({});
  });

  it('only unwired RF ports can be terminated; removing always works', () => {
    const s = mk([inst('c', 'coupler'), inst('t', 'termination'), inst('coil', 'dccoil')], [wire('w', 'c', 'in', 't', 'p')]);
    expect(terminationBlocker(s.components[0], 'in', s)).toBe('has a wire');
    expect(terminationBlocker(s.components[2], 'a', s)).toBe('not an RF port');
    expect(terminationBlocker(s.components[0], 'nope', s)).toBe('no port "nope"');
    expect(setPortTerminated(s, 'c', 'in', true)).toBe(s);
    expect(setPortTerminated(s, 'coil', 'a', true)).toBe(s);
    const t = setPortTerminated(setPortTerminated(s, 'c', 'out', true), 'c', 'iso', true);
    expect(t.components[0].terminatedPorts).toEqual(['iso', 'out']);
    expect(setPortTerminated(t, 'c', 'iso', true)).toBe(t);
    const u = setPortTerminated(setPortTerminated(t, 'c', 'iso', false), 'c', 'out', false);
    expect('terminatedPorts' in u.components[0]).toBe(false);
    expect(acceptsWire(t, 'c', 'iso')).toBe(false);
    expect(acceptsWire(t, 'c', 'cpl')).toBe(true);
  });

  it('a wire wins over a listed termination (not in effect, reported by the check); terminated ports are never hidden', () => {
    const s = mk([inst('c', 'coupler', { terminatedPorts: ['in', 'iso'], hiddenPorts: ['iso', 'cpl'] }), inst('t', 'termination')],
      [wire('w', 'c', 'in', 't', 'p')]);
    const c = s.components[0];
    expect([...terminatedPortIds(c, s)]).toEqual(['iso']);
    expect(isTerminated(c, 'in', s)).toBe(false);
    expect([...hiddenPortIds(c, s)]).toEqual(['cpl']);
    expect(portsOf(c, s).map((p) => p.id)).toContain('iso');
    const errs = validateSetup(s).filter((p) => p.level === 'error').map((p) => p.message);
    expect(errs).toEqual(['port c.in has a 50 Ω termination (terminatedPorts) and a wire: remove one of them']);
  });

  it('the check rejects a termination on a DC port and warns about an unknown port', () => {
    const s = mk([inst('coil', 'dccoil', { terminatedPorts: ['a', 'zz'] })]);
    const p = validateSetup(s).filter((x) => x.where === 'element coil').map((x) => `${x.level}: ${x.message}`);
    expect(p).toContain('error: terminatedPorts: port "a" is not an RF port (a 50 Ω termination needs one)');
    expect(p).toContain('warning: terminatedPorts: no port "zz"');
  });
});

describe('termination glyph geometry', () => {
  it('sits at the port and points outward, after flip, rotation and scale', () => {
    for (const [extra, side] of [
      // iso is on the left; flip mirrors top ↔ bottom, so it stays on the left (and moves down)
      [{}, 'left'], [{ flip: true }, 'left'], [{ rotation: 90 as const }, 'top'], [{ rotation: 180 as const }, 'right'],
      [{ rotation: 270 as const }, 'bottom'], [{ flip: true, rotation: 90 as const, scale: 2 }, 'top'],
    ] as const) {
      const c = inst('c', 'coupler', { terminatedPorts: ['iso'], ...extra }), s = mk([c]);
      const [g] = terminationGlyphs(c, s);
      const p = portPosition(c, 'iso', s)!;
      expect(g.side, JSON.stringify(extra)).toBe(side);
      expect(g.side).toBe(p.side);
      expect(c.position.x + g.x).toBeCloseTo(p.x, 9);
      expect(c.position.y + g.y).toBeCloseTo(p.y, 9);
      expect(g.k).toBe((extra as { scale?: number }).scale ?? 1);
      // the rectangle lies outside the box, touching it at the port
      const [r] = terminationRects(c, s), b = nodeBox(c, s);
      const outside = side === 'top' ? r.y1 === b.y : side === 'bottom' ? r.y0 === b.y + b.height : side === 'left' ? r.x1 === b.x : r.x0 === b.x + b.width;
      expect(outside, side).toBe(true);
      expect(Math.max(r.x1 - r.x0, r.y1 - r.y0)).toBeCloseTo(termLength(g.k), 9);
    }
  });

  it('writes the port name past the tip of the glyph, on the port axis; the element label moves past a glyph on the right', () => {
    const term = inst('b', 'coupler', { terminatedPorts: ['iso', 'cpl'] }), s = mk([term]);
    const at = (p: string) => portLabelLayout(term, s).find((l) => l.port === p)!;
    // both on the left: the name is right-aligned past the tip, on the port axis (y 0.3 and 0.7 of the box)
    expect(at('iso')).toMatchObject({ text: 'iso', y: 13.2, anchor: 'end', rotate: 0 });
    expect(at('cpl')).toMatchObject({ text: 'cpl', y: 30.8, anchor: 'end', rotate: 0 });
    expect(at('iso').x).toBeCloseTo(-(termLength() + 2), 9);
    expect(at('cpl').x).toBeCloseTo(-(termLength() + 2), 9);
    expect(at('out')).toMatchObject({ x: 32.8, anchor: 'start' }); // unchanged: beside its lead
    // rotated by 90°: iso (terminated) and cpl on top, cpl left of iso: cpl's name goes left of its lead, clear of
    // the glyph (right of the lead it would run into it, and the exporter would leave it out)
    const rot = inst('r', 'coupler', { rotation: 90, flip: true, terminatedPorts: ['iso'] }), sr = mk([rot]);
    expect(portLabelLayout(rot, sr).find((l) => l.port === 'cpl')).toMatchObject({ x: 11.2, anchor: 'end', side: 'top' });
    expect(portLabelLayout({ ...rot, terminatedPorts: undefined }, sr).find((l) => l.port === 'cpl')).toMatchObject({ x: 15.2, anchor: 'start' });
    const svg = renderSetupSvg(sr, { preset: 'detailed' }).svg;
    expect(svg).toMatch(/>cpl</); // not left out as overlapping the glyph
    const right = inst('r', 'attenuator', { rotation: 90, terminatedPorts: ['1'] });
    expect(rightPortTextWidth(right, mk([right]))).toBeCloseTo(termLength() + 2, 9);
    const named = inst('n', 'attenuator', { rotation: 90, terminatedPorts: ['1'], portLabels: { 1: 'load' } });
    expect(portLabelLayout(named, mk([named]))[0]).toMatchObject({ x: 44 + termLength() + 2, y: 22, anchor: 'start' });
  });

  it('wires are routed around a glyph like around the element', () => {
    // A coupler at scale 3: its iso glyph (left side) reaches 34.5 left of the box, beyond the box's clearance (10).
    // A wire from above to below it at x = 380 (20 left of the box) would run straight through the glyph.
    const c = inst('c', 'coupler', { position: { x: 400, y: 900 }, scale: 3, terminatedPorts: ['iso'] });
    const a = inst('a', 'attenuator', { position: { x: 358, y: 700 } });
    const b = inst('b', 'attenuator', { position: { x: 358, y: 1100 } });
    const s = mk([c, a, b], [wire('w', 'a', '2', 'b', '1')]);
    const [r] = terminationRects(c, s);
    const glyph = { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0 };
    expect(r.x0).toBeLessThan(380);
    expect(portPosition(a, '2', s)!.x).toBe(380);
    expect(portPosition(b, '1', s)!.x).toBe(380);
    expect(routeHitsBox(wireRoute(s.connections[0], s)!, glyph, 0)).toBe(false);
    // without the termination the wire is straight (and would cross where the glyph is)
    const plain = mk([{ ...c, terminatedPorts: undefined }, a, b], [wire('w', 'a', '2', 'b', '1')]);
    expect(routeHitsBox(wireRoute(plain.connections[0], plain)!, glyph, 0)).toBe(true);
  });
});

describe('drawing', () => {
  it('TerminationMark: a lead and a filled cap, rotated to the side; strokes scale with strokeScale, not with k', () => {
    const html = (k: number, strokeScale?: number) =>
      renderToStaticMarkup(createElement('svg', null, createElement(TerminationMark, { side: 'right', x: 44, y: 22, k, dims: TERM_GLYPH, strokeScale })));
    const out = html(1);
    expect(out).toContain('transform="translate(44 22) rotate(90)"');
    expect(out).toMatch(/<line[^>]*y2="-3.5"[^>]*stroke-width="1.5"/);
    expect(out).toMatch(/<rect[^>]*height="8"[^>]*fill="currentColor"/);
    expect(html(2)).toMatch(/<line[^>]*y2="-7"[^>]*stroke-width="1.5"/);
    expect(html(1, 2)).toMatch(/stroke-width="3"/);
  });

  it('the exporter draws the glyph in the element group, at the canvas geometry', () => {
    const base = structuredClone(exampleSetup);
    const s: Setup = { ...base, components: base.components.map((c) => (c.id === 'cpl2' ? { ...c, terminatedPorts: ['out'] } : c)),
      connections: base.connections.filter((w) => w.from.component !== 'cpl2' || w.from.port !== 'out') };
    expect(isTerminated(s.components.find((c) => c.id === 'cpl2')!, 'out', s)).toBe(true);
    for (const preset of ['detailed', 'publication'] as const) {
      const svg = renderSetupSvg(s, { preset }).svg;
      const group = /<g id="comp-cpl2"[^]*?<\/g><\/g>/.exec(svg)?.[0] ?? '';
      expect(group, preset).toMatch(/<g transform="translate\(30\.8 0\)"><line/);
      expect(svg).not.toMatch(/NaN|undefined/);
    }
  });
});

describe('simulation', () => {
  const chain = (terminated: boolean, viaElement: boolean): Setup => {
    const comps = [
      inst('rt', 'terminal', { stage: 'RT' }),
      inst('c', 'coupler', { params: { couplingDb: 20 }, ...(terminated ? { terminatedPorts: ['iso'] } : {}) }),
      inst('dev', 'device', { params: { ports: 1 } }),
      ...(viaElement ? [inst('load', 'termination')] : []),
    ];
    const wires = [wire('w1', 'rt', 'p', 'c', 'out'), wire('w2', 'c', 'in', 'dev', '1'), ...(viaElement ? [wire('w3', 'c', 'iso', 'load', 'p')] : [])];
    return mk(comps, wires);
  };
  const s21 = (s: Setup, start: string, end: string) => {
    const [a, pa] = start.split('.'), [b, pb] = end.split('.');
    const net = buildNetwork(s, { component: a, port: pa }, { component: b, port: pb });
    return { net, s: solveAt(net, 6e9) };
  };

  it('a terminated port is a matched load like a termination element (and listed in the element notes)', () => {
    const t = s21(chain(true, false), 'rt.rt', 'c.cpl');
    const e = s21(chain(false, true), 'rt.rt', 'c.cpl');
    expect(t.net.loads).toContain('c.iso');
    expect(t.net.elements.find((x) => x.id === 'c')!.notes.some((n) => /50 Ω termination on port iso/.test(n))).toBe(true);
    // the same up to the connector loss of the wire to the separate termination element (0.1 dB each way on Γ0)
    for (const [i, j] of [[0, 0], [1, 0], [1, 1]]) expect(abs(t.s[i][j]), `${i}${j}`).toBeCloseTo(abs(e.s[i][j]), 2);
  });
});
