import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { nodeBox, nodeHeight, nodeWidth, portLabelLayout, portPosition } from '../layout/geometry';
import { validateCustomType } from '../library/registry';
import { insertDcLooms } from '../library/templates';
import { renderSetupSvg } from '../render/exportSvg';
import { SymbolGlyph, SymbolSvg } from '../symbols/Symbol';
import { diffSetups } from './diff';
import { portKind, portsOf, summary, typePortsOf, wireStyle } from './resolve';
import { parseSetup, serializeSetup } from './serialize';
import type { CustomTypeDef, Instance, Setup } from './types';

const inst = (id: string, type: string, extra: Partial<Instance> = {}): Instance =>
  ({ id, type, stage: 'MXC', position: { x: 0, y: 0 }, ...extra });
const withComps = (...cs: Instance[]): Setup => ({ ...structuredClone(exampleSetup), components: [...exampleSetup.components, ...cs] });

describe('port names (Instance.portLabels)', () => {
  it('portsOf applies instance names over type labels; ids, sides and kinds stay', () => {
    const cpl = inst('c', 'coupler', { portLabels: { in: 'from HEMT', cpl: ' ', iso: '' } });
    const s = withComps(cpl);
    const ports = portsOf(cpl, s);
    expect(ports.map((p) => p.id)).toEqual(typePortsOf(cpl, s).map((p) => p.id));
    expect(ports.find((p) => p.id === 'in')!.label).toBe('from HEMT');
    expect(ports.find((p) => p.id === 'cpl')!.label).toBe('cpl'); // blank name: type label stays
    expect(ports.find((p) => p.id === 'iso')!.label).toBe('iso');
    const smp = { ...s.components.find((c) => c.id === 'sample')!, portLabels: { '1': ' storage ' } };
    expect(portsOf(smp, s)).toEqual([{ id: '1', side: 'top', offset: 0.5, label: 'storage' }]);
  });

  it('custom type labels are overridden by instance names', () => {
    const def: CustomTypeDef = {
      id: 'chip', name: 'Chip', category: 'X', symbol: 'device', params: [], sim: { kind: 'none' },
      ports: [{ id: 'a', label: 'drive', side: 'left' }, { id: 'b', label: 'flux', side: 'right', kind: 'dc-pair' }],
    };
    const c = inst('k', 'chip', { portLabels: { a: 'Q1 drive' } });
    const s = { ...withComps(c), customTypes: [def] };
    expect(portsOf(c, s).map((p) => p.label)).toEqual(['Q1 drive', 'flux']);
    expect(portKind(c, 'b', s)).toBe('dc-pair');
    expect(portKind(c, 'a', s)).toBe('rf');
  });

  it('diff reports a portLabels change (key order does not matter) and serialisation is deterministic', () => {
    const before = withComps(inst('d', 'device', { portLabels: { '1': 'a', '2': 'b' } }));
    const reordered = withComps(inst('d', 'device', { portLabels: { '2': 'b', '1': 'a' } }));
    expect(diffSetups(before, reordered).components.d).toBeUndefined();
    expect(serializeSetup(reordered)).toBe(serializeSetup(before));
    const renamed = withComps(inst('d', 'device', { portLabels: { '1': 'readout', '2': 'b' } }));
    const d = diffSetups(before, renamed).components.d;
    expect(d?.kind).toBe('changed');
    expect(d?.fields?.map((f) => f.field)).toEqual(['portLabels']);
    expect(parseSetup(serializeSetup(renamed)).components.find((c) => c.id === 'd')!.portLabels).toEqual({ '1': 'readout', '2': 'b' });
  });

  it('label placement: no two names overlap, also for 6 ports on one side', () => {
    const names = { '1': 'readout', '2': 'flux', '3': 'drive Q1', '4': 'drive Q2', '5': 'pump', '6': 'spare' };
    const lr = Object.fromEntries([1, 2, 3, 4, 5, 6].flatMap((i) => [[`L${i}`, `line ${i}`], [`R${i}`, `out ${i}`]]));
    for (const c of [
      inst('pcb', 'device', { params: { ports: 6 }, portLabels: names }),
      inst('lr', 'device', { params: { ports: 0, portsLeft: 6, portsRight: 6 }, portLabels: lr }),
      inst('mix', 'device', { params: { ports: 2, portsLeft: 6, portsRight: 6 }, portLabels: { ...lr, '1': 'storage drive', '2': 'readout' } }),
      inst('sw', 'switch', { params: { throws: 6 } }),
      inst('bo', 'dcbreakout', { params: { pairs: 12 } }),
    ]) {
      const s = withComps(c);
      const ls = portLabelLayout(c, s);
      expect(ls.length, c.id).toBe(portsOf(c, s).length);
      // Boxes of the texts (rotated ones are tall and narrow); estimated width 0.58·7 per character.
      const box = (l: (typeof ls)[number]) => {
        const len = l.text.length * 0.58 * 7, h = 7;
        const x0 = l.anchor === 'start' ? 0 : l.anchor === 'end' ? -len : -len / 2;
        if (l.rotate === 0) return { x: l.x + x0, y: l.y - h / 2, w: len, h };
        return { x: l.x - h / 2, y: l.rotate === 90 ? l.y : l.y - len, w: h, h: len };
      };
      for (const a of ls) for (const b of ls) {
        if (a === b) continue;
        const p = box(a), q = box(b);
        const hit = p.x < q.x + q.w - 0.5 && q.x < p.x + p.w - 0.5 && p.y < q.y + q.h - 0.5 && q.y < p.y + p.h - 0.5;
        expect(hit, `${c.id}: ${a.port} / ${b.port}`).toBe(false);
      }
    }
  });
});

