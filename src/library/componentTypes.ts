import type { ComponentType, ParamValue, PortDef } from '../model/types';

const twoPort = (): PortDef[] => [
  { id: '1', side: 'top' },
  { id: '2', side: 'bottom' },
];

const num = (p: Record<string, ParamValue>, k: string, d: number) => {
  const v = Number(p[k]);
  return Number.isFinite(v) ? v : d;
};

const band = [
  { key: 'fMinGHz', label: 'Band low', unit: 'GHz', kind: 'number' as const },
  { key: 'fMaxGHz', label: 'Band high', unit: 'GHz', kind: 'number' as const },
];
/** In-band figures of a circulator / isolator (positive dB; blank: the generic model's assumed values, sim/generic.ts). */
const nonReciprocal = [
  ...band,
  { key: 'insertionLossDb', label: 'Insertion loss', unit: 'dB', kind: 'number' as const },
  { key: 'isolationDb', label: 'Isolation', unit: 'dB', kind: 'number' as const },
  { key: 'returnLossDb', label: 'Return loss (port match)', unit: 'dB', kind: 'number' as const },
];

/** Palette categories used by the built-in types (in palette order). Custom types may use any category string. */
export const BUILTIN_CATEGORIES = [
  'Lines', 'RT instruments', 'RT components', 'Attenuation', 'Filtering', 'Non-reciprocal', 'Amplification', 'Routing', 'Termination & sample', 'DC wiring', 'Thermometry',
] as const;
export type BuiltinCategory = (typeof BUILTIN_CATEGORIES)[number];

/** Category of the twisted-pair DC wiring types; connections touching them are drawn as looms (see wireStyle). */
export const DC_WIRING_CATEGORY: BuiltinCategory = 'DC wiring';

const pairsParam = { key: 'pairs', label: 'Twisted pairs', kind: 'number' as const, default: 12 };

/** Upper bound for per-pair ports (keeps a mistyped pair count from creating thousands of ports). */
export const MAX_PAIR_PORTS = 100;

/** Distance between the two pins of a pair, and between neighbouring pairs' centres (pinPairs). */
export const PIN_GAP = 8;
export const PAIR_PITCH = 24;

/**
 * 'dc-pin' ports grouped in pairs along one side (they must be the only ports on that side): pair k of n is centred at
 * L/2 + (k − (n + 1)/2) · 24, its two pins 8 apart, where L = max(44, (2n + 1) · 12) is the side length that
 * layout/geometry.ts nodeSize gives for 2n ports. Average pitch 12 as elsewhere, but the pairs read as groups.
 */
function pinPairs(side: PortDef['side'], pairs: [PortSpec, PortSpec][]): PortDef[] {
  const n = pairs.length, len = Math.max(44, (2 * n + 1) * 12);
  return pairs.flatMap((pair, k) => {
    const c = len / 2 + (k + 1 - (n + 1) / 2) * PAIR_PITCH;
    return pair.map(([id, label], j): PortDef => ({
      id, side, offset: (c + (j ? PIN_GAP / 2 : -PIN_GAP / 2)) / len, ...(label !== undefined ? { label } : {}), kind: 'dc-pin',
    }));
  });
}

/** Number of twisted pairs of a DC-wiring element (`pairs` parameter, 0…MAX_PAIR_PORTS). */
const pairCount = (p: Record<string, ParamValue>) => Math.max(0, Math.min(MAX_PAIR_PORTS, Math.round(num(p, 'pairs', 12))));

/**
 * One 'dc-pin' port per wire of a loom: ids pin1…pin2N, labels 1…2N, N = the `pairs` parameter; pair k = pins
 * 2k − 1 and 2k, drawn as a group. (Files from before pins had one 'dc-pair' port per pair, p1…pN: model/migrate.ts.)
 */
export function loomPins(p: Record<string, ParamValue>, side: PortDef['side']): PortDef[] {
  const n = pairCount(p);
  return pinPairs(side, Array.from({ length: n }, (_, k): [PortSpec, PortSpec] =>
    [[`pin${2 * k + 1}`, String(2 * k + 1)], [`pin${2 * k + 2}`, String(2 * k + 2)]]));
}

/** Most ports per side of a sample / device. */
export const MAX_DEVICE_PORTS_PER_SIDE = 12;

/**
 * Sample / device ports: `ports` on top (ids 1…n, unchanged from the single-side version), `portsBottom`
 * (B1…), `portsLeft` (L1…), `portsRight` (R1…), each 0…12, evenly spaced. At least one port in total.
 */
