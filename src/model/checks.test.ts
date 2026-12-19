import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { checkSetup, checkSummary } from './checks';
import { SETUP_SCHEMA, type Connection, type Instance, type Line, type Setup } from './types';

// Stage bands as in the example: RT 0–110, 50K 110–190, 4K 190–330, Still 330–450, CP 450–580, MXC 580–1300.
const Y: Record<string, number> = { RT: 30, '4K': 240, MXC: 700 };

let col = 0;
function el(id: string, type: string, stage: string, extra: Partial<Instance> = {}, dy = 0): Instance {
  return { id, type, stage, position: { x: 200 * col++, y: Y[stage] + dy }, ...extra };
}
const wire = (a: string, ap: string, b: string, bp: string): Connection =>
  ({ id: `w-${a}.${ap}-${b}.${bp}`, from: { component: a, port: ap }, to: { component: b, port: bp } });

function setup(components: Instance[], connections: Connection[], lines: Line[] = []): Setup {
  return {
    schema: SETUP_SCHEMA, id: 't', name: 'Test', stages: exampleSetup.stages,
    lines, components, connections, parts: [], cables: [], files: {},
  };
}

const rules = (s: Setup, rule: string) => checkSetup(s).filter((c) => c.rule === rule);

describe('checkSetup', () => {
  it('finds nothing in the example (its open line ends go to samples that are not drawn)', () => {
    expect(checkSetup(exampleSetup)).toEqual([]);
  });

  it('maps validate.ts problems to element and wire ids, errors first', () => {
    const s = setup(
      [el('a', 'attenuator', 'MXC'), { ...el('b', 'attenuator', 'MXC'), position: { x: 0, y: Y.MXC } }, el('x', 'nope', 'MXC')],
      [{ id: 'bad', from: { component: 'a', port: '2' }, to: { component: 'b', port: '9' } }],
    );
    // a and b overlap (same position)
    s.components[0] = { ...s.components[0], position: { x: 0, y: Y.MXC } };
    const list = checkSetup(s);
    const errors = list.filter((c) => c.level === 'error');
    expect(list.slice(0, errors.length)).toEqual(errors);
    const unknown = list.find((c) => /unknown type/.test(c.message))!;
    expect(unknown).toMatchObject({ level: 'error', elements: ['x'], wires: [] });
    const badWire = list.find((c) => /has no port "9"/.test(c.message))!;
    expect(badWire).toMatchObject({ subject: 'wire bad', wires: ['bad'], elements: ['a', 'b'] });
    const overlap = list.find((c) => /overlaps/.test(c.message))!;
    expect(overlap).toMatchObject({ level: 'warning', elements: ['a', 'b'], message: 'overlaps b' });
  });

  it('uses the element label as subject', () => {
    const s = setup([el('a', 'attenuator', 'MXC', { label: 'Att 1' })], []);
    expect(rules(s, 'open-port')[0].subject).toBe('Att 1');
  });

  describe('open RF ports', () => {
    it('warns once per element, listing the open ports', () => {
      const s = setup([el('a', 'attenuator', 'MXC'), el('c', 'circulator', 'MXC')], []);
      const open = rules(s, 'open-port');
      expect(open.map((c) => c.elements)).toEqual([['a'], ['c']]);
      expect(open[0].message).toMatch(/^RF ports 1, 2 are open: connect them/);
    });

    it('skips wired, terminated and hidden ports', () => {
      const s = setup([
        el('a', 'attenuator', 'MXC', { terminatedPorts: ['2'] }),
        el('b', 'attenuator', 'MXC', { hiddenPorts: ['2'] }),
        el('t', 'termination', 'MXC'), el('t2', 'termination', 'MXC'),
      ], [wire('a', '1', 't', 'p'), wire('b', '1', 't2', 'p')]);
      expect(rules(s, 'open-port')).toEqual([]);
    });

    it('allows open ports where they are usual', () => {
      const s = setup([
        el('rt', 'terminal', 'RT'),                         // rt side open
        el('vna', 'vna2', 'RT'),                            // instrument
        el('sw', 'switch', 'MXC', { params: { throws: 4 } }), // spare throws
        el('dev', 'device', 'MXC', { params: { ports: 3 } }), // unused pads
        el('pa', 'paramp', 'MXC'),                          // pump
        el('dcf', 'dcfilter', 'MXC'),                       // DC ports are not RF
      ], [wire('rt', 'p', 'sw', 'com'), wire('sw', '1', 'pa', '1'), wire('pa', '2', 'dev', '1')]);
      expect(rules(s, 'open-port')).toEqual([]);
    });

    it('still warns about an open switch common port and an open terminal', () => {
      const s = setup([el('rt', 'terminal', 'RT'), el('sw', 'switch', 'MXC', { params: { throws: 2 } })], []);
      expect(rules(s, 'open-port').map((c) => [c.elements[0], c.message.split(' is')[0]])).toEqual([['rt', 'RF port p'], ['sw', 'RF port com']]);
    });

    it('allows the open cold end of a line in the coldest stage, nowhere else', () => {
      const line: Line = { id: 'in1', label: 'In 1', role: 'input' };
      const s = setup([
        el('a4', 'attenuator', '4K', { line: 'in1' }), el('f', 'lowpass', 'MXC', { line: 'in1' }),
        el('g', 'attenuator', 'MXC'), el('h', 'attenuator', 'MXC'),
      ], [wire('a4', '2', 'f', '1'), wire('g', '2', 'h', '1')], [line]);
      const open = rules(s, 'open-port');
      expect(open[0].message).toMatch(/connect it/);
      // a4: port 1 open at 4 K (not the coldest stage); g, h: open ends without a line; f: cold end of In 1, allowed.
      expect(open.map((c) => c.elements[0])).toEqual(['a4', 'g', 'h']);
    });

    it('shows a port name next to its id', () => {
      const s = setup([el('a', 'attenuator', 'MXC', { portLabels: { 2: 'to chip' }, hiddenPorts: ['1'] })], []);
      expect(rules(s, 'open-port')[0].message).toMatch(/^RF port 2 \(to chip\) is open/);
    });
  });

  describe('lines without an RT element', () => {
    it('warns when no element of the line is in the top stage', () => {
      const s = setup([
        el('a', 'attenuator', '4K', { line: 'L' }), el('b', 'attenuator', 'MXC', { line: 'L' }),
        el('rt', 'terminal', 'RT', { line: 'M' }), el('c', 'attenuator', 'MXC', { line: 'M' }),
      ], [], [{ id: 'L', label: 'In 1', role: 'input' }, { id: 'M', label: 'In 2', role: 'input' }, { id: 'E', label: 'Empty', role: 'input' }]);
      const list = rules(s, 'line-rt');
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ subject: 'line "In 1"', elements: ['a', 'b'] });
      expect(list[0].message).toMatch(/top stage \(RT\)/);
    });
  });

  describe('signal direction', () => {
    const outputLine = (hemtIn: '1' | '2') => {
      const other = hemtIn === '1' ? '2' : '1';
      return setup([
        el('rt', 'terminal', 'RT', { line: 'o' }),
        el('h', 'hemt', '4K', { line: 'o', flip: true }),
        el('i', 'isolator', 'MXC', { line: 'o', flip: true }),
        el('d', 'device', 'MXC', {}, 100),
      ], [
        wire('rt', 'p', 'h', hemtIn), wire('h', other, 'i', '2'), wire('i', '1', 'd', '1'),
      ], [{ id: 'o', label: 'Out 1', role: 'output' }]);
    };

    it('accepts an output chain wired towards RT', () => {
      expect(rules(outputLine('2'), 'direction')).toEqual([]);
    });

    it('flags an amplifier wired backwards on an output line', () => {
      const list = rules(outputLine('1'), 'direction');
      expect(list.map((c) => c.elements)).toEqual([['h']]);
      expect(list[0].message).toMatch(/its input \(port 1\) is on the RT side\. Swap the wires on ports 1 and 2/);
      expect(list[0].wires.sort()).toEqual(['w-h.2-i.2', 'w-rt.p-h.1']);
    });

    it('flags an isolator backwards on an input line but not a reversed attenuator', () => {
      const s = setup([
        el('rt', 'terminal', 'RT', { line: 'in' }),
        el('a', 'attenuator', '4K', { line: 'in' }),
        el('i', 'isolator', 'MXC', { line: 'in' }),
        el('d', 'device', 'MXC', {}, 100),
      ], [wire('rt', 'p', 'a', '2'), wire('a', '1', 'i', '2'), wire('i', '1', 'd', '1')],
      [{ id: 'in', label: 'In 1', role: 'input' }]);
      const list = rules(s, 'direction');
      expect(list.map((c) => c.elements[0])).toEqual(['i']);
      expect(list[0].message).toMatch(/input: signal goes down from RT\): its output \(port 2\) is on the RT side/);
    });

    it('ignores lines without a direction (dc, other)', () => {
      const s = outputLine('1');
      s.lines = [{ id: 'o', label: 'X', role: 'other' }];
      expect(rules(s, 'direction')).toEqual([]);
    });

    it('does not reach the cold part through RT equipment shared with another line', () => {
      // A VNA at RT links the input and output terminals; the output HEMT must still be judged from its own terminal.
      const s = setup([
        el('vna', 'vna2', 'RT'),
        el('tin', 'terminal', 'RT', { line: 'in' }), el('tout', 'terminal', 'RT', { line: 'o' }),
        // four attenuators above the HEMT make the path through the VNA and the input line the shorter one
        ...[1, 2, 3, 4].map((k) => el(`a${k}`, 'attenuator', '4K', { line: 'o' })),
        el('h', 'hemt', 'MXC', { line: 'o', flip: true }),
        el('dev', 'device', 'MXC', { params: { ports: 2 } }, 100),
      ], [
        wire('vna', 'p1', 'tin', 'rt'), wire('vna', 'p2', 'tout', 'rt'),
        wire('tin', 'p', 'dev', '1'), wire('tout', 'p', 'a1', '1'), wire('a1', '2', 'a2', '1'), wire('a2', '2', 'a3', '1'),
        wire('a3', '2', 'a4', '1'), wire('a4', '2', 'h', '2'), wire('h', '1', 'dev', '2'),
      ], [{ id: 'in', label: 'In', role: 'input' }, { id: 'o', label: 'Out', role: 'output' }]);
      expect(checkSetup(s).filter((c) => c.rule === 'validate')).toEqual([]);
      expect(rules(s, 'direction')).toEqual([]);
    });

    // TWPA bypass: RT terminal → isolator (4 K) → switch top (com); throw 1 → [isolator x] → switch bottom throw 1;
    // throw 2 → "Iso after" → TWPA → "Iso before" → switch bottom throw 2; switch bottom com → chip.
    // `reversed` = id of the one directional element wired backwards.
    const bypass = (role: Line['role'], reversed?: string, extraIso = false) => {
      const up = role === 'output';
      const rt = (id: string) => (up === (id !== reversed) ? '2' : '1'); // port facing RT
      const sm = (id: string) => (rt(id) === '2' ? '1' : '2');           // port facing the sample
      const L = { line: 'L' };
      return setup([
        el('t', 'terminal', 'RT', L), el('i4', 'isolator', '4K', L),
        el('swt', 'switch', 'MXC', { ...L, params: { throws: 2 } }),
        el('ia', 'isolator', 'MXC', { ...L, label: 'Iso after' }, 100), el('tw', 'paramp', 'MXC', L, 200),
        el('ib', 'isolator', 'MXC', { ...L, label: 'Iso before' }, 300),
        ...(extraIso ? [el('x', 'isolator', 'MXC', L, 200)] : []),
        el('swb', 'switch', 'MXC', { ...L, params: { throws: 2 } }, 400), el('dev', 'device', 'MXC', {}, 500),
      ], [
        wire('t', 'p', 'i4', rt('i4')), wire('i4', sm('i4'), 'swt', 'com'),
        ...(extraIso ? [wire('swt', '1', 'x', rt('x')), wire('x', sm('x'), 'swb', '1')] : [wire('swt', '1', 'swb', '1')]),
        wire('swt', '2', 'ia', rt('ia')), wire('ia', sm('ia'), 'tw', rt('tw')), wire('tw', sm('tw'), 'ib', rt('ib')),
        wire('ib', sm('ib'), 'swb', '2'), wire('swb', 'com', 'dev', '1'),
      ], [{ id: 'L', label: 'Line', role }]);
    };

    it.each(['output', 'input'] as const)('accepts a TWPA bypass on an %s line (no path from throw to throw)', (role) => {
      expect(rules(bypass(role), 'direction')).toEqual([]);
      expect(rules(bypass(role, undefined, true), 'direction')).toEqual([]);
    });

    it.each(['output', 'input'] as const)('flags the one reversed element in either branch of a bypass (%s line)', (role) => {
      for (const id of ['i4', 'ia', 'tw', 'ib', 'x']) {
        const list = rules(bypass(role, id, true), 'direction');
        expect(list.map((c) => c.elements[0]), id).toEqual([id]);
      }
    });

    it('does not guess inside a loop it cannot resolve (two circulators in parallel)', () => {
      // Circulator A splits to a TWPA → attenuator → isolator branch and a plain bypass, circulator B joins them: from
      // the RT end both ports of the isolator are reachable (its sample side by the shorter path), so its direction
      // cannot be told from the wiring alone.
      const s = setup([
        el('t', 'terminal', 'RT', { line: 'o' }), el('h', 'hemt', '4K', { line: 'o' }),
        el('ca', 'circulator', 'MXC', { line: 'o' }), el('tw', 'paramp', 'MXC', { line: 'o' }, 100),
        el('a', 'attenuator', 'MXC', { line: 'o' }, 200), el('i', 'isolator', 'MXC', { line: 'o' }, 300),
        el('cb', 'circulator', 'MXC', { line: 'o' }, 400), el('dev', 'device', 'MXC', {}, 500),
      ], [
        wire('t', 'p', 'h', '2'), wire('h', '1', 'ca', '1'), wire('ca', '2', 'tw', '2'), wire('tw', '1', 'a', '2'),
        wire('a', '1', 'i', '2'), wire('i', '1', 'cb', '2'), wire('ca', '3', 'cb', '3'), wire('cb', '1', 'dev', '1'),
      ], [{ id: 'o', label: 'Out', role: 'output' }]);
      expect(rules(s, 'direction')).toEqual([]);
    });

    it('reaches the cold part through RT elements of no line (an RT amplifier below the terminal)', () => {
      const s = (hemtIn: '1' | '2') => setup([
        el('t', 'terminal', 'RT', { line: 'o' }), el('amp', 'rtamp', 'RT', {}, 40),
        el('h', 'hemt', '4K', { line: 'o' }), el('d', 'device', 'MXC'),
      ], [
        wire('t', 'p', 'amp', '2'), wire('amp', '1', 'h', hemtIn), wire('h', hemtIn === '1' ? '2' : '1', 'd', '1'),
      ], [{ id: 'o', label: 'Out 1', role: 'output' }]);
      expect(rules(s('2'), 'direction')).toEqual([]);
      expect(rules(s('1'), 'direction').map((c) => c.elements)).toEqual([['h']]);
    });
  });

  it('summarises counts', () => {
    expect(checkSummary([])).toBe('');
    const w = { level: 'warning' as const, rule: 'open-port' as const, subject: '', message: '', elements: [], wires: [] };
    expect(checkSummary([w])).toBe('1 warning');
    expect(checkSummary([{ ...w, level: 'error' }, w, w])).toBe('1 error, 2 warnings');
  });
});