describe('sample / device geometries', () => {
  const dev = (params: Instance['params']) => inst('d', 'device', { params });
  const sidesOf = (c: Instance, s: Setup) => portsOf(c, s).map((p) => `${p.id}:${p.side}`);

  it('generic n-port keeps ids 1..n on top and the 44-high box', () => {
    const c = dev({ ports: 4 }), s = withComps(c);
    expect(sidesOf(c, s)).toEqual(['1:top', '2:top', '3:top', '4:top']);
    expect(nodeBox(c, s)).toEqual({ x: 0, y: 0, width: 60, height: 44 });
  });

  it('PCB 6-port: 6 on top, 84 × 44', () => {
    const c = dev({ ports: 6, portsBottom: 0, portsLeft: 0, portsRight: 0 }), s = withComps(c);
    expect(sidesOf(c, s)).toEqual(['1:top', '2:top', '3:top', '4:top', '5:top', '6:top']);
    expect([nodeWidth(c, s), nodeHeight(c, s)]).toEqual([84, 44]);
  });

  it('2×6: L1..L6 left and R1..R6 right, height (6 + 1)·12 = 84; ports spread over the height', () => {
    const c = dev({ ports: 0, portsLeft: 6, portsRight: 6 }), s = withComps(c);
    expect(sidesOf(c, s)).toEqual([
      'L1:left', 'L2:left', 'L3:left', 'L4:left', 'L5:left', 'L6:left',
      'R1:right', 'R2:right', 'R3:right', 'R4:right', 'R5:right', 'R6:right',
    ]);
    expect(nodeHeight(c, s)).toBe(84);
    expect(nodeWidth(c, s)).toBe(84); // device with ports left and right: wide enough for names inside
    expect(portPosition(c, 'L1', s)).toEqual({ x: 0, y: 12, side: 'left' });
    expect(portPosition(c, 'R6', s)).toEqual({ x: 84, y: 72, side: 'right' });
  });

  it('custom counts on all sides; zero ports in total falls back to one on top', () => {
    const c = dev({ ports: 1, portsBottom: 2, portsLeft: 3, portsRight: 1 }), s = withComps(c);
    expect(sidesOf(c, s)).toEqual(['1:top', 'B1:bottom', 'B2:bottom', 'L1:left', 'L2:left', 'L3:left', 'R1:right']);
    expect(nodeHeight(c, s)).toBe(48);
    expect(portPosition(c, 'B2', s)).toEqual({ x: nodeWidth(c, s) * 2 / 3, y: 48, side: 'bottom' });
    const z = dev({ ports: 0 });
    expect(sidesOf(z, withComps(z))).toEqual(['1:top']);
  });

  it('the generic height rule also applies to custom types', () => {
    const def: CustomTypeDef = {
      id: 'mux', name: 'Mux', category: 'X', symbol: '', params: [], sim: { kind: 'none' },
      ports: [1, 2, 3, 4, 5].map((i) => ({ id: `r${i}`, side: 'right' as const, offset: i / 6 })),
    };
    const c = inst('m', 'mux'), s = { ...withComps(c), customTypes: [def] };
    expect([nodeWidth(c, s), nodeHeight(c, s)]).toEqual([44, 72]);
  });
});