function devicePorts(p: Record<string, ParamValue>): PortDef[] {
  const count = (k: string, d: number) => Math.max(0, Math.min(MAX_DEVICE_PORTS_PER_SIDE, Math.round(num(p, k, d))));
  const b = count('portsBottom', 0), l = count('portsLeft', 0), r = count('portsRight', 0);
  let t = count('ports', 2);
  if (t + b + l + r === 0) t = 1;
  const side = (n: number, prefix: string, s: PortDef['side']): PortDef[] =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, side: s, offset: (i + 1) / (n + 1) }));
  const ports = [...side(t, '', 'top'), ...side(b, 'B', 'bottom'), ...side(l, 'L', 'left'), ...side(r, 'R', 'right')];
  if (p.coil !== true) return ports;
  // Coil on the sample: two 'dc-pin' terminals, coil1 last on the left side, coil2 last on the right (each side evenly
  // re-spaced). Ports on both sides make the chip at least 84 wide (geometry.ts nodeSize), room for the coil drawn
  // across it between the two terminals (Symbol.tsx deviceCoil).
  const at = (n: number, i: number) => (i + 1) / (n + 2);
  return [
    ...ports.map((q) => (q.side === 'left' ? { ...q, offset: at(l, Number(q.id.slice(1)) - 1) }
      : q.side === 'right' ? { ...q, offset: at(r, Number(q.id.slice(1)) - 1) } : q)),
    { id: 'coil1', label: 'L+', side: 'left', offset: at(l, l), kind: 'dc-pin' },
    { id: 'coil2', label: 'L−', side: 'right', offset: at(r, r), kind: 'dc-pin' },
  ];
}

/** Clamp a count parameter to 0…max (non-numbers give the default). */
const countOf = (p: Record<string, ParamValue>, k: string, d: number, max: number) =>
  Math.max(0, Math.min(max, Math.round(num(p, k, d))));

/** Most ports of one kind on an RT instrument (keeps a mistyped count from creating hundreds of ports). */
export const MAX_INSTRUMENT_PORTS = 32;

type PortSpec = [id: string, label?: string, kind?: PortDef['kind']];

/**
 * Ports spread evenly along one side, in list order, at offsets (i + 1) / (n + 1): the node is then (n + 1) · 12
 * wide (or tall) and neighbouring ports are 12 apart (layout/geometry.ts nodeSize).
 */
function sidePorts(side: PortDef['side'], spec: PortSpec[]): PortDef[] {
  const n = spec.length;
  // Two ports on a 44-unit side: at 14 and 30 rather than 44/3 and 88/3, so that a port can be aligned exactly with
  // a neighbour's port at the 0.1-unit position resolution (tidy, router).
  const offset = (i: number) => (n === 2 ? (i ? 30 : 14) / 44 : (i + 1) / (n + 1));
  return spec.map(([id, label, kind], i) => ({
    id, side, offset: offset(i), ...(label !== undefined ? { label } : {}), ...(kind ? { kind } : {}),
  }));
}

/** [id, label] pairs id1…idN / label1…labelN. */
const numbered = (n: number, id: string, label: string): PortSpec[] =>
  Array.from({ length: n }, (_, i) => [`${id}${i + 1}`, `${label}${i + 1}`]);

const modelParam = { key: 'model', label: 'Model', kind: 'text' as const, default: '' };

/** Descriptive parameters of the thermometers (left blank to fill in). */
const thermometerParams = [
  { key: 'sensor', label: 'Sensor type', kind: 'text' as const, default: '' },
  { key: 'calibration', label: 'Calibration (curve / file / date)', kind: 'text' as const, default: '' },
  { key: 'range', label: 'Calibrated range', kind: 'text' as const, default: '' },
  { key: 'readout', label: 'Readout (bridge / channel)', kind: 'text' as const, default: '' },
];
const channelsParam = { key: 'channels', label: 'Channels', kind: 'number' as const, default: 1 };

/**
 * DC source outputs: two 'dc-pin' terminals per channel (bottom), ids out{n}p / out{n}n, labels + / − (CH{n}+ /
 * CH{n}− when there are several channels), grouped in pairs like the breakout pins. (Before pins: one 'dc-pair' port
 * out{n} per channel, see model/migrate.ts.)
 */
function dcSourcePorts(p: Record<string, ParamValue>): PortDef[] {
  const n = Math.max(1, countOf(p, 'channels', 1, MAX_INSTRUMENT_PORTS));
  return pinPairs('bottom', Array.from({ length: n }, (_, i): [PortSpec, PortSpec] => {
    const ch = n > 1 ? `CH${i + 1}` : '';
    return [[`out${i + 1}p`, `${ch}+`], [`out${i + 1}n`, `${ch}−`]];
  }));
}

/**
 * Reference ports of RT instruments, named alike so that a REF out → REF in wire reads clearly. Drawn on top (rear
 * panel, away from the fridge), so a reference distributed from above (e.g. an Rb standard) reaches them directly
 * and the element's name to the right of the box stays clear of port names.
 */
const REF_PORTS: PortSpec[] = [['refin', 'REF in'], ['refout', 'REF out']];

/** VNA test ports P1…Pn on the bottom (towards the fridge), REF in / REF out on top. */
const vnaPorts = (n: number) => () => [...sidePorts('bottom', numbered(n, 'p', 'P')), ...sidePorts('top', REF_PORTS)];

/** OPX+ back-panel signal connectors, names as in the QM hardware page (see the opx type description). */
const OPX_BACK: PortSpec[] = [
  ['clkin', 'Clock in'], ['sync', 'Sync'], ['trig', 'Ext. trig'], ['digext', 'Digital Ext.'], ['aux1', 'AUX 1'], ['aux2', 'AUX 2'],
];

