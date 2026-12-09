/**
 * Transcription of the hand-drawn "Cooldown 18 — Setup diagram" (docs/cooldown-18-sketch.jpg).
 * Readings of the sketch that are uncertain are marked in `notes` with "[sketch?]".
 */
import { SETUP_SCHEMA, type Connection, type Instance, type Setup } from '../model/types';

const STAGES: Setup['stages'] = [
  { id: 'RT', label: 'RT', temperature: '300 K', height: 110 },
  { id: '50K', label: '50 K', temperature: '~50 K', height: 80 },
  { id: '4K', label: '4 K', temperature: '~4 K', height: 140 },
  { id: 'Still', label: 'Still', temperature: '~1 K', height: 120 },
  { id: 'CP', label: 'CP', temperature: '~100 mK', height: 130 },
  { id: 'MXC', label: 'MXC', temperature: '~10 mK', height: 720 },
];

// Column centres (x) and row centres (y) used for placement only.
const COL = { in1: 80, out1: 265, in3: 450, out3: 635, drive2: 820, in2: 1005, drive1: 1190, out2: 1375 };
const ROW = { rt: 55, k4: 260, still: 390, cp: 515, m1: 640, m2: 730, m3: 820, m4: 910, m5: 1020, m6: 1140, m7: 1260 };
const NODE_W = 44; // symbol box; node position is its top-left corner
const at = (x: number, y: number) => ({ x: x - NODE_W / 2, y: y - NODE_W / 2 });

const components: Instance[] = [];
const connections: Connection[] = [];
const add = (i: Omit<Instance, 'position'> & { x: number; y: number }) => {
  const { x, y, ...rest } = i;
  components.push({ ...rest, position: at(x, y) });
  return i.id;
};
const wire = (a: string, ap: string, b: string, bp: string) =>
  connections.push({ id: `w-${a}.${ap}-${b}.${bp}`, from: { component: a, port: ap }, to: { component: b, port: bp } });
/** Chain of two-ports: each element's port 2 to the next one's port 1 (respecting flip). */
const chain = (ids: string[]) => {
  for (let k = 0; k < ids.length - 1; k++) {
    const a = components.find((c) => c.id === ids[k])!;
    const b = components.find((c) => c.id === ids[k + 1])!;
    const out = a.type === 'terminal' ? 'p' : a.flip ? '1' : '2';
    const inp = b.flip ? '2' : '1';
    wire(a.id, out, b.id, inp);
  }
};

const att = (id: string, line: string, stage: string, dB: number, x: number, y: number, extra: Partial<Instance> = {}) =>
  add({ id, type: 'attenuator', line, stage, params: { attenuationDb: dB }, x, y, ...extra });

// ── In 1 ────────────────────────────────────────────────────────────────
add({ id: 'in1-rt', type: 'terminal', label: 'In 1', line: 'in1', stage: 'RT', x: COL.in1, y: ROW.rt });
att('in1-a4k', 'in1', '4K', 20, COL.in1, ROW.k4);
att('in1-astill', 'in1', 'Still', 10, COL.in1, ROW.still);
add({ id: 'in1-lpf', type: 'lowpass', part: 'kl-lpf-12', line: 'in1', stage: 'CP', x: COL.in1, y: ROW.cp });
att('in1-amxc', 'in1', 'MXC', 30, COL.in1, ROW.m1, { part: 'qmc-att', notes: 'Sketch label under the attenuator reads "QMC…" [sketch?]' });
add({ id: 'in1-ecco', type: 'eccosorb', line: 'in1', stage: 'MXC', x: COL.in1, y: ROW.m2 });
chain(['in1-rt', 'in1-a4k', 'in1-astill', 'in1-lpf', 'in1-amxc', 'in1-ecco']);

// ── Out 1 ───────────────────────────────────────────────────────────────
add({ id: 'out1-rt', type: 'terminal', label: 'Out 1', line: 'out1', stage: 'RT', x: COL.out1, y: ROW.rt });
add({ id: 'out1-hemt', type: 'hemt', line: 'out1', stage: '4K', flip: true, x: COL.out1, y: ROW.k4 });
att('out1-a0', 'out1', 'MXC', 0, COL.out1, ROW.m1, { notes: '0 dB thermalisation' });
add({ id: 'out1-iso', type: 'isolator', part: 'keenlion-iso-4-8', line: 'out1', stage: 'MXC', flip: true, x: COL.out1, y: ROW.m2 });
add({ id: 'out1-iso2', type: 'isolator2', part: 'lnf-dual-4-8', line: 'out1', stage: 'MXC', flip: true, x: COL.out1, y: ROW.m3 });
chain(['out1-rt', 'out1-hemt', 'out1-a0', 'out1-iso', 'out1-iso2']);

// Reflection readout: In 1 → circulator → SW1 (sample) → circulator → Out 1
add({ id: 'circ1', type: 'circulator', line: 'out1', stage: 'MXC', params: { fMinGHz: 4, fMaxGHz: 8 }, x: COL.out1, y: ROW.m5,
  notes: 'Band not written in sketch [sketch?]' });
