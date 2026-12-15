/**
 * Test setups for the tidy layout (used by tidy.test.ts and for measurements). Not used by the app.
 */
import { exampleSetup } from '../examples/example';
import { insertDcLooms } from '../library/templates';
import { portsOf } from '../model/resolve';
import type { Connection, Instance, Setup } from '../model/types';

const wire = (a: string, ap: string, b: string, bp: string): Connection =>
  ({ id: `w-${a}.${ap}-${b}.${bp}`, from: { component: a, port: ap }, to: { component: b, port: bp } });

/** Bottom ports of `id` that have no wire, in port order. */
export function freeBottomPorts(s: Setup, id: string): string[] {
  const inst = s.components.find((c) => c.id === id)!;
  const used = new Set(s.connections.flatMap((w) => [w.from, w.to]).filter((e) => e.component === id).map((e) => e.port));
  return portsOf(inst, s).filter((p) => p.side === 'bottom' && !used.has(p.id)).map((p) => p.id);
}

/**
 * The user's case: the example setup plus a 12-port device ("dev12", ports on top) fed from every free output of
 * SW1 (ports 1–6 → device 1–6) and SW2 (1–4, 6 → device 7–11; SW2.5 goes to the coupler); SW3 unconnected.
 * The device is dropped at an arbitrary position, as after a drag from the palette.
 */
export function twelvePortFixture(): Setup {
  const s = structuredClone(exampleSetup);
  const dev: Instance = { id: 'dev12', type: 'device', label: 'Chip A', stage: 'MXC', params: { ports: 12 }, position: { x: 1500, y: 700 } };
  const feeds = [...freeBottomPorts(s, 'sw1').map((p) => ['sw1', p]), ...freeBottomPorts(s, 'sw2').map((p) => ['sw2', p])];
  return {
    ...s,
    components: [...s.components, dev],
    connections: [
      ...s.connections.filter((w) => w.from.component !== 'sw3' && w.to.component !== 'sw3'),
      ...feeds.map(([c, p], i) => wire(c, p, 'dev12', String(i + 1))),
    ],
  };
}

/** the example setup with 2 × 12-pair DC looms and a flux coil on pair 3 (pins 5, 6) of the first MXC breakout. */
export function dcLoomFixture(): Setup {
  const { setup } = insertDcLooms(exampleSetup, { looms: 2, pairs: 12 });
  const bo = setup.components.find((c) => c.type === 'dcbreakout' && !c.flip)!;
  const coil: Instance = { id: 'coil1', type: 'dccoil', label: 'Flux coil', stage: bo.stage, params: { purpose: 'flux bias' }, position: { x: 200, y: 900 } };
  return { ...setup, components: [...setup.components, coil], connections: [...setup.connections, wire(bo.id, 'pin5', 'coil1', 'a'), wire(bo.id, 'pin6', 'coil1', 'b')] };
}

/** the example setup with a device that has 6 ports on the left and 6 on the right, fed from In 2 (left) and Out 2 (right). */
export function sidePortFixture(): Setup {
  const s = structuredClone(exampleSetup);
  const dev: Instance = { id: 'dev26', type: 'device', label: 'Chip B', stage: 'MXC', params: { ports: 0, portsLeft: 6, portsRight: 6 }, position: { x: 300, y: 1300 } };
  return {
    ...s,
    components: [...s.components, dev],
    connections: [...s.connections, wire('in2-ecco', '2', 'dev26', 'L1'), wire('out2-iso2', '1', 'dev26', 'R1')],
  };
}

/** Ports of the OPX+ / Octave the RT fixture does not use (hidden, as a user would). */
const OPX_UNUSED = [...Array.from({ length: 10 }, (_, i) => `do${i + 1}`), 'clkin', 'sync', 'trig', 'digext', 'aux1', 'aux2'];
const OCTAVE_UNUSED = [
  ...Array.from({ length: 5 }, (_, i) => `trig${i + 1}`), 'clkin', 'clkout',
  ...Array.from({ length: 5 }, (_, i) => `lo${i + 1}`), 'dmd2lo', 'iflo', 'synth1', 'synth2', 'synth3',
];

/**
 * Room-temperature equipment above the example setup (plus one 12-pair DC loom with its RT breakout box):
 * a 2-port VNA on In 1 (P1) and Out 1 (P2); an OPX+ whose AO1–AO4 feed the Octave's I1/Q1, I2/Q2 and whose AI1
 * reads the Octave's IF out 1; the Octave's RF1 / RF2 drive In 2 and Drive 1; Out 2 comes up through an RT
 * amplifier (flipped) into the Octave's RF1 in; a DC voltage source (+ / −) on pins 1, 2 of the RT breakout.
 * The new elements are dropped at arbitrary positions in the RT band, as after a drag from the palette.
 */
export function rtEquipmentFixture(): Setup {
  const { setup: s } = insertDcLooms(exampleSetup, { looms: 1, pairs: 12 });
  const conn = s.components.find((c) => c.type === 'dcbreakout' && c.stage === 'RT')!;
  const components: Instance[] = [
    ...s.components,
    { id: 'vna', type: 'vna2', label: 'VNA', stage: 'RT', position: { x: 400, y: 10 } },
    // Every QM connector exists by default; as a user would, hide the unused back-panel, trigger and digital ports.
    { id: 'opx', type: 'opx', label: 'OPX+', stage: 'RT', position: { x: 700, y: 5 }, hiddenPorts: OPX_UNUSED },
    { id: 'octave', type: 'octave', label: 'Octave', stage: 'RT', position: { x: 900, y: 40 }, hiddenPorts: OCTAVE_UNUSED },
    { id: 'rtamp', type: 'rtamp', label: 'RT amp', stage: 'RT', flip: true, position: { x: 1300, y: 20 } },
    { id: 'vsrc', type: 'dcvoltagesource', label: 'Gate', stage: 'RT', position: { x: 1500, y: 30 } },
  ];
  return {
    ...s,
    components,
    connections: [
      ...s.connections,
      wire('vna', 'p1', 'in1-rt', 'rt'),
      wire('vna', 'p2', 'out1-rt', 'rt'),
      wire('opx', 'ao1', 'octave', 'i1'), wire('opx', 'ao2', 'octave', 'q1'),
      wire('opx', 'ao3', 'octave', 'i2'), wire('opx', 'ao4', 'octave', 'q2'),
      wire('octave', 'ifout1', 'opx', 'ai1'),
      wire('octave', 'rf1', 'in2-rt', 'rt'),
      wire('octave', 'rf2', 'drive1-rt', 'rt'),
      wire('out2-rt', 'rt', 'rtamp', '1'),
      wire('rtamp', '2', 'octave', 'rfin1'),
      wire('vsrc', 'out1p', conn.id, 'pin1'), wire('vsrc', 'out1n', conn.id, 'pin2'),
    ],
  };
}

/**
 * The example setup with 50 Ω termination elements (term1, term2) wired to the couplers' iso ports instead of
 * `terminatedPorts`, at the positions the example used before (v1.0), i.e. before tidy.
 */
export function couplerLoadFixture(): Setup {
  const s = structuredClone(exampleSetup);
  const load = (id: string, x: number, y: number): Instance => ({ id, type: 'termination', stage: 'MXC', position: { x, y } });
  return {
    ...s,
    components: [
      ...s.components.map(({ terminatedPorts: _, ...c }) => c), // the example terminates only the couplers' iso ports
      load('term1', 448, 888), load('term2', 718, 908),
    ],
    connections: [...s.connections, wire('cpl1', 'iso', 'term1', 'p'), wire('cpl2', 'iso', 'term2', 'p')],
  };
}