describe('DC pins and wire kinds', () => {
  it('breakout: bus on top plus one dc-pin port per wire (pin1..pin2N, labels 1..2N) on the bottom, grouped in pairs', () => {
    for (const pairs of [1, 12, 24]) {
      const c = inst('b', 'dcbreakout', { params: { pairs } }), s = withComps(c);
      const ports = portsOf(c, s);
      expect(ports[0]).toEqual({ id: 'bus', side: 'top', kind: 'dc-bus' });
      expect(ports.slice(1).map((p) => p.id)).toEqual(Array.from({ length: 2 * pairs }, (_, i) => `pin${i + 1}`));
      expect(ports.slice(1).map((p) => p.label)).toEqual(Array.from({ length: 2 * pairs }, (_, i) => String(i + 1)));
      expect(ports.slice(1).every((p) => p.side === 'bottom' && p.kind === 'dc-pin')).toBe(true);
      const W = Math.max(44, (2 * pairs + 1) * 12);
      expect(nodeWidth(c, s)).toBe(W);
      // pins of a pair 8 apart, pairs 24 apart (16 between neighbouring pins), centred in the box
      const xs = ports.slice(1).map((p) => portPosition(c, p.id, s)!.x - c.position.x);
      for (let k = 0; k < pairs; k++) {
        expect(xs[2 * k + 1] - xs[2 * k]).toBeCloseTo(8, 9);
        if (k) expect(xs[2 * k] - xs[2 * k - 2]).toBeCloseTo(24, 9);
      }
      expect(xs[0] + xs[xs.length - 1]).toBeCloseTo(W, 9);
    }
  });

  it('24 pins for the default 12 pairs; a flipped (RT) breakout has its pins on top', () => {
    const rt = inst('b', 'dcbreakout', { flip: true }), s = withComps(rt);
    const ports = portsOf(rt, s).filter((p) => p.kind === 'dc-pin');
    expect(ports).toHaveLength(24);
    expect(portPosition(rt, 'pin1', s)!.side).toBe('top');
    expect(portPosition(rt, 'bus', s)!.side).toBe('bottom');
  });

  it('DC connector: pin ports on top only with pairPorts (one port per wire) = true', () => {
    const off = inst('c', 'dcconnector'), on = inst('c2', 'dcconnector', { params: { pairs: 2, pairPorts: true } });
    const s = withComps(off, on);
    expect(portsOf(off, s).map((p) => p.id)).toEqual(['bus']);
    expect(portsOf(on, s).map((p) => `${p.id}:${p.side}:${p.kind}`)).toEqual([
      'pin1:top:dc-pin', 'pin2:top:dc-pin', 'pin3:top:dc-pin', 'pin4:top:dc-pin', 'bus:bottom:dc-bus',
    ]);
  });

  it('wireStyle: loom → bus, breakout pin → coil terminal → thin pair style, RF → coax', () => {
    const { setup: looms } = insertDcLooms(exampleSetup);
    const coil = inst('coil', 'dccoil', { params: { purpose: 'flux bias' } });
    const s: Setup = {
      ...looms, components: [...looms.components, coil],
      connections: [...looms.connections, { id: 'w-pin', from: { component: 'dc1-breakout', port: 'pin5' }, to: { component: 'coil', port: 'a' } }],
    };
    const loom = s.connections.find((w) => w.to.component === 'dc1-breakout')!;
    expect(wireStyle(loom, s)).toEqual({ kind: 'bus', bus: true, pairs: 12 });
    // the breakout is a DC-wiring element, but a pin port makes this a single wire, not a bus
    expect(wireStyle(s.connections.find((w) => w.id === 'w-pin')!, s)).toEqual({ kind: 'pair', bus: false });
    // even with a twisted-pair cable assigned, a pin port wins
    const withCable = { ...s.connections.find((w) => w.id === 'w-pin')!, cable: { part: loom.cable!.part } };
    expect(wireStyle(withCable, s).kind).toBe('pair');
    expect(wireStyle(exampleSetup.connections[0], s)).toEqual({ kind: 'coax', bus: false });
  });

  it('custom types: kinds are validated; a DC-wiring custom type without kinds still draws as a bus', () => {
    const def: CustomTypeDef = {
      id: 'box', name: 'Box', category: 'DC wiring', symbol: '', params: [], sim: { kind: 'none' },
      ports: [{ id: 'a', side: 'top' }],
    };
    expect(validateCustomType(def)).toEqual([]);
    expect(validateCustomType({ ...def, ports: [{ id: 'a', side: 'top', kind: 'dc' as never }] })[0]).toMatch(/kind must be/);
    const s = { ...withComps(inst('x', 'box'), inst('t', 'termination')), customTypes: [def] };
    expect(wireStyle({ id: 'w', from: { component: 'x', port: 'a' }, to: { component: 't', port: 'p' } }, s).kind).toBe('bus');
  });
});