add({ id: 'sw1', type: 'switch', label: 'SW1', stage: 'MXC', params: { throws: 6 }, x: COL.out1, y: ROW.m6 });
wire('in1-ecco', '2', 'circ1', '1');
wire('circ1', '2', 'sw1', 'com');
wire('circ1', '3', 'out1-iso2', '1');

// ── In 3 / Out 3 with directional coupler ─────────────────────────────
add({ id: 'in3-rt', type: 'terminal', label: 'In 3', line: 'in3', stage: 'RT', x: COL.in3, y: ROW.rt });
att('in3-a4k', 'in3', '4K', 20, COL.in3, ROW.k4);
att('in3-astill', 'in3', 'Still', 10, COL.in3, ROW.still);
add({ id: 'in3-lpf', type: 'lowpass', part: 'kl-lpf-12', line: 'in3', stage: 'CP', x: COL.in3, y: ROW.cp });
att('in3-amxc', 'in3', 'MXC', 30, COL.in3, ROW.m1, { notes: 'Heavily over-written in the sketch; value read as 30 dB [sketch?]' });
add({ id: 'in3-ecco', type: 'eccosorb', line: 'in3', stage: 'MXC', x: COL.in3, y: ROW.m2 });
chain(['in3-rt', 'in3-a4k', 'in3-astill', 'in3-lpf', 'in3-amxc', 'in3-ecco']);

add({ id: 'out3-rt', type: 'terminal', label: 'Out 3', line: 'out3', stage: 'RT', x: COL.out3, y: ROW.rt });
add({ id: 'out3-hemt', type: 'hemt', line: 'out3', stage: '4K', flip: true, x: COL.out3, y: ROW.k4 });
att('out3-a0', 'out3', 'MXC', 0, COL.out3, ROW.m1);
add({ id: 'out3-iso', type: 'isolator', line: 'out3', stage: 'MXC', flip: true, params: { fMinGHz: 4, fMaxGHz: 12 }, x: COL.out3, y: ROW.m2 });
add({ id: 'out3-iso2', type: 'isolator2', part: 'quinstar-4-12', line: 'out3', stage: 'MXC', flip: true, x: COL.out3, y: ROW.m3,
  notes: 'Labelled "QCX 4–12" in sketch. Changed to Quinstar 4–12 this cooldown.' });
chain(['out3-rt', 'out3-hemt', 'out3-a0', 'out3-iso', 'out3-iso2']);

add({ id: 'cpl1', type: 'coupler', stage: 'MXC', params: { couplingDb: 20 }, x: COL.in3 + 85, y: ROW.m5 });
add({ id: 'term1', type: 'termination', stage: 'MXC', x: COL.in3 + 20, y: ROW.m4 });
add({ id: 'sw2', type: 'switch', label: 'SW2', stage: 'MXC', params: { throws: 6 }, x: COL.in3 + 85, y: ROW.m6 });
wire('in3-ecco', '2', 'cpl1', 'cpl');
wire('cpl1', 'iso', 'term1', 'p');
wire('cpl1', 'out', 'out3-iso2', '1');
wire('cpl1', 'in', 'sw2', 'com');

// ── Drive 2 → coupler → GKP storage; coupler "out" → SW2 port 5 ────────
add({ id: 'drive2-rt', type: 'terminal', label: 'Drive 2', line: 'drive2', stage: 'RT', x: COL.drive2, y: ROW.rt });
att('drive2-a4k', 'drive2', '4K', 20, COL.drive2, ROW.k4);
att('drive2-astill', 'drive2', 'Still', 10, COL.drive2, ROW.still);
add({ id: 'drive2-lpf', type: 'lowpass', part: 'kl-lpf-12', line: 'drive2', stage: 'MXC', x: COL.drive2, y: ROW.m1 });
add({ id: 'drive2-ecco', type: 'eccosorb', line: 'drive2', stage: 'MXC', x: COL.drive2, y: ROW.m2 });
chain(['drive2-rt', 'drive2-a4k', 'drive2-astill', 'drive2-lpf', 'drive2-ecco']);
add({ id: 'cpl2', type: 'coupler', stage: 'MXC', params: { couplingDb: 20 }, x: COL.drive2 - 20, y: ROW.m5 + 30 });
add({ id: 'term2', type: 'termination', stage: 'MXC', x: COL.drive2 - 80, y: ROW.m4 + 20 });
add({ id: 'gkp', type: 'device', label: 'GKP storage', stage: 'MXC', params: { ports: 1 }, x: COL.drive2 - 20, y: ROW.m7 });
wire('drive2-ecco', '2', 'cpl2', 'cpl');
wire('cpl2', 'iso', 'term2', 'p');
wire('cpl2', 'in', 'gkp', '1');
wire('cpl2', 'out', 'sw2', '5');

