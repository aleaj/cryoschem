/**
 * Core data model. The Setup document is the single source of truth:
 * the editor, the (future) S-parameter simulation, the (future) PDF renderer
 * and the (future) version diff all read this structure — never the canvas state.
 *
 * Three levels of specificity for a placed element:
 *   ComponentType  (generic: "attenuator", "HEMT amplifier", "circulator")
 *     └─ Part      (a catalogue model: "XYZ 2082-6418-20", with datasheet + nominal S-params)
 *         └─ Instance (a physical unit placed in this setup: serial number, measured S-params)
 */

export const SETUP_SCHEMA = 'cryoschem/setup@1' as const;

export type ParamValue = number | string | boolean;

/**
 * What a port carries. 'rf' (default): one coax / RF line. 'dc-bus': a whole twisted-pair DC loom
 * (drawn as a bus). 'dc-pair': a single twisted pair (custom types; the built-in types use pins). 'dc-pin': one DC
 * wire (a breakout pin, a coil or DC-source terminal); drawn thin like a pair.
 */
export type PortKind = 'rf' | 'dc-bus' | 'dc-pair' | 'dc-pin';
export const PORT_KINDS: readonly PortKind[] = ['rf', 'dc-bus', 'dc-pair', 'dc-pin'];

/** A port on a component, e.g. "1"/"2" for a two-port, "com"/"1".."6" for a switch. */
export interface PortDef {
  id: string;
  /** Display name. For a placed instance, Instance.portLabels overrides it (see portsOf). */
  label?: string;
  side: 'top' | 'bottom' | 'left' | 'right';
  /** Position along the side, 0..1 (default 0.5). */
  offset?: number;
  /** Default 'rf'. */
  kind?: PortKind;
}

export interface ParamDef {
  key: string;
  label: string;
  unit?: string;
  kind: 'number' | 'text' | 'boolean';
  default?: ParamValue;
}

/** How the element will be modelled when no measured / datasheet Touchstone is available. */
export type SimModel =
  | { kind: 'attenuator'; param: string }        // flat |S21| = -param dB, matched
  | { kind: 'amplifier'; gainParam: string }     // flat gain, unilateral, matched
  | { kind: 'thru' }
  | { kind: 'termination' }
  | { kind: 'none' };                            // needs data to be simulated

export interface ComponentType {
  id: string;
  name: string;
  /** Palette group. Built-in types use one of BUILTIN_CATEGORIES (library/componentTypes.ts); custom types may use any string. */
  category: string;
  symbol: string;
  /** Inline SVG markup for the symbol (custom types). When present it is drawn instead of `symbol`. */
  svg?: string;
  /** Port list may depend on parameters (e.g. number of switch throws). */
  ports: (params: Record<string, ParamValue>) => PortDef[];
  params: ParamDef[];
  /** Signal-flow ordering of ports for 2-port simulation: [input, output]. */
  flow?: [string, string];
  sim: SimModel;
  description?: string;
  /** True for user-defined types (from Setup.customTypes). */
  custom?: boolean;
  /** Summary template with {paramKey} placeholders, e.g. "{attenuationDb} dB". */
  summary?: string;
}

/** A user-defined component type stored in the setup (JSON-serialisable, unlike ComponentType). */
export interface CustomTypeDef {
  id: string;
  name: string;
  category: string;
  symbol: string;
  /** Inline SVG markup for the symbol (optional). */
  svg?: string;
  ports: PortDef[];
  params: ParamDef[];
  flow?: [string, string];
  sim: SimModel;
  /** Template, e.g. "{attenuationDb} dB". */
  summary?: string;
  description?: string;
}

/** Colour of a palette category (ComponentType.category). `color` is "#rrggbb" (lower case). */
export interface CategoryDef {
  name: string;
  color: string;
}