/**
 * Quantum Machines OPX+: analog outputs AO1…AOn, then analog inputs AI1…AIm on the bottom (towards the fridge /
 * the Octave; with 10 outputs, AO 2k−1 and AO 2k sit straight above the Octave's I k and Q k when the Octave is
 * hung under it), digital outputs DO1… on the left, the back-panel signal connectors on the right. All are present
 * by default; unused ones are hidden per unit (Instance.hiddenPorts).
 */
function opxPorts(p: Record<string, ParamValue>): PortDef[] {
  const ao = countOf(p, 'analogOutputs', 10, MAX_INSTRUMENT_PORTS), ai = countOf(p, 'analogInputs', 2, MAX_INSTRUMENT_PORTS);
  const dout = countOf(p, 'digitalOutputs', 10, MAX_INSTRUMENT_PORTS);
  const bottom = [...numbered(ao, 'ao', 'AO'), ...numbered(ai, 'ai', 'AI')];
  return [
    ...sidePorts('bottom', bottom.length ? bottom : [['ao1', 'AO1']]),
    ...sidePorts('left', numbered(dout, 'do', 'DO')),
    ...sidePorts('right', OPX_BACK),
  ];
}

/**
 * Quantum Machines Octave (panels per the QM documentation, see the type description): I1, Q1 … I5, Q5 and
 * IF out 1, 2 on top (to / from the OPX+), RF 1…RF 5 (outputs) and RF 1 in, RF 2 in on the bottom (towards the
 * fridge), Trig 1–5 on the left, the back panel on the right (Clock in / out, LO inputs, Dmd2LO, IF LO,
 * Synth 1–3). All are present by default; unused ones are hidden per unit (Instance.hiddenPorts).
 */
function octavePorts(p: Record<string, ParamValue>): PortDef[] {
  const iq: PortSpec[] = [];
  for (let k = 1; k <= 5; k++) iq.push([`i${k}`, `I${k}`], [`q${k}`, `Q${k}`]);
  const right: PortSpec[] = [
    ['clkin', 'Clock in'], ['clkout', 'Clock out'],
    ...numbered(countOf(p, 'loInputs', 5, 5), 'lo', 'LO '),
    ['dmd2lo', 'Dmd2LO'], ['iflo', 'IF LO'],
    ...numbered(3, 'synth', 'Synth '),
  ];
  return [
    ...sidePorts('top', [...iq, ['ifout1', 'IF out 1'], ['ifout2', 'IF out 2']]),
    ...sidePorts('bottom', [...numbered(5, 'rf', 'RF '), ['rfin1', 'RF 1 in'], ['rfin2', 'RF 2 in']]),
    ...sidePorts('left', numbered(5, 'trig', 'Trig ')),
    ...sidePorts('right', right),
  ];
}

/**
 * Digital delay generator, connectors of the SRS DG645 (see the ddg type description): EXT TRIG (left), outputs
 * T0, AB, CD, EF, GH (bottom), rear 10 MHz IN, 10 MHz OUT, INHIBIT (top), and with `rearOutputs` the rear-panel
 * output module of options 1 / 2 (T0, A…H, top).
 */
function ddgPorts(p: Record<string, ParamValue>): PortDef[] {
  const rear: PortSpec[] = p.rearOutputs === true
    ? [['rt0', 'T0 rear'], ...'ABCDEFGH'.split('').map((c): PortSpec => [`r${c.toLowerCase()}`, `${c} rear`])]
    : [];
  return [
    ...sidePorts('left', [['trig', 'EXT TRIG']]),
    ...sidePorts('bottom', [['t0', 'T0'], ['ab', 'AB'], ['cd', 'CD'], ['ef', 'EF'], ['gh', 'GH']]),
    ...sidePorts('top', [['refin', '10 MHz IN'], ['refout', '10 MHz OUT'], ['inhibit', 'INHIBIT'], ...rear]),
  ];
}

/** Rb frequency standard: 10 MHz outputs on the bottom (count = `outputs`). */
function rbPorts(p: Record<string, ParamValue>): PortDef[] {
  const n = Math.max(1, countOf(p, 'outputs', 1, MAX_INSTRUMENT_PORTS));
  return sidePorts('bottom', Array.from({ length: n }, (_, i): PortSpec => [`out${i + 1}`, n > 1 ? `10 MHz out ${i + 1}` : '10 MHz out']));
}

/** Digitiser card: inputs CH1…CHn on the bottom; optional trigger and clock inputs on the right. */
function digitizerPorts(p: Record<string, ParamValue>): PortDef[] {
  const n = Math.max(1, countOf(p, 'channels', 1, MAX_INSTRUMENT_PORTS));
  const right: PortSpec[] = [];
  if (p.trigger === true) right.push(['trig', 'Trig']);
  if (p.clock === true) right.push(['clk', 'Clock']);
  return [...sidePorts('bottom', numbered(n, 'ch', 'CH')), ...sidePorts('right', right)];
}