// ── In 2 ────────────────────────────────────────────────────────────────
add({ id: 'in2-rt', type: 'terminal', label: 'In 2', line: 'in2', stage: 'RT', x: COL.in2, y: ROW.rt });
att('in2-a4k', 'in2', '4K', 20, COL.in2, ROW.k4);
att('in2-astill', 'in2', 'Still', 10, COL.in2, ROW.still);
add({ id: 'in2-lpf', type: 'lowpass', part: 'kl-lpf-12', line: 'in2', stage: 'CP', x: COL.in2, y: ROW.cp });
att('in2-amxc', 'in2', 'MXC', 30, COL.in2, ROW.m1);
add({ id: 'in2-ecco', type: 'eccosorb', line: 'in2', stage: 'MXC', x: COL.in2, y: ROW.m2, notes: 'Annotated "(cute)"/"(cube)" in sketch [sketch?]' });
chain(['in2-rt', 'in2-a4k', 'in2-astill', 'in2-lpf', 'in2-amxc', 'in2-ecco']);

// ── Drive 1 → SW3 ───────────────────────────────────────────────────────
add({ id: 'drive1-rt', type: 'terminal', label: 'Drive 1', line: 'drive1', stage: 'RT', x: COL.drive1, y: ROW.rt });
att('drive1-a4k', 'drive1', '4K', 20, COL.drive1, ROW.k4);
att('drive1-astill', 'drive1', 'Still', 10, COL.drive1, ROW.still);
att('drive1-amxc', 'drive1', 'MXC', 20, COL.drive1, ROW.m2);
add({ id: 'sw3', type: 'switch', label: 'SW3', stage: 'MXC', params: { throws: 2 }, x: COL.drive1, y: ROW.m4 });
chain(['drive1-rt', 'drive1-a4k', 'drive1-astill', 'drive1-amxc']);
wire('drive1-amxc', '2', 'sw3', 'com');

// ── Out 2 ───────────────────────────────────────────────────────────────
add({ id: 'out2-rt', type: 'terminal', label: 'Out 2', line: 'out2', stage: 'RT', x: COL.out2, y: ROW.rt });
add({ id: 'out2-hemt', type: 'hemt', line: 'out2', stage: '4K', flip: true, x: COL.out2, y: ROW.k4 });
att('out2-a0', 'out2', 'MXC', 0, COL.out2, ROW.m1);
add({ id: 'out2-iso', type: 'isolator', line: 'out2', stage: 'MXC', flip: true, params: { fMinGHz: 4, fMaxGHz: 8 }, x: COL.out2, y: ROW.m2 });
add({ id: 'out2-iso2', type: 'isolator2', line: 'out2', stage: 'MXC', flip: true, params: { fMinGHz: 4, fMaxGHz: 8 }, x: COL.out2, y: ROW.m3 });
chain(['out2-rt', 'out2-hemt', 'out2-a0', 'out2-iso', 'out2-iso2']);

export const cooldown18: Setup = {
  schema: SETUP_SCHEMA,
  id: 'cooldown-18',
  name: 'Cooldown 18',
  notes: [
    'Transcribed from lab notebook sketch (docs/cooldown-18-sketch.jpg). Items marked [sketch?] are uncertain readings — please check.',
    'Removed Eccosorb from Out 3. Changed circulator to Quinstar 4–12.',
    'Found loose connections in Out 3.',
    'SW1, SW2 (except port 5) and SW3 outputs go to samples — not drawn in the sketch.',
  ].join('\n'),
  stages: STAGES,
  lines: [
    { id: 'in1', label: 'In 1', role: 'input' },
    { id: 'out1', label: 'Out 1', role: 'output' },
    { id: 'in3', label: 'In 3', role: 'input' },
    { id: 'out3', label: 'Out 3', role: 'output', notes: 'Eccosorb removed; loose connections found (Cooldown 18).' },
    { id: 'drive2', label: 'Drive 2', role: 'drive' },
    { id: 'in2', label: 'In 2', role: 'input' },
    { id: 'drive1', label: 'Drive 1', role: 'drive' },
    { id: 'out2', label: 'Out 2', role: 'output' },
  ],
  components,
  connections,
  parts: [
    { id: 'kl-lpf-12', type: 'lowpass', manufacturer: 'K&L', model: '12 GHz low-pass', params: { cutoffGHz: 12 },
      notes: 'Written "KSC/K&L 12 GHz LPF" in sketch; vendor reading uncertain [sketch?]. Add model number + datasheet.' },
    { id: 'qmc-att', type: 'attenuator', manufacturer: 'QMC', model: 'cryogenic attenuator', notes: 'Vendor read from sketch [sketch?].' },
    { id: 'keenlion-iso-4-8', type: 'isolator', manufacturer: 'Keenlion', model: '4–8 GHz isolator', params: { fMinGHz: 4, fMaxGHz: 8 } },
    { id: 'lnf-dual-4-8', type: 'isolator2', manufacturer: 'LNF?', model: '4–8 GHz dual-junction', params: { fMinGHz: 4, fMaxGHz: 8 },
      notes: 'Sketch reads "4-8 CNF" — possibly Low Noise Factory [sketch?].' },
    { id: 'quinstar-4-12', type: 'isolator2', manufacturer: 'Quinstar', model: '4–12 GHz circulator', params: { fMinGHz: 4, fMaxGHz: 12 },
      notes: 'Labelled "QCX" in sketch [sketch?].' },
  ],
  cables: [],
  files: {},
};