describe('DC coil', () => {
  it('two dc-pin terminals a, b on top, 8 apart like a breakout pair; summary shows purpose and inductance when set', () => {
    const bare = inst('c', 'dccoil');
    const full = inst('c2', 'dccoil', { params: { purpose: 'flux bias', inductanceMH: 1.5, resistanceOhm: 0.2 } });
    const s = withComps(bare, full);
    expect(portsOf(bare, s)).toEqual([
      { id: 'a', side: 'top', offset: 18 / 44, kind: 'dc-pin' }, { id: 'b', side: 'top', offset: 26 / 44, kind: 'dc-pin' },
    ]);
    expect(summary(bare, s)).toBe('');
    expect(summary(full, s)).toBe('flux bias · L 1.5 mH');
    expect(summary(inst('c3', 'dccoil', { params: { inductanceMH: 3 } }), s)).toBe('L 3 mH');
  });
});

describe('symbols', () => {
  const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
  const widths = (s: string) => [...s.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => Number(m[1]));

  it('strokeScale multiplies every stroke width of a built-in glyph', () => {
    for (const symbol of ['attenuator', 'circulator', 'device', 'dcbreakout', 'dccoil', 'thermalanchor']) {
      const a = widths(html(createElement('svg', null, createElement(SymbolGlyph, { symbol }))));
      const b = widths(html(createElement('svg', null, createElement(SymbolGlyph, { symbol, strokeScale: 2 }))));
      expect(a.length, symbol).toBeGreaterThan(0);
      expect(b, symbol).toEqual(a.map((w) => w * 2));
    }
  });

  it('directional coupler: mirror-symmetric top ↔ bottom (in/out at 0.7, iso/cpl on the left at 0.3/0.7), each port with a lead', () => {
    const c = inst('c', 'coupler'), s = withComps(c);
    const at = (p: string) => portPosition(c, p, s)!;
    expect([at('out').side, at('in').side, at('iso').side, at('cpl').side]).toEqual(['top', 'bottom', 'left', 'left']);
    expect(at('out').x).toBe(at('in').x);
    expect(at('iso').x).toBe(at('cpl').x);
    expect(at('iso').y - c.position.y + (at('cpl').y - c.position.y)).toBeCloseTo(44, 9); // iso next to out, cpl next to in
    expect(at('iso').y).toBeLessThan(at('cpl').y);
    const out = html(createElement(SymbolSvg, { symbol: 'coupler', size: 44, ports: portsOf(c, s) }));
    expect(out).toContain('x1="30.8" y1="0" x2="30.8" y2="44"'); // main line straight through
    const d = /<path d="(M0 13\.2 [^"]*)"/.exec(out)?.[1] ?? '';
    expect(d.endsWith('H0')).toBe(true); // coupled line: a U from iso (left, top) to cpl (left, bottom)
    // symmetric: the points of the coupled line (M, V, H, Q), mirrored to (x, 44 − y), are the same set
    const pts: string[] = [];
    let x = 0, y = 0;
    for (const [, cmd, args] of d.matchAll(/([MVHQ])([^MVHQ]*)/g)) {
      const n = args.trim().split(/\s+/).map(Number);
      if (cmd === 'V') y = n[0]; else if (cmd === 'H') x = n[0]; else { if (cmd === 'Q') pts.push(`${n[0]},${n[1]}`); [x, y] = n.slice(-2); }
      pts.push(`${x},${y}`);
    }
    const mirrored = pts.map((p) => { const [px, py] = p.split(',').map(Number); return `${px},${Math.round((44 - py) * 100) / 100}`; });
    expect(new Set(mirrored)).toEqual(new Set(pts));
    expect(pts.length).toBe(8); // M H Q(2) V Q(2) H: the whole U, not a fragment
  });

  it('export: element text starts past the port names on its side (rotated coupler: in on the right)', () => {
    const c = inst('c', 'coupler', { rotation: 90, flip: true, position: { x: 400, y: 900 } });
    const svg = renderSetupSvg({ ...withComps(), components: [c], connections: [] }, { preset: 'detailed' }).svg;
    const x = (re: RegExp) => Number(re.exec(svg)?.[1]);
    const xIn = x(/<text x="([\d.]+)"[^>]*>in<\/text>/), xDb = x(/<text x="([\d.]+)"[^>]*>−20 dB<\/text>/);
    expect(xDb - xIn).toBeGreaterThan(10); // the name "in" (~8 wide at this size) plus a gap
  });

  it('device is drawn at the box size with a lead to every port; SymbolSvg sets the viewBox to W × H', () => {
    const c = inst('d', 'device', { params: { ports: 0, portsLeft: 6, portsRight: 6 } }), s = withComps(c);
    const ports = portsOf(c, s);
    const out = html(createElement(SymbolSvg, { symbol: 'device', size: 44, width: 84, height: 84, ports, portCount: ports.length }));
    expect(out).toContain('viewBox="0 0 84 84"');
    expect(out).toContain('height="84"');
    for (const p of ports) {
      const y = portPosition(c, p.id, s)!.y;
      const x = p.side === 'left' ? 0 : 84;
      expect(out, p.id).toMatch(new RegExp(`<line x1="${x}" y1="${y}"`));
    }
  });

  it('wide breakout: one lead per pin ending on the bottom edge, one frame per pair', () => {
    const c = inst('b', 'dcbreakout', { params: { pairs: 3 } }), s = withComps(c);
    const ports = portsOf(c, s), W = nodeWidth(c, s);
    const out = html(createElement(SymbolSvg, { symbol: 'dcbreakout', size: 44, width: W, ports, portCount: ports.length }));
    for (const p of ports.slice(1)) {
      const x = Math.round(portPosition(c, p.id, s)!.x * 100) / 100;
      expect(out, p.id).toContain(`x1="${x}" y1="24.9" x2="${x}" y2="44"`);
    }
    expect(out.match(/<rect[^>]*height="10.5"/g)).toHaveLength(3);
  });

  it('device with a coil: two dc-pin terminals (left, right) and a coil drawn across the chip', () => {
    const plain = inst('d', 'device'), c = inst('d2', 'device', { params: { coil: true } }), s = withComps(plain, c);
    expect(portsOf(plain, s).some((p) => p.kind === 'dc-pin')).toBe(false);
    const ports = portsOf(c, s);
    expect(ports.filter((p) => p.kind === 'dc-pin').map((p) => `${p.id}:${p.side}:${p.label}`)).toEqual(['coil1:left:L+', 'coil2:right:L−']);
    expect(nodeWidth(c, s)).toBe(84); // ports on both sides: room for the coil across the chip
    const draw = (ps: typeof ports) => html(createElement(SymbolSvg, { symbol: 'device', size: 44, width: 84, ports: ps, portCount: ps.length }));
    // the coil adds the helix (two paths) plus a lead to each terminal pad
    const paths = (x: string) => (x.match(/<path/g) ?? []).length;
    expect(paths(draw(ports)) - paths(draw(portsOf(plain, s)))).toBe(4);
  });
});