/** Generic component types. Specific models live in Parts (see parts.ts / Setup.parts). */
export const COMPONENT_TYPES: (ComponentType & { category: BuiltinCategory })[] = [
  {
    id: 'terminal', name: 'Line terminal (RT port)', category: 'Lines', symbol: 'terminal',
    // 'p' (bottom) goes into the fridge; 'rt' (top) takes a cable from RT equipment above.
    ports: () => [{ id: 'p', side: 'bottom' }, { id: 'rt', side: 'top' }],
    params: [{ key: 'connector', label: 'Connector', kind: 'text', default: 'SMA' }],
    sim: { kind: 'thru' },
    description: 'Room-temperature end of a line (feedthrough / instrument port). Port p (bottom) goes into the '
      + 'fridge; port rt (top) connects to room-temperature equipment above it.',
  },
  // ── Room-temperature instruments (rack). Signal ports face down, towards the fridge. ──
  {
    id: 'vna2', name: 'VNA, 2-port', category: 'RT instruments', symbol: 'vna',
    ports: vnaPorts(2), params: [modelParam], sim: { kind: 'none' },
    description: 'Vector network analyser with test ports P1, P2 (bottom) and reference REF in / REF out (top).',
  },
  {
    id: 'vna4', name: 'VNA, 4-port', category: 'RT instruments', symbol: 'vna',
    ports: vnaPorts(4), params: [modelParam], sim: { kind: 'none' },
    description: 'Vector network analyser with test ports P1…P4 (bottom) and reference REF in / REF out (top).',
  },
  {
    id: 'sgs100a', name: 'R&S SGS100A signal generator', category: 'RT instruments', symbol: 'sgs',
    ports: () => [...sidePorts('bottom', [['rf', 'RF out']]), ...sidePorts('left', [['trig', 'TRIG']]), ...sidePorts('top', REF_PORTS)],
    params: [], sim: { kind: 'none' },
    description: 'Rohde & Schwarz SGS100A RF source. Ports as given by the user: RF out (bottom), TRIG (left), REF in and '
      + 'REF out (top); not checked against the R&S manual (options such as an I/Q input are not drawn).',
  },
  {
    id: 'ddg', name: 'Digital delay generator (SRS)', category: 'RT instruments', symbol: 'ddg',
    ports: ddgPorts,
    params: [modelParam, { key: 'rearOutputs', label: 'Rear-panel outputs T0, A–H (option 1 / 2)', kind: 'boolean', default: false }],
    sim: { kind: 'none' },
    description: 'Digital delay / pulse generator. Connectors of the Stanford Research Systems DG645, per its manual '
      + '(https://www.thinksrs.com/downloads/pdfs/manuals/DG645m.pdf, rev. 1.1) and product page '
      + '(https://www.thinksrs.com/products/dg645.html): front EXT TRIG input (left) and outputs T0, AB, CD, EF, GH '
      + '(bottom); rear 10 MHz IN, 10 MHz OUT and INHIBIT (top). Optional rear output modules: options 1 and 2 add '
      + 'T0, A…H (shown with "rear-panel outputs"); option 3 (combinatorial outputs) is not drawn. Other SRS models '
      + '(e.g. DG535) have different panels: not checked. Rear-panel names are from the manual text, not the panel figure.',
  },
  {
    id: 'rbclock', name: 'Rb frequency standard', category: 'RT instruments', symbol: 'rb',
    ports: rbPorts,
    params: [modelParam, { key: 'outputs', label: '10 MHz outputs', kind: 'number', default: 1 }],
    sim: { kind: 'none' },
    description: 'Rubidium frequency standard (lab clock): 10 MHz reference outputs (bottom), to the instruments\' '
      + 'REF in. Generic: set the number of outputs from the unit; no model assumed.',
  },
  {
    id: 'opx', name: 'Quantum Machines OPX+', category: 'RT instruments', symbol: 'opx',
    ports: opxPorts,
    params: [
      { key: 'analogOutputs', label: 'Analog outputs', kind: 'number', default: 10 },
      { key: 'analogInputs', label: 'Analog inputs', kind: 'number', default: 2 },
      { key: 'digitalOutputs', label: 'Digital outputs', kind: 'number', default: 10 },
    ],
    sim: { kind: 'none' },
    description: 'Quantum Machines OPX+ controller. Analog outputs AO1… and analog inputs AI1… (bottom), digital '
      + 'outputs DO1… (left), back-panel signal connectors Clock in, Sync, Ext. trig, Digital Ext., AUX 1, AUX 2 '
      + '(right). Back panel and connector types (analog out / analog in / digital out / external trigger) per '
      + 'https://docs.quantum-machines.co/1.2.4/docs/Hardware/OPX_hardware/ (same on …/latest/…); the network, power and reset connectors listed there (LAN, 100GBE, OPC Com., '
      + 'Reset, Line, ground) are not drawn; the page notes that early back panels may have different labels. '
      + 'Not verified: the channel counts (that page gives none; the defaults 10 analog out, 2 analog in, 10 digital '
      + 'out are from Quantum Machines web pages quoted in search results, which refused automated access) and the '
      + 'printed front-panel names (AO/AI/DO are generic). Set the counts from the front panel; hide unused ports '
      + 'in the Ports section.',
  },
  {
    id: 'octave', name: 'Quantum Machines Octave', category: 'RT instruments', symbol: 'octave',
    ports: octavePorts,
    params: [
      { key: 'loInputs', label: 'External LO inputs LO 1… (back panel, count not verified)', kind: 'number', default: 5 },
    ],
    sim: { kind: 'none' },
    description: 'Quantum Machines Octave up/down-converter. Per '
      + 'https://docs.quantum-machines.co/1.2.4/docs/Hardware/octave/ (same on …/1.2.0/… and …/latest/…): front panel '
      + 'RF outputs RF 1–5, RF inputs RF 1/2 in, IF inputs I/Q 1–5, IF outputs IF out 1/2, digital inputs Trig 1–5; '
      + 'back panel connector types LO (external LO input), Synth (internal synthesiser output, three: Synth 1–3), '
      + 'Clock in, Clock out (1 GHz), IF LO (external low-frequency LO); "Dig & Aux & Qsync" are marked future features '
      + 'and not drawn. Dmd2LO (LO input of down-converter 2) is named in '
      + 'https://docs.quantum-machines.co/1.2.6/docs/Guides/octave/ ; whether it is the same connector as "IF LO" is '
      + 'not resolved: hide whichever your panel does not have. Not verified: the number of LO inputs (default 5, '
      + 'inferred from the guide\'s rule that the LO source number matches the up-converter number, LO1…LO5) and the '
      + 'exact printed labels. Drawn with the I/Q inputs and IF outputs on top (to the OPX+), the RF ports on the bottom '
      + '(towards the fridge), Trig on the left, the back panel on the right; hide unused ports in the Ports section.',
  },
  {
    id: 'digitizer', name: 'Digitiser card', category: 'RT instruments', symbol: 'digitizer',
    ports: digitizerPorts,
    params: [
      modelParam, channelsParam,
      { key: 'trigger', label: 'Trigger input', kind: 'boolean', default: false },
      { key: 'clock', label: 'Clock input', kind: 'boolean', default: false },
    ],
    sim: { kind: 'none' },
    description: 'Digitiser (ADC) card. Inputs CH1…CHn (bottom); optional trigger and clock inputs (right).',
  },
  {
    id: 'dccurrentsource', name: 'DC current source', category: 'RT instruments', symbol: 'currentsource',
    ports: dcSourcePorts,
    params: [
      modelParam, channelsParam,
      { key: 'rangeMA', label: 'Range', unit: 'mA', kind: 'number' },
      { key: 'complianceV', label: 'Compliance', unit: 'V', kind: 'number' },
    ],
    sim: { kind: 'none' },
    description: 'DC current source, e.g. for flux-bias coils. Two terminals + / − per channel (bottom), each wired to '
      + 'a pin of the RT breakout (or of a DC connector with "one port per wire").',
  },
  {
    id: 'dcvoltagesource', name: 'DC voltage source', category: 'RT instruments', symbol: 'voltagesource',
    ports: dcSourcePorts,
    params: [
      modelParam, channelsParam,
      { key: 'rangeV', label: 'Range', unit: 'V', kind: 'number' },
      { key: 'complianceMA', label: 'Compliance', unit: 'mA', kind: 'number' },
    ],
    sim: { kind: 'none' },
    description: 'DC voltage source, e.g. for gate or bias voltages. Two terminals + / − per channel (bottom), each '
      + 'wired to a pin of the RT breakout (or of a DC connector with "one port per wire").',
  },
  // ── Room-temperature components (between the instruments and the line terminals). ──
  {
    id: 'iqmixer', name: 'IQ mixer', category: 'RT components', symbol: 'iqmixer',
    ports: () => [
      { id: 'i', label: 'I', side: 'top', offset: 0.3 },
      { id: 'q', label: 'Q', side: 'top', offset: 0.7 },
      { id: 'lo', label: 'LO', side: 'left' },
      { id: 'rf', label: 'RF', side: 'bottom' },
    ],
    params: [modelParam, ...band],
    sim: { kind: 'none' },
    description: 'IQ mixer: I and Q (baseband / IF) on top, LO on the left, RF on the bottom. Frequency conversion: '
      + 'no 2-port simulation model.',
  },
  {
    id: 'irmixer', name: 'Image-reject mixer', category: 'RT components', symbol: 'irmixer',
    ports: () => [
      { id: 'if', label: 'IF', side: 'top' },
      { id: 'lo', label: 'LO', side: 'left' },
      { id: 'rf', label: 'RF', side: 'bottom' },
    ],
    params: [modelParam, ...band, { key: 'sideband', label: 'Sideband (USB / LSB)', kind: 'text', default: '' }],
    sim: { kind: 'none' },
    description: 'Image-reject (single-sideband) mixer drawn as one integrated unit: IF on top, LO on the left, RF on '
      + 'the bottom; the selected sideband is a parameter. A mixer with separate I/Q IF ports and an external IF '
      + 'hybrid is better drawn as an IQ mixer. Frequency conversion: no 2-port simulation model.',
  },
  {
    id: 'rtamp', name: 'RT amplifier', category: 'RT components', symbol: 'rtamp',
    ports: twoPort, flow: ['1', '2'],
    params: [
      modelParam, ...band,
      { key: 'gainDb', label: 'Gain', unit: 'dB', kind: 'number' },
      { key: 'noiseFigureDb', label: 'Noise figure', unit: 'dB', kind: 'number' },
      { key: 'noiseK', label: 'Noise temperature', unit: 'K', kind: 'number' },
      { key: 'addedNoiseQuanta', label: 'Added noise (photons, input-referred; overrides T)', unit: 'photons', kind: 'number' },
    ],
    sim: { kind: 'amplifier', gainParam: 'gainDb' },
    description: 'Room-temperature amplifier. Mount it flipped on an output line (signal bottom → top).',
  },
  {
    id: 'varatt', name: 'Variable attenuator', category: 'RT components', symbol: 'varatt',
    ports: twoPort, flow: ['1', '2'],
    params: [
      modelParam,
      { key: 'attenuationDb', label: 'Attenuation setting', unit: 'dB', kind: 'number' },
      { key: 'control', label: 'Control (manual / digital / voltage)', kind: 'text', default: '' },
    ],
    sim: { kind: 'attenuator', param: 'attenuationDb' },
    description: 'Step or continuously variable attenuator. The ideal simulation model uses the attenuation setting '
      + 'when it is given.',
  },
  {
    id: 'attenuator', name: 'Attenuator', category: 'Attenuation', symbol: 'attenuator',
    ports: twoPort, flow: ['1', '2'],
    params: [{ key: 'attenuationDb', label: 'Attenuation', unit: 'dB', kind: 'number', default: 20 }],
    sim: { kind: 'attenuator', param: 'attenuationDb' },
  },
  {
    id: 'lowpass', name: 'Low-pass filter', category: 'Filtering', symbol: 'lowpass',
    ports: twoPort, flow: ['1', '2'],
    params: [{ key: 'cutoffGHz', label: 'Cut-off', unit: 'GHz', kind: 'number', default: 12 }],
    sim: { kind: 'none' },
  },
  {
    id: 'bandpass', name: 'Band-pass filter', category: 'Filtering', symbol: 'bandpass',
    ports: twoPort, flow: ['1', '2'], params: band, sim: { kind: 'none' },
  },
  {
    id: 'eccosorb', name: 'Eccosorb (IR) filter', category: 'Filtering', symbol: 'eccosorb',
    ports: twoPort, flow: ['1', '2'],
    params: [{ key: 'material', label: 'Material', kind: 'text', default: 'CR-110' }],
    sim: { kind: 'none' },
  },
  {
    id: 'circulator', name: 'Circulator (3-port)', category: 'Non-reciprocal', symbol: 'circulator',
    ports: () => [
      { id: '1', side: 'left' },
      { id: '2', side: 'bottom' },
      { id: '3', side: 'top' },
    ],
    params: nonReciprocal, sim: { kind: 'none' },
    description: 'Circulation 1 → 2 → 3.',
  },
  {
    id: 'isolator', name: 'Isolator', category: 'Non-reciprocal', symbol: 'isolator',
    ports: twoPort, flow: ['1', '2'], params: nonReciprocal, sim: { kind: 'none' },
  },
  {
    id: 'isolator2', name: 'Dual-junction isolator', category: 'Non-reciprocal', symbol: 'isolator2',
    ports: twoPort, flow: ['1', '2'], params: nonReciprocal, sim: { kind: 'none' },
  },
  {
    id: 'hemt', name: 'HEMT amplifier', category: 'Amplification', symbol: 'amplifier',
    ports: twoPort, flow: ['1', '2'],
    params: [
      ...band,
      { key: 'gainDb', label: 'Gain', unit: 'dB', kind: 'number', default: 40 },
      { key: 'noiseK', label: 'Noise temperature', unit: 'K', kind: 'number' },
      { key: 'addedNoiseQuanta', label: 'Added noise (photons, input-referred; overrides T)', unit: 'photons', kind: 'number' },
      // Operating bias at which gain and noise were measured (test report), or the part's nominal bias. No defaults;
      // not used by the simulation.
      { key: 'drainVoltageV', label: 'Drain voltage', unit: 'V', kind: 'number' },
      { key: 'drainCurrentMA', label: 'Drain current', unit: 'mA', kind: 'number' },
      { key: 'gateVoltageV', label: 'Gate voltage', unit: 'V', kind: 'number' },
    ],
    sim: { kind: 'amplifier', gainParam: 'gainDb' },
    description: 'Cryogenic HEMT amplifier. Drain voltage, drain current and gate voltage record the operating bias '
      + '(e.g. from the test report); they are documentation only and not used by the simulation.',
  },
  {
    id: 'paramp', name: 'Parametric amplifier (TWPA/JPA)', category: 'Amplification', symbol: 'paramp',
    ports: () => [
      { id: '1', side: 'top' },
      { id: '2', side: 'bottom' },
      { id: 'pump', side: 'left' },
    ],
    flow: ['1', '2'],
    params: [...band, { key: 'gainDb', label: 'Gain', unit: 'dB', kind: 'number', default: 20 }, { key: 'noiseK', label: 'Noise temperature', unit: 'K', kind: 'number' }, { key: 'addedNoiseQuanta', label: 'Added noise (photons, input-referred; overrides T)', unit: 'photons', kind: 'number' }],
    sim: { kind: 'amplifier', gainParam: 'gainDb' },
  },
  {
    id: 'switch', name: 'Switch (SPnT)', category: 'Routing', symbol: 'switch',
    ports: (p) => {
      const n = Math.max(1, Math.min(12, Math.round(num(p, 'throws', 6))));
      return [
        { id: 'com', side: 'top' },
        ...Array.from({ length: n }, (_, i) => ({ id: String(i + 1), side: 'bottom' as const, offset: (i + 1) / (n + 1) })),
      ];
    },
    params: [
      { key: 'throws', label: 'Throws (n)', kind: 'number', default: 6 },
      // Which throw is connected to com, for the simulation (sim/generic.ts). Blank = none (all throws open).
      { key: 'selected', label: 'Selected throw (simulation)', kind: 'number', default: 1 },
    ],
    sim: { kind: 'none' },
  },
  {
    id: 'coupler', name: 'Directional coupler', category: 'Routing', symbol: 'coupler',
    // Mirror-symmetric top ↔ bottom: main line in (bottom, 0.7) → out (top, 0.7); the coupled line is a U beside it
    // whose ends leave on the left, iso next to out (0.3) and cpl next to in (0.7). (Version 1.0 had cpl on the left
    // at 0.5 and iso on top at 0.25; the ids are unchanged, so old files keep their wires: a layout change only.)
    ports: () => [
      { id: 'out', label: 'out', side: 'top', offset: 0.7 },
      { id: 'iso', label: 'iso', side: 'left', offset: 0.3 },
      { id: 'in', label: 'in', side: 'bottom', offset: 0.7 },
      { id: 'cpl', label: 'cpl', side: 'left', offset: 0.7 },
    ],
    params: [{ key: 'couplingDb', label: 'Coupling', unit: 'dB', kind: 'number', default: 20 }],
    sim: { kind: 'none' },
    description: 'Directional coupler. Main line in (bottom) → out (top); the coupled line runs parallel to it, with the '
      + 'coupled port cpl next to in (bottom) and the isolated port iso next to out (top). A wave entering in is coupled '
      + 'to cpl; a drive fed into cpl leaves through in.',
  },
  {
    id: 'dcblock', name: 'DC block', category: 'Routing', symbol: 'dcblock',
    ports: twoPort, flow: ['1', '2'], params: [], sim: { kind: 'thru' },
  },
  {
    id: 'biastee', name: 'Bias tee', category: 'Routing', symbol: 'biastee',
    ports: () => [
      { id: 'rf', side: 'top' },
      { id: 'rfdc', side: 'bottom' },
      { id: 'dc', side: 'left' },
    ],
    params: [], sim: { kind: 'none' },
  },
  {
    id: 'termination', name: '50 Ω termination', category: 'Termination & sample', symbol: 'termination',
    ports: () => [{ id: 'p', side: 'top' }],
    params: [], sim: { kind: 'termination' },
  },
  {
    id: 'device', name: 'Sample / device', category: 'Termination & sample', symbol: 'device',
    ports: devicePorts,
    params: [
      // `ports` keeps its key (existing files) and means the ports on the top side.
      { key: 'ports', label: 'Ports on top', kind: 'number', default: 2 },
      { key: 'portsBottom', label: 'Ports on bottom', kind: 'number', default: 0 },
      { key: 'portsLeft', label: 'Ports on left', kind: 'number', default: 0 },
      { key: 'portsRight', label: 'Ports on right', kind: 'number', default: 0 },
      { key: 'coil', label: 'Coil on the sample', kind: 'boolean', default: false },
      { key: 'simThrough', label: 'Through connections (simulation), e.g. L1-R1, 2-3', kind: 'text', default: '' },
    ],
    sim: { kind: 'none' },
    description: 'Sample, chip or PCB. Ports: top 1…n, bottom B1…, left L1…, right R1… (left/right numbered top to bottom). '
      + 'With "coil on the sample", a coil is drawn across the chip, with two DC terminals coil1 (L+, left side) and coil2 '
      + '(L−, right side), each wired to a breakout pin.',
  },
  // ── Twisted-pair DC wiring (looms). One element stands for a whole loom of `pairs` twisted pairs. ──
  {
    id: 'dcconnector', name: 'DC connector / feedthrough', category: 'DC wiring', symbol: 'dcconnector',
    ports: (p) => [
      ...(p.pairPorts === true ? loomPins(p, 'top') : []),
      { id: 'bus', side: 'bottom', kind: 'dc-bus' },
    ],
    params: [
      { key: 'connector', label: 'Connector', kind: 'text', default: '' }, pairsParam,
      // Key kept from the one-port-per-pair version (existing files); it now gives one port per wire.
      { key: 'pairPorts', label: 'One port per wire (top)', kind: 'boolean', default: false },
    ],
    sim: { kind: 'none' },
    description: 'Room-temperature end of a twisted-pair DC loom (vacuum feedthrough). The DC-loom template puts a '
      + 'breakout box at RT instead; with "one port per wire", instruments can be wired to individual wires (pins '
      + 'pin1…pin2N on top, pair k = pins 2k − 1, 2k).',
  },
  {
    id: 'thermalanchor', name: 'Thermal anchor (DC loom)', category: 'DC wiring', symbol: 'thermalanchor',
    ports: () => [{ id: 'a', side: 'top', kind: 'dc-bus' }, { id: 'b', side: 'bottom', kind: 'dc-bus' }],
    params: [pairsParam, { key: 'method', label: 'Method', kind: 'text', default: '' }],
    sim: { kind: 'none' },
    description: 'Point where a DC loom is heat-sunk to a stage (e.g. wound on a bobbin or clamped).',
  },
  {
    id: 'dcfilter', name: 'DC line filter', category: 'DC wiring', symbol: 'dcfilter',
    ports: () => [{ id: 'a', side: 'top', kind: 'dc-bus' }, { id: 'b', side: 'bottom', kind: 'dc-bus' }],
    params: [
      pairsParam,
      { key: 'filterType', label: 'Filter type', kind: 'text', default: 'RC' },
      { key: 'cutoffKHz', label: 'Cut-off', unit: 'kHz', kind: 'number' },
    ],
    sim: { kind: 'none' },
    description: 'Low-pass filter acting on every pair of a DC loom.',
  },
  {
    id: 'dcbreakout', name: 'DC breakout / sample connector', category: 'DC wiring', symbol: 'dcbreakout',
    ports: (p) => [{ id: 'bus', side: 'top', kind: 'dc-bus' }, ...loomPins(p, 'bottom')],
    params: [{ key: 'connector', label: 'Connector', kind: 'text', default: '' }, pairsParam],
    sim: { kind: 'none' },
    description: 'Breakout box / sample connector at either end of a DC loom: loom on top, one pin per wire on the '
      + 'bottom (pin1…pin2N, labels 1…2N; pair k = pins 2k − 1 and 2k, drawn as a group). At RT it is mounted flipped '
      + '(loom at the bottom, pins on top) so that instruments wire to its pins.',
  },
  {
    id: 'dccoil', name: 'DC coil (flux bias / magnet)', category: 'DC wiring', symbol: 'dccoil',
    ports: () => pinPairs('top', [[['a'], ['b']]]),
    params: [
      { key: 'inductanceMH', label: 'Inductance', unit: 'mH', kind: 'number' },
      { key: 'resistanceOhm', label: 'Resistance', unit: 'Ω', kind: 'number' },
      { key: 'purpose', label: 'Purpose', kind: 'text', default: '' },
    ],
    sim: { kind: 'none' },
    description: 'Coil with two terminals a, b (top), each wired to a breakout pin, e.g. a flux-bias coil or a small '
      + 'magnet at the sample. (Before pins: one twisted-pair port "pair", see model/migrate.ts.)',
  },
  {
    id: 'rfthermometer', name: 'Heated load with thermometer (noise calibration)', category: 'Thermometry', symbol: 'rfthermometer',
    ports: () => [{ id: 'p', side: 'top', offset: 0.6 }],
    params: thermometerParams,
    sim: { kind: 'termination' },
    description: 'Temperature-controlled 50 Ω load (resistor on a heater, with a thermometer) used to calibrate the noise '
      + 'temperature of an amplification chain, e.g. through a switch port. One RF port p (top). Simulated as a matched '
      + 'load like the 50 Ω termination; its temperature is not used by the simulation. Sensor, calibration and readout '
      + 'are left blank to fill in.',
  },
  {
    // Id "thermometer" kept from version 1.0 (existing files): it is the DC resistance sensor.
    id: 'thermometer', name: 'Resistance thermometer (DC sensor)', category: 'Thermometry', symbol: 'thermometer',
    ports: () => pinPairs('top', [[['a'], ['b']]]),
    params: thermometerParams,
    sim: { kind: 'none' },
    description: 'Resistance thermometer (e.g. at the sample or a plate), read out over DC wiring. Two DC terminals a, b '
      + '(top), each wired to a breakout pin; sensor, calibration and readout are left blank to fill in. For a '
      + 'calibration point in a microwave line use "Thermometer on RF line".',
  },
];

/** Built-in types by id. For lookups that must also see custom types use typeOf(id, setup) from ./registry. */
export const TYPE_BY_ID: Record<string, ComponentType> = Object.fromEntries(COMPONENT_TYPES.map((t) => [t.id, t]));