/**
 * A document attached to a part or a physical unit (datasheet, manual, calibration report). Only PDFs for now.
 * The file lives in the project's datasheets/ folder; the setup keeps only its path (model/attachments.ts).
 */
export interface Attachment {
  /**
   * Relative path of the PDF in the project's datasheets folder, e.g. "datasheets/parts/p-hemt/CITLF3.pdf"
   * (model/datasheetPath.ts). Older setups: a key into Setup.files holding a data URL (migrated on load).
   */
  file: string;
  /** Original file name, e.g. "datasheet.pdf". */
  name: string;
  /** Size of the file in bytes. */
  bytes: number;
  /** SHA-256 (hex) of the file when stored, to notice a file that changed on disk. */
  sha256?: string;
}

/** Display colour of a cable material (CablePart.material); same shape as CategoryDef. */
export type MaterialDef = CategoryDef;

/** A catalogue model of a component (lab inventory entry). */
export interface Part {
  id: string;
  type: string;                // ComponentType.id
  manufacturer?: string;
  model: string;
  datasheetUrl?: string;
  /** Nominal parameter values (override type defaults). */
  params?: Record<string, ParamValue>;
  /** Key into Setup.files: datasheet / vendor S-parameter data. */
  touchstone?: string;
  /** Datasheets / manuals of this model (shared by every element using the part). Omitted when empty. */
  attachments?: Attachment[];
  notes?: string;
}

/** A cable model (used on connections). */
export interface CablePart {
  id: string;
  name: string;               // e.g. "SS-SS 0.86 mm semi-rigid"
  /** Coax line or twisted-pair DC loom. Absent = not specified. */
  kind?: 'coax' | 'twisted-pair' | 'other';
  /** Number of twisted pairs in a loom (twisted-pair cables). */
  pairs?: number;
  /**
   * Conductor material(s), free text, e.g. "NbTi/NbTi", "SS/SS" (inner/outer), "CuNi". Wires are drawn in the
   * material's colour (model/materials.ts). A hardware property: changing it counts in the diff.
   */
  material?: string;
  diameterMm?: number;
  lossDbPerMAt?: { freqGHz: number; dB: number; temperature?: string };
  /** Built-in loss model (sim/cables.ts CABLE_MODELS id, e.g. "SC-086/50-SS-SS"). Omitted: found in `name` if present. */
  catalog?: string;
  datasheetUrl?: string;
  notes?: string;
}

export interface Stage {
  id: string;                  // "RT", "50K", "4K", "Still", "CP", "MXC"
  label: string;
  temperature: string;         // free text: "300 K", "~10 mK"
  /** Numeric temperature for the simulation, K. Omitted: read from `temperature` (sim/temperature.ts). */
  temperatureK?: number;
  height: number;              // layout height of the band in canvas units
}

export interface Line {
  id: string;
  label: string;               // "In 1", "Out 3", "Drive 2"
  role: 'input' | 'output' | 'drive' | 'flux' | 'pump' | 'dc' | 'other';
  notes?: string;
}

export interface MeasuredData {
  /** Key into Setup.files: measured Touchstone data of this unit. */
  file?: string;
  /**
   * Key into Setup.files: measured noise temperature vs frequency of this unit (amplifiers; format in
   * sim/noiseData.ts). Used by the noise simulation in its frequency range instead of the noise parameters.
   */
  noiseFile?: string;
  date?: string;
  temperature?: string;        // "4 K", "RT", …
  notes?: string;
}

