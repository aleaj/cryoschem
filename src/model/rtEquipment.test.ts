/**
 * Room-temperature instruments and components: ports, summaries, simulation fallbacks, symbols.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { nodeSize, portPosition } from '../layout/geometry';
import { BUILTIN_CATEGORIES, COMPONENT_TYPES } from '../library/componentTypes';
import { shortTypeName } from '../render/legend';
import { idealNetwork } from '../sim/models';
import { SYMBOL_IDS, SymbolSvg } from '../symbols/Symbol';
import { portsOf, summary, wireStyle } from './resolve';
import type { Instance, Setup } from './types';

const inst = (id: string, type: string, extra: Partial<Instance> = {}): Instance =>
  ({ id, type, stage: 'RT', position: { x: 0, y: 0 }, ...extra });
const withComps = (...cs: Instance[]): Setup => ({ ...structuredClone(exampleSetup), components: [...exampleSetup.components, ...cs] });
const RT_TYPES = ['vna2', 'vna4', 'opx', 'octave', 'digitizer', 'sgs100a', 'ddg', 'rbclock', 'dccurrentsource', 'dcvoltagesource', 'iqmixer', 'irmixer', 'rtamp', 'varatt'];

describe('RT types', () => {
  it('two new categories right after "Lines"; every RT type is in one of them', () => {
    expect(BUILTIN_CATEGORIES.slice(0, 3)).toEqual(['Lines', 'RT instruments', 'RT components']);
    for (const id of RT_TYPES) {
      const t = COMPONENT_TYPES.find((x) => x.id === id)!;
      expect(t, id).toBeDefined();
      expect(['RT instruments', 'RT components'], id).toContain(t.category);
      expect(SYMBOL_IDS, id).toContain(t.symbol);
    }
    // legend names stay distinct
    const names = RT_TYPES.map((id) => shortTypeName(COMPONENT_TYPES.find((x) => x.id === id)!.name));
    expect(new Set(names).size).toBe(names.length);
  });

  it('the line terminal has a top port rt for RT equipment, besides p into the fridge', () => {
    const t = inst('t', 'terminal'), s = withComps(t);
    expect(portsOf(t, s).map((p) => [p.id, p.side])).toEqual([['p', 'bottom'], ['rt', 'top']]);
  });

  it('VNAs: test ports on the bottom, REF in / REF out on top', () => {
    const s = withComps();
    expect(portsOf(inst('v', 'vna2'), s).map((p) => `${p.id}:${p.side}:${p.label}`)).toEqual(
      ['p1:bottom:P1', 'p2:bottom:P2', 'refin:top:REF in', 'refout:top:REF out']);
    expect(portsOf(inst('v', 'vna4'), s).map((p) => p.label)).toEqual(['P1', 'P2', 'P3', 'P4', 'REF in', 'REF out']);
  });

  it('SGS100A, delay generator, Rb standard: ports and names', () => {
    const s = withComps();
    const names = (c: Instance) => portsOf(c, s).map((p) => `${p.side}:${p.label}`);
    expect(names(inst('g', 'sgs100a'))).toEqual(['bottom:RF out', 'left:TRIG', 'top:REF in', 'top:REF out']);
    expect(names(inst('d', 'ddg'))).toEqual([
      'left:EXT TRIG', 'bottom:T0', 'bottom:AB', 'bottom:CD', 'bottom:EF', 'bottom:GH',
      'top:10 MHz IN', 'top:10 MHz OUT', 'top:INHIBIT',
    ]);
    expect(portsOf(inst('d', 'ddg', { params: { rearOutputs: true } }), s).filter((p) => p.side === 'top').map((p) => p.label)).toEqual(
      ['10 MHz IN', '10 MHz OUT', 'INHIBIT', 'T0 rear', 'A rear', 'B rear', 'C rear', 'D rear', 'E rear', 'F rear', 'G rear', 'H rear']);
    expect(names(inst('r', 'rbclock'))).toEqual(['bottom:10 MHz out']);
    expect(names(inst('r', 'rbclock', { params: { outputs: 2 } }))).toEqual(['bottom:10 MHz out 1', 'bottom:10 MHz out 2']);
    for (const id of ['vna2', 'sgs100a', 'ddg', 'rbclock']) expect(COMPONENT_TYPES.find((t) => t.id === id)!.params.find((p) => p.key === 'model')?.default ?? '', id).toBe('');
  });

  it('OPX+: AO then AI on the bottom, DO on the left, back-panel signal connectors on the right, all by default', () => {
    const s = withComps();
    const def = portsOf(inst('o', 'opx'), s);
    expect(def.filter((p) => p.side === 'bottom').map((p) => p.id)).toEqual([...Array.from({ length: 10 }, (_, i) => `ao${i + 1}`), 'ai1', 'ai2']);
    expect(def.filter((p) => p.side === 'left').map((p) => p.label)).toEqual(Array.from({ length: 10 }, (_, i) => `DO${i + 1}`));
    expect(def.filter((p) => p.side === 'right').map((p) => p.label)).toEqual(['Clock in', 'Sync', 'Ext. trig', 'Digital Ext.', 'AUX 1', 'AUX 2']);
    const fewer = portsOf(inst('o', 'opx', { params: { analogOutputs: 4, analogInputs: 1, digitalOutputs: 3 } }), s);
    expect(fewer.filter((p) => p.side === 'left').map((p) => p.label)).toEqual(['DO1', 'DO2', 'DO3']);
    expect(fewer.filter((p) => p.side === 'bottom')).toHaveLength(5);
  });

  it('hidden ports: not drawn, the side re-spaced and the box smaller; a wired port is always drawn', () => {
    const o = inst('o', 'opx', { hiddenPorts: ['do1', 'do2', 'do3', 'do4', 'do5', 'do6', 'do7', 'do8', 'do9', 'do10', 'sync', 'aux2'] });
    const s = withComps(o);
    const ports = portsOf(o, s);
    expect(ports.some((p) => p.side === 'left')).toBe(false);
    const right = ports.filter((p) => p.side === 'right');
    expect(right.map((p) => p.id)).toEqual(['clkin', 'trig', 'digext', 'aux1']);
    expect(right.map((p) => p.offset)).toEqual([0.2, 0.4, 0.6, 0.8]);
    expect(nodeSize(ports).height).toBeLessThan(nodeSize(portsOf(inst('o2', 'opx'), s)).height);
    // a wire on a hidden port keeps it drawn
    const w = { id: 'w', from: { component: 'o', port: 'sync' }, to: { component: 'in1-rt', port: 'rt' } };
    expect(portsOf(o, { ...s, connections: [...s.connections, w] }).map((p) => p.id)).toContain('sync');
  });

  it('Octave: I/Q 1–5 and IF out 1/2 on top, RF 1–5 and RF 1/2 in on the bottom, aligned with a default OPX+', () => {
    const s = withComps();
    const o = inst('oct', 'octave'), opx = inst('opx', 'opx');
    const ports = portsOf(o, s);
    expect(ports.filter((p) => p.side === 'top').map((p) => p.label)).toEqual(
      ['I1', 'Q1', 'I2', 'Q2', 'I3', 'Q3', 'I4', 'Q4', 'I5', 'Q5', 'IF out 1', 'IF out 2']);
    expect(ports.filter((p) => p.side === 'bottom').map((p) => p.label)).toEqual(['RF 1', 'RF 2', 'RF 3', 'RF 4', 'RF 5', 'RF 1 in', 'RF 2 in']);
    expect(ports.filter((p) => p.side === 'left').map((p) => p.label)).toEqual(['Trig 1', 'Trig 2', 'Trig 3', 'Trig 4', 'Trig 5']);
    expect(ports.filter((p) => p.side === 'right').map((p) => p.label)).toEqual([
      'Clock in', 'Clock out', 'LO 1', 'LO 2', 'LO 3', 'LO 4', 'LO 5', 'Dmd2LO', 'IF LO', 'Synth 1', 'Synth 2', 'Synth 3',
    ]);
    // same width as the OPX+, AO 2k−1 / 2k straight above I k / Q k, AI 1/2 above IF out 1/2
    expect(nodeSize(ports).width).toBe(nodeSize(portsOf(opx, s)).width);
    const pairs: [string, string][] = [['ao1', 'i1'], ['ao2', 'q1'], ['ao10', 'q5'], ['ai1', 'ifout1'], ['ai2', 'ifout2']];
    for (const [a, b] of pairs) expect(portPosition(opx, a, s)!.x, a).toBeCloseTo(portPosition(o, b, s)!.x, 9);
    const two = portsOf(inst('oct', 'octave', { params: { loInputs: 2 } }), s);
    expect(two.filter((p) => p.side === 'right').map((p) => p.id)).toEqual(['clkin', 'clkout', 'lo1', 'lo2', 'dmd2lo', 'iflo', 'synth1', 'synth2', 'synth3']);
  });

  it('DC sources: two dc-pin terminals (+ / −) per channel, 8 apart; a wire to a breakout pin is a thin wire', () => {
    const src = inst('src', 'dcvoltagesource'), src3 = inst('src3', 'dccurrentsource', { params: { channels: 3 } });
    const bo = inst('bo', 'dcbreakout', { flip: true, params: { pairs: 4 } });
    const s = withComps(src, src3, bo);
    expect(portsOf(src, s)).toEqual([
      { id: 'out1p', side: 'bottom', offset: 18 / 44, label: '+', kind: 'dc-pin' },
      { id: 'out1n', side: 'bottom', offset: 26 / 44, label: '−', kind: 'dc-pin' },
    ]);
    expect(portsOf(src3, s).map((p) => `${p.id}:${p.label}:${p.kind}`)).toEqual([
      'out1p:CH1+:dc-pin', 'out1n:CH1−:dc-pin', 'out2p:CH2+:dc-pin', 'out2n:CH2−:dc-pin', 'out3p:CH3+:dc-pin', 'out3n:CH3−:dc-pin',
    ]);
    const w = { id: 'w', from: { component: 'src', port: 'out1p' }, to: { component: 'bo', port: 'pin3' } };
    expect(wireStyle(w, { ...s, connections: [w] }).kind).toBe('pair');
  });

  it('mixers, RT amplifier and variable attenuator ports', () => {
    const s = withComps();
    expect(portsOf(inst('m', 'iqmixer'), s).map((p) => `${p.id}:${p.side}`)).toEqual(['i:top', 'q:top', 'lo:left', 'rf:bottom']);
    expect(portsOf(inst('m', 'irmixer'), s).map((p) => `${p.id}:${p.side}`)).toEqual(['if:top', 'lo:left', 'rf:bottom']);
    for (const id of ['rtamp', 'varatt']) expect(COMPONENT_TYPES.find((t) => t.id === id)!.flow, id).toEqual(['1', '2']);
  });

  it('summaries', () => {
    const s = withComps();
    expect(summary(inst('a', 'rtamp'), s)).toBe('');
    expect(summary(inst('a', 'rtamp', { params: { gainDb: 30, noiseFigureDb: 2 } }), s)).toBe('G 30 dB · NF 2 dB');
    expect(summary(inst('v', 'varatt'), s)).toBe('');
    expect(summary(inst('v', 'varatt', { params: { attenuationDb: 10, control: 'digital' } }), s)).toBe('10 dB · digital');
    expect(summary(inst('d', 'dcvoltagesource'), s)).toBe('1 ch');
    expect(summary(inst('d', 'dccurrentsource', { params: { channels: 4, rangeMA: 10 } }), s)).toBe('4 ch · 10 mA');
    expect(summary(inst('g', 'digitizer', { params: { channels: 2 } }), s)).toBe('2 ch');
    expect(summary(inst('x', 'vna2'), s)).toBe('');
    expect(summary(inst('x', 'irmixer', { params: { sideband: 'USB' } }), s)).toBe('USB');
  });

  it('simulation fallbacks: none for instruments and mixers; amplifier / attenuator only once gain / setting is given', () => {
    const s = withComps();
    for (const id of ['vna2', 'opx', 'octave', 'iqmixer', 'irmixer', 'dcvoltagesource']) expect(idealNetwork(inst('x', id), s), id).toBeUndefined();
    expect(idealNetwork(inst('a', 'rtamp'), s)).toBeUndefined();
    expect(idealNetwork(inst('v', 'varatt', { params: { attenuationDb: '' } }), s)).toBeUndefined();
    const amp = idealNetwork(inst('a', 'rtamp', { params: { gainDb: 30 } }), s)!;
    expect(amp.s[0][1][0].re).toBeCloseTo(10 ** (30 / 20), 6);
    const att = idealNetwork(inst('v', 'varatt', { params: { attenuationDb: 6 } }), s)!;
    expect(att.s[0][1][0].re).toBeCloseTo(10 ** (-6 / 20), 6);
    // existing types keep their ideal models
    expect(idealNetwork(exampleSetup.components.find((c) => c.id === 'in1-a4k')!, exampleSetup)).toBeDefined();
  });
});

describe('RT symbols', () => {
  const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

  it('every lead of a placed RT element ends on its port (box edge)', () => {
    const cases: Instance[] = [
      inst('a', 'vna2'), inst('b', 'vna4'), inst('c', 'opx', { params: { digitalOutputs: 4 } }),
      inst('d', 'octave', { params: { loInputs: 1 } }), inst('k', 'sgs100a'), inst('l', 'ddg', { params: { rearOutputs: true } }),
      inst('m', 'rbclock', { params: { outputs: 3 } }), inst('n', 'opx', { hiddenPorts: ['do1', 'sync', 'ao3'] }),
      inst('e', 'digitizer', { params: { channels: 4, trigger: true, clock: true } }),
      inst('f', 'iqmixer'), inst('g', 'irmixer'), inst('h', 'rtamp'), inst('i', 'varatt'), inst('j', 'terminal'),
    ];
    const s = withComps(...cases);
    for (const c of cases) {
      const ports = portsOf(c, s);
      const { width, height } = nodeSize(ports);
      const t = COMPONENT_TYPES.find((x) => x.id === c.type)!;
      const out = html(createElement(SymbolSvg, { symbol: t.symbol, width, height, ports, portCount: ports.length }));
      expect(out, c.type).toContain(`viewBox="0 0 ${width} ${height}"`);
      for (const p of ports) {
        const { x, y } = portPosition(c, p.id, s)!;
        const r = (v: number) => String(Math.round(v * 100) / 100);
        const end = p.side === 'top' || p.side === 'bottom'
          ? new RegExp(`x1="${r(x)}" y1="${r(y)}"|x2="${r(x)}" y2="${r(y)}"`)
          : new RegExp(`x1="${r(x)}" y1="${r(y)}"|x2="${r(x)}" y2="${r(y)}"`);
        // narrow symbols (drawn in 44 × 44 and centred) are shifted by (W − 44) / 2 = 0 here
        expect(out, `${c.type}.${p.id}`).toMatch(end);
      }
    }
  });

  it('DC sources draw one thin lead per terminal down to the bottom edge', () => {
    for (const n of [1, 3]) {
      const c = inst('s', 'dcvoltagesource', { params: { channels: n } }), s = withComps(c);
      const ports = portsOf(c, s), { width, height } = nodeSize(ports);
      const out = html(createElement(SymbolSvg, { symbol: 'voltagesource', width, height, ports, portCount: ports.length }));
      for (const p of ports) {
        const x = Math.round(portPosition(c, p.id, s)!.x * 100) / 100;
        expect(out, `${n}:${p.id}`).toMatch(new RegExp(`x1="${x}" y1="[\\d.]+" x2="${x}" y2="${height}"|x1="${x}" y1="${height}"`));
      }
    }
  });

  it('instrument marks are not mirrored when the element is flipped', () => {
    const out = html(createElement(SymbolSvg, { symbol: 'vna', flip: true, width: 44, ports: [{ side: 'bottom', offset: 1 / 3 }, { side: 'bottom', offset: 2 / 3 }] }));
    // the glyph is mirrored once (flip) and the text mirrored back once more
    expect(out.match(/scale\(1 -1\)/g)).toHaveLength(2);
    expect(out).toContain('>VNA</text>');
  });
});

describe('thermometers', () => {
  it('heated load (rfthermometer): one RF port on top, a matched load in the simulation, same blank parameters', async () => {
    const { TYPE_BY_ID } = await import('../library/componentTypes');
    const { elementModel } = await import('../sim/generic');
    const t = TYPE_BY_ID.rfthermometer, dc = TYPE_BY_ID.thermometer;
    expect(t.category).toBe('Thermometry');
    expect(t.ports({}).map((p) => [p.id, p.side, p.kind ?? 'rf'])).toEqual([['p', 'top', 'rf']]);
    expect(t.sim).toEqual({ kind: 'termination' });
    expect(t.params).toEqual(dc.params);
    const c = inst('th', 'rfthermometer', { stage: 'MXC' }), s = withComps(c);
    const m = elementModel(c, s)!;
    expect(m.label).toMatch(/heated 50 Ω load/);
    // drawn: one lead from the port (top, x = 0.6 × 44), nothing at the bottom edge
    const svg = renderToStaticMarkup(createElement(SymbolSvg, { symbol: t.symbol, ports: t.ports({}) }));
    expect(svg).toContain('x1="26.4" y1="0"');
    expect(svg).not.toContain('y2="44"');
  });


  it('a 1.0 file with a DC thermometer wired to breakout pins loads unchanged (the id "thermometer" is still the DC sensor)', async () => {
    const { orphanedConnections } = await import('./resolve');
    const { parseSetup, serializeSetup } = await import('./serialize');
    const s: Setup = {
      ...withComps(inst('bo', 'dcbreakout', { stage: 'MXC', params: { pairs: 2 } }), inst('th', 'thermometer', { stage: 'MXC', params: { sensor: 'RuOx' } })),
      connections: [
        { id: 'wa', from: { component: 'bo', port: 'pin1' }, to: { component: 'th', port: 'a' } },
        { id: 'wb', from: { component: 'bo', port: 'pin2' }, to: { component: 'th', port: 'b' } },
      ],
    };
    const text = serializeSetup(s);
    const back = parseSetup(text);
    expect(serializeSetup(back)).toBe(text);
    expect(orphanedConnections(back)).toEqual([]);
  });

  it('resistance thermometer (DC sensor): two DC pin terminals on top and blank parameters', async () => {
    const { TYPE_BY_ID } = await import('../library/componentTypes');
    const t = TYPE_BY_ID.thermometer;
    expect(t.category).toBe('Thermometry');
    const ports = t.ports({});
    expect(ports.map((p) => [p.id, p.side, p.kind])).toEqual([['a', 'top', 'dc-pin'], ['b', 'top', 'dc-pin']]);
    expect(t.params.every((p) => p.default === '' || p.default === undefined)).toBe(true);
  });
});