export interface Instance {
  id: string;
  /** Ids of Setup.tags this element belongs to (sorted, omitted when empty). Presentation only: not a hardware change in the diff. */
  tags?: string[];
  type: string;                // ComponentType.id
  part?: string;               // Part.id
  label?: string;
  serial?: string;
  stage: string;               // Stage.id — derived from position on drop, stored for sim/export
  line?: string;               // Line.id
  position: { x: number; y: number };
  /** Draw upside-down (signal flows bottom → top), e.g. output-line HEMTs. */
  flip?: boolean;
  /**
   * Draw mirrored left ↔ right (in the element's own frame, like `flip`, before rotation). Layout only (not a
   * hardware change in the diff): ports keep their ids, only the side they are drawn on changes.
   */
  flipH?: boolean;
  /**
   * Clockwise rotation of the drawn element, degrees (default 0, omitted when 0). Applied after `flip`:
   * the symbol is first mirrored by flip, then rotated about its box centre. Layout only (not a hardware
   * change in the diff). `position` is the top-left corner of the rotated (and scaled) box; see layout/geometry.ts.
   */
  rotation?: 0 | 90 | 180 | 270;
  /** Drawing scale of the element (default 1, omitted when 1; the editor allows 0.5–3). Layout only. */
  scale?: number;
  params?: Record<string, ParamValue>;
  /**
   * Display names of this unit's ports (port id → name), e.g. { "1": "readout", "2": "flux" }.
   * Display only: connections keep referring to the stable port ids. Overrides the type's port labels.
   */
  portLabels?: Record<string, string>;
  /**
   * Ports of this unit that are not drawn (ids in the type's port order; omitted when empty), e.g. unused OPX+
   * outputs. Display only: the ports still exist in the type, and a port with a wire is always drawn (portsOf).
   */
  hiddenPorts?: string[];
  /**
   * RF ports of this unit closed with a 50 Ω termination mounted directly on the port (ids, sorted; omitted when
   * empty), drawn as a small load cap at the port instead of a separate termination element and wire. A hardware
   * change in the diff. A terminated port takes no wire (model/validate.ts); the simulation loads it like the
   * `termination` type (model/terminations.ts, sim/solve.ts). A terminated port is always drawn (never hidden).
   */
  terminatedPorts?: string[];
  measured?: MeasuredData;
  /** Documents of this physical unit (e.g. a calibration report), or of an element without a part. Omitted when empty. */
  attachments?: Attachment[];
  notes?: string;
}

export interface PortRef { component: string; port: string }

/** A user tag (Setup.tags): a named colour assigned to elements and wires, e.g. one per person or experiment. `color` is "#rrggbb". */
export interface TagDef {
  id: string;
  name: string;
  color: string;
}

export interface Connection {
  id: string;
  /** Ids of Setup.tags this wire belongs to (sorted, omitted when empty). Presentation only: not a hardware change in the diff. */
  tags?: string[];
  from: PortRef;
  to: PortRef;
  cable?: { part?: string; lengthM?: number; notes?: string };
}

export interface Setup {
  schema: typeof SETUP_SCHEMA;
  id: string;
  name: string;
  fridge?: string;
  date?: string;
  notes?: string;
  stages: Stage[];
  lines: Line[];
  components: Instance[];
  connections: Connection[];
  /** Project-local catalogue (parts used or defined in this setup). */
  parts: Part[];
  cables: CablePart[];
  /** User-defined component types (created in the app or imported from a component library). Omitted when empty. */
  customTypes?: CustomTypeDef[];
  /**
   * Display colours of palette categories (built-in or user), e.g. one colour per person's components.
   * Presentation only: not a hardware change in the diff. Sorted by name, omitted when empty (model/categories.ts).
   */
  categories?: CategoryDef[];
  /**
   * User tags (who uses what, which experiment): many-to-many with elements and wires via their `tags` ids.
   * Sorted by name, omitted when empty (model/tags.ts). Presentation only: not a hardware change in the diff.
   */
  tags?: TagDef[];
  /**
   * Wire colours per cable material, overriding the built-in defaults (model/materials.ts). Presentation only:
   * not a hardware change in the diff. Sorted by name, omitted when empty.
   */
  materials?: MaterialDef[];
  /** Attached Touchstone files, keyed by name (text). PDFs are files in datasheets/, not here (see Attachment). */
  files: Record<string, string>;
}
