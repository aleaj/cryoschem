/**
 * Proposals for filling a unit / part from the text of a PDF (test report, datasheet). Pure: text in, proposals out;
 * applying chosen proposals is Setup → Setup. The text comes from pdf.js in the browser (editor/pdfText.ts); the
 * review dialog (editor/PdfFillDialog.tsx) shows every proposal with the line it came from and changes nothing
 * until the user ticks it and confirms.
 *
 * What is looked for, and only when clearly labelled on the same line (or a label alone on a line followed by the
 * value on the next one, for the serial):
 *  - serial number: "Serial No.", "Serial number", "Serial #", "S/N", "SN:" (the value must contain a digit);
 *  - model / part number: "Model:", "Model No.", "Part No.", "Part number", "P/N:";
 *  - manufacturer: "Manufacturer:", "Manufactured by", "Mfr.:", "Mfg.:", "Vendor:";
 *  - numeric parameters of the component type that have a unit (ParamDef.unit; unitless counts such as the number
 *    of switch throws are configuration, not read): the parameter's label or a known synonym, then a number with a
 *    unit of the same kind (converted, e.g. MHz → GHz), or the unit in brackets after the label ("Gain (dB) 40").
 *    The band (fMinGHz / fMaxGHz) comes from a labelled range, e.g. "Frequency range: 4–8 GHz". Short symbols (Vd,
 *    Id, Vg, NF, …) count as a label before ":" / "=" or as the whole first cell of a table row ("Vds   0.7 V").
 * Qualifiers (typ., min., >, ≈, or a "Min" / "Max" / "Typ" column header) are kept as a note; ranges for single
 * values (e.g. "Gain 38–42 dB") are not proposed. Values under a heading about maximum ratings ("Absolute maximum
 * ratings") are not read; bias values (drain / gate voltage, drain current) given as a minimum or maximum are not either.
 *
 * Temperature of a text value (Proposal.temperature, shown in the dialog, and written with the value into the notes
 * when applied): named on the same line ("Gain at 4 K: 40 dB", "(4 K)"), else in the column header of a table ("300 K",
 * "T = 4 K", "RT"), else in the nearest heading above it on the page that names one ("Nominal bias @ 5 K", "Measured
 * data, Tamb=5 K", "Cryogenic performance (4 K)"; a heading with two temperatures, "77 K vs 3 K", ends the scope of the
 * previous one). A table row with a value per temperature column gives one proposal per column; the same value found
 * with and without a temperature is one proposal (with the temperature).
 *
 * Unlabelled title lines, as in vendor test reports ("XYZ-AMP4_8 s/n 12AB", "4-8 GHz Cryogenic Low Noise Amplifier",
 * footer "Example Microwave • www.examplemicrowave.com"), give, with a note saying they were not labelled:
 *  - model: the one to three words before a serial number at the start of a line;
 *  - manufacturer: a name in the same line as a web address whose letters spell the domain name;
 *  - band: a frequency range at the start of a line, followed by words.
 *
 * Curves of vector charts (model/pdfCharts.ts; the plotted points themselves, not traced pixels), recognised by their
 * legend entry or axis title, whatever the vendor:
 *  - amplifiers (a gain parameter): a gain curve in dB → S-parameters with |S21| only (gainTouchstone) and the median
 *    gain over the band; a noise curve in K → noise data (sim/noiseData.ts) and the median noise temperature;
 *  - other 2-ports and circulators: a transmission curve (S21, insertion loss) with, when present, isolation (S12) and
 *    port match (S11, return loss) → a 2- or 3-port Touchstone file, and the medians of the type's parameters
 *    (insertion loss, isolation, return loss, attenuation). Reciprocal elements get S12 = S21; a circulator's ports
 *    are assumed alike. What the curves do not give is written as 0 and stated in the file;
 *  - directional couplers (4 RF ports): a coupling curve (required) with, when present, insertion loss (through),
 *    isolation or directivity, and return loss, from any chart at the same temperature → a 4-port Touchstone file in the
 *    type's port order. Entries without a curve take the generic model's value (sim/generic.ts: lossless through,
 *    directivity COUPLER_DIRECTIVITY_DB, matched ports); phases are assumed (through 0°, coupled and isolated paths 90°
 *    as in the generic model, reflections 90°, i.e. in quadrature with the through path); all four ports alike. A matrix
 *    that is not passive is scaled down per frequency; when that needs more than COUPLER_PASSIVITY_DB, no file is
 *    proposed (the curves do not fit together as read, e.g. an insertion loss that leaves out the coupled power).
 *    Curves labelled S21, S31, … are not used for couplers (the vendor's port numbering is not known). Switches are not
 *    read: a Touchstone file replaces the switch model whatever its selected throw (docs/SIMULATION.md).
 * Curves are grouped by chart and temperature (from the legend, chart title or heading: "@3K", "Tamb=5 K"); a group
 * with two curves of one kind (e.g. ten units in one plot) gives nothing, except the curves labelled with this unit's
 * serial number, which are this unit's measurement. Otherwise a test report (serial number in the text, data not
 * called typical) is the unit's measurement, and datasheet curves are the part's. Coldest measurement first.
 */
import { TYPE_BY_ID } from '../library/componentTypes';
import { add, type Complex, cplx, fromPolarDeg, mul } from '../sim/complex';
import { COUPLER_DIRECTIVITY_DB, GAMMA0 } from '../sim/generic';
import { formatNoiseData } from '../sim/noiseData';
import { fileUsed } from './attachments';
import { temperatureOf, type Chart, type ChartSeries } from './pdfCharts';
import type { Instance, ParamDef, ParamValue, Part, Setup } from './types';

/** One line of text per entry, top to bottom; columns separated by three or more spaces (see itemsToLines). */
export interface PdfPage { page: number; lines: string[]; charts?: Chart[] }

/** A positioned text run as pdf.js returns it (x, y of the baseline origin in PDF units, y upwards). */
export interface TextRun { str: string; x: number; y: number; width: number; height: number }

/** Separator for a wide horizontal gap (a table column); value extraction stops there. */
export const COLUMN_GAP = '   ';

/**
 * Lines of a page from positioned text runs: runs whose baselines are within ~half a text height are one line
 * (top to bottom), ordered left to right; a gap wider than ~1.5 text heights becomes COLUMN_GAP, a smaller one a space.
 */
export function itemsToLines(runs: TextRun[]): string[] {
  const items = runs.filter((r) => r.str.trim() !== '');
  if (!items.length) return [];
  const hs = items.map((r) => r.height).filter((h) => h > 0).sort((a, b) => a - b);
  const hMed = hs.length ? hs[Math.floor(hs.length / 2)] : 10;
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: TextRun[][] = [];
  for (const r of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - r.y) <= 0.5 * hMed) row.push(r); else rows.push([r]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let s = '';
    let end = -Infinity;
    for (const r of row) {
      const h = r.height > 0 ? r.height : hMed;
      const gap = r.x - end;
      if (s) s += gap > 1.5 * h ? COLUMN_GAP : gap > 0.1 * h && !/\s$/.test(s) && !/^\s/.test(r.str) ? ' ' : '';
      s += r.str;
      end = Math.max(end, r.x + r.width);
    }
    return s.replace(/\s+$/, '');
  }).filter((l) => l.trim() !== '');
}

export type FillField = 'serial' | 'model' | 'manufacturer' | 'touchstone' | 'noiseData' | `param:${string}`;

export interface Proposal {
  field: FillField;
  /** "Serial number", "Gain", … */
  label: string;
  /** Proposed value (numbers in the parameter's unit). */
  value: string | number;
  /** The parameter's unit, for display. */
  unit?: string;
  /** How the value was read: "converted from 4000 MHz", "typical", "lower bound (>)", … */
  note?: string;
  /** PDF file name (several PDFs can be read at once). */
  file?: string;
  page: number;
  /** The text line it came from (shortened around the match when long). */
  snippet: string;
  /** Number of other places with the same value. */
  alsoAt?: number;
  /** touchstone / noiseData: the file text (value = its file name). */
  data?: string;
  /** Measurement temperature, e.g. "5 K", "room temperature" (curves: legend, chart title or heading; text values: see findProposals). */
  temperature?: string;
  /** Where the temperature was read, e.g. 'heading "Nominal bias @ 5 K"', 'column "4 K"', 'same line'. */
  temperatureFrom?: string;
  /** touchstone / noiseData: where the file goes: the unit (its measurement) or its part (datasheet data). */
  target?: 'unit' | 'part';
  /** touchstone / noiseData: the points, for a preview ([GHz, dB] or [GHz, K]). */
  points?: [number, number][];
}

/** Plain fields first, then parameters in the type's order. */
export const FIELD_LABEL: Record<'serial' | 'model' | 'manufacturer' | 'touchstone' | 'noiseData', string> = {
  serial: 'Serial number', model: 'Model / part number', manufacturer: 'Manufacturer',
  touchstone: 'Measured S-parameters (S21 from the gain curve)', noiseData: 'Measured noise temperature vs frequency',
};

// ───────────────────────── text helpers ─────────────────────────

const SNIPPET_MAX = 140;
function snippetOf(line: string, at: number): string {
  const t = line.replace(/\s{3,}/g, ' · ').trim();
  if (t.length <= SNIPPET_MAX) return t;
  const k = Math.max(0, Math.min(at - 40, t.length - SNIPPET_MAX));
  return `${k > 0 ? '…' : ''}${t.slice(k, k + SNIPPET_MAX).trim()}${k + SNIPPET_MAX < t.length ? '…' : ''}`;
}

/** Text up to a column gap (or the end of the line). */
const untilColumn = (s: string) => s.split(/\s{3,}|\t/)[0];

const MINUS = /[−–]/g; // U+2212 minus sign, en dash used as minus
const num = (s: string) => Number(s.replace(MINUS, '-').replace(/^\+/, ''));

// ───────────────────────── serial / model / manufacturer ─────────────────────────

interface Hit { field: FillField; label: string; value: string | number; unit?: string; note?: string; page: number; snippet: string; data?: string; temperature?: string; temperatureFrom?: string; points?: [number, number][]; target?: 'unit' | 'part' }

/** A serial-number token: starts alphanumeric, contains a digit, 2–40 chars of letters, digits and - _ / . */
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9\-_/.]{1,39}/;
const UNIT_AFTER = /^\s*(?:dBm?|dBc|Hz|kHz|MHz|GHz|K|mK|%|V|mV|A|mA|W|mW|Ω|ohms?)(?![A-Za-z])/;

function serialHits(p: PdfPage): Hit[] {
  const out: Hit[] = [];
  // Label, then a separator; "SN" alone needs ":" or "#" (it is also tin, or part of S/N ratio).
  const re = /\b(serial\s*(?:number|no\.?|num(?:ber)?\.?|#)?|s\/n|sn(?=\s*[:#]))\s*(?:[:#.]\s*)*/gi;
  p.lines.forEach((line, i) => {
    for (const m of line.matchAll(re)) {
      const after = line.slice(m.index! + m[0].length);
      let value: string | undefined, snippet = snippetOf(line, m.index!);
      const t = TOKEN.exec(after);
      if (t) {
        if (UNIT_AFTER.test(after.slice(t[0].length))) continue; // "S/N 20 dB" is a signal-to-noise ratio
        value = t[0];
      } else if (!untilColumn(after).trim() && i + 1 < p.lines.length) {
        // Label alone (in its column), value on the next line.
        const t2 = TOKEN.exec(p.lines[i + 1].trim());
        if (t2 && !UNIT_AFTER.test(p.lines[i + 1].trim().slice(t2[0].length))) { value = t2[0]; snippet = `${snippetOf(line, m.index!)} ⏎ ${snippetOf(p.lines[i + 1], 0)}`; }
      }
      value = value?.replace(/[./_-]+$/, '');
      if (!value || value.length < 2 || !/\d/.test(value)) continue;
      out.push({ field: 'serial', label: FIELD_LABEL.serial, value, page: p.page, snippet });
    }
  });
  return out;
}

/** Words that start another label on the same line ("Model: X Serial No.: Y"). */
const NEXT_LABEL = /^(?:serial|s\/n|sn|manufacturer|mfr\.?|mfg\.?|vendor|date|model|part|p\/n|rev\.?|revision|type|lot)$/i;

/**
 * Up to `maxWords` words of the text after a label, up to the next column or the next label ("Word:"); undefined
 * unless the first word looks like a name or number (has a digit or a capital letter: not "the part number is …").
 */
function phrase(after: string, maxWords: number, maxLen: number): string | undefined {
  const words: string[] = [];
  for (const w of untilColumn(after).trim().split(/\s+/).filter(Boolean)) {
    if (words.length >= maxWords || /:$/.test(w) || (words.length && NEXT_LABEL.test(w))) break;
    words.push(w);
  }
  const v = words.join(' ').replace(/[,;.]+$/, '').slice(0, maxLen).trim();
  return v && /[A-Z0-9]/.test(words[0] ?? '') ? v : undefined;
}

function labelledHits(p: PdfPage, field: 'model' | 'manufacturer', re: RegExp, maxWords: number, maxLen: number): Hit[] {
  const out: Hit[] = [];
  for (const line of p.lines) {
    for (const m of line.matchAll(re)) {
      const v = phrase(line.slice(m.index! + m[0].length), maxWords, maxLen);
      if (v) out.push({ field, label: FIELD_LABEL[field], value: v, page: p.page, snippet: snippetOf(line, m.index!) });
    }
  }
  return out;
}

// Clearly labelled only: "Model:" / "Model No." / "Model number" / "Part No." / "Part number" / "P/N:" (a colon or "No."/"number").
const MODEL_RE = /\b(?:(?:model|part)\s*(?:no\.?|number|#)\s*:?|model\s*:|p\/n\s*[:#]?|part\s*:)\s*/gi;
const MFR_RE = /\b(?:manufacturer\s*:|manufactured\s+by\s*:?|mfr\.?\s*:|mfg\.?\s*:|vendor\s*:)\s*/gi;

// ───────────────────────── unlabelled title lines ─────────────────────────

const UNLABELLED = 'not labelled in the PDF';

/** "XYZ-AMP4_8 s/n 12AB": one to three words before a serial number at the start of a line. */
function titleModelHits(p: PdfPage): Hit[] {
  const out: Hit[] = [];
  for (const line of p.lines) {
    const m = /^\s*(\S+(?:\s\S+){0,2}?)\s+(?:s\/n|serial\s*(?:no\.?|number|#)?)\s*[:#]?\s*[A-Za-z0-9]/i.exec(untilColumn(line));
    if (!m) continue;
    const v = m[1].trim();
    // A model has a digit and no label punctuation ("Unit:", "Report").
    if (!/\d/.test(v) || /[:=]/.test(v) || v.length > 40) continue;
    out.push({ field: 'model', label: FIELD_LABEL.model, value: v, note: `${UNLABELLED}: the text before the serial number`, page: p.page, snippet: snippetOf(line, 0) });
  }
  return out;
}

/** "Example Microwave • www.examplemicrowave.com": a name whose letters spell the domain of a web address on the line. */
function webNameHits(p: PdfPage): Hit[] {
  const out: Hit[] = [];
  for (const line of p.lines) {
    const w = /\bwww\.([a-z0-9-]+)\.[a-z.]{2,}/i.exec(line);
    if (!w) continue;
    const domain = w[1].toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const part of line.split(/\s*[•|·;,]\s*|\s{3,}/)) {
      const name = part.trim();
      if (!name || /www\.|@|https?:/i.test(name)) continue;
      if (name.toLowerCase().replace(/[^a-z0-9]/g, '') === domain && /^[A-Z]/.test(name)) {
        out.push({ field: 'manufacturer', label: FIELD_LABEL.manufacturer, value: name, note: `${UNLABELLED}: the name that matches the web address www.${w[1]}…`, page: p.page, snippet: snippetOf(line, line.indexOf(name)) });
      }
    }
  }
  return out;
}

/** "Circulator   XYZ-CIRC1": a table row whose first cell names the element's type and whose second is a model number. */
function tableModelHits(p: PdfPage, typeName?: string): Hit[] {
  const word = typeName?.replace(/\(.*?\)/g, '').trim().toLowerCase();
  if (!word || word.length < 4) return [];
  const out: Hit[] = [];
  for (const line of p.lines) {
    const cells = line.split(/\s{3,}|\t/).map((c) => c.trim()).filter(Boolean);
    if (cells.length !== 2 || cells[0].toLowerCase() !== word) continue;
    const v = cells[1];
    if (!/^[A-Za-z0-9][A-Za-z0-9_\-./]{2,39}$/.test(v) || !/\d/.test(v) || !/[A-Z]/.test(v)) continue;
    out.push({ field: 'model', label: FIELD_LABEL.model, value: v, note: `${UNLABELLED} as such: the model in the table row "${cells[0]}"`, page: p.page, snippet: snippetOf(line, 0) });
  }
  return out;
}

/** "4-8 GHz Cryogenic Low Noise Amplifier": a frequency range at the start of a line, then words. */
function titleBandHits(p: PdfPage, params: ParamDef[]): Hit[] {
  const lo = params.find((x) => x.key === 'fMinGHz'), hi = params.find((x) => x.key === 'fMaxGHz');
  if (!lo || !hi) return [];
  const out: Hit[] = [];
  for (const line of p.lines) {
    const m = /^\s*(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(GHz|MHz)\s+[A-Za-z]/.exec(untilColumn(line));
    if (!m) continue;
    const f = m[3] === 'MHz' ? 1e-3 : 1;
    const a = round(Number(m[1]) * f), b = round(Number(m[2]) * f);
    if (!(b > a)) continue;
    const note = `${UNLABELLED}: frequency range at the start of a title line${m[3] === 'MHz' ? `; converted from ${m[1]}–${m[2]} MHz` : ''}`;
    const snippet = snippetOf(line, 0);
    out.push({ field: 'param:fMinGHz', label: lo.label, value: a, unit: 'GHz', note, page: p.page, snippet });
    out.push({ field: 'param:fMaxGHz', label: hi.label, value: b, unit: 'GHz', note, page: p.page, snippet });
  }
  return out;
}

// ───────────────────────── chart curves ─────────────────────────

/** What a curve is, from its legend entry (else its axis title), and the unit it must have. */
type CurveKind = 'gain' | 'noise' | 'fwd' | 'rev' | 'refl' | 'coupling' | 'directivity';
const CURVE_KINDS: [CurveKind, RegExp, string][] = [
  ['gain', /\bgain\b/i, 'dB'],
  ['noise', /\bnoise\b/i, 'K'],
  ['fwd', /\bS21\b|insertion loss|\btransmission\b/i, 'dB'],
  ['rev', /\bisolation\b|\bS12\b/i, 'dB'],
  ['refl', /\bS11\b|\bS22\b|port match|return loss|\bVSWR\b/i, 'dB'],
];
/** Directional couplers: by name only (S21, S31 … depend on the vendor's port numbering, which is not known). */
const COUPLER_KINDS: [CurveKind, RegExp, string][] = [
  ['coupling', /\bcoupl(?:ing|ed)\b/i, 'dB'],
  ['directivity', /\bdirectivity\b/i, 'dB'],
  ['rev', /\bisolation\b/i, 'dB'],
  ['fwd', /insertion loss|\bthrough\b|\btransmission\b|\bmain ?line\b/i, 'dB'],
  ['refl', /port match|return loss|\bVSWR\b/i, 'dB'],
];
const kindOf = (s: ChartSeries, coupler = false): CurveKind | undefined => {
  const text = s.name ?? s.axis.title ?? '';
  // Flatness / deviation curves are not the quantity itself.
  if (coupler && /flatness|deviation|variation|tracking|balance/i.test(text)) return undefined;
  const k = (coupler ? COUPLER_KINDS : CURVE_KINDS).filter(([, re, unit]) => re.test(text) && s.axis.unit === unit && !/VSWR/i.test(text));
  return k.length === 1 ? k[0][0] : undefined;
};

/** An S-matrix entry: magnitude (angle 0) or [magnitude, angle in degrees]. */
type SEntry = number | [number, number];

/** Touchstone v1 text from S-matrices per frequency (GHz, magnitude/angle; s[i][j] = S(i+1)(j+1)). */
function touchstoneText(n: number, rows: { f: number; s: SEntry[][] }[], comments: string[]): string {
  const mag = (v: number) => Number(v.toPrecision(6));
  const pair = (e: SEntry) => (typeof e === 'number' ? `${mag(e)} 0` : `${mag(e[0])} ${Number(e[1].toFixed(3))}`);
  return [
    ...comments.map((c) => `! ${c}`),
    '# GHz S MA R 50',
    ...rows.map(({ f, s }) => {
      // 2-port files list S11 S21 S12 S22; others row by row.
      const order = n === 2 ? [[0, 0], [1, 0], [0, 1], [1, 1]] : s.flatMap((r, i) => r.map((_, j) => [i, j]));
      return `${Number(f.toFixed(6))} ${order.map(([i, j]) => pair(s[i][j])).join(' ')}`;
    }),
  ].join('\n') + '\n';
}

/** Largest singular value of a complex matrix (power iteration on SᴴS): above 1, the matrix is not passive. */
export function maxSingular(s: Complex[][]): number {
  const n = s.length;
  // y = S x, then x = Sᴴ y; ‖Sᴴ S x‖ / ‖x‖ → σ²max.
  let x: Complex[] = Array.from({ length: n }, (_, i) => cplx(1 + 0.37 * i, 0.11 * i));
  let lam = 0;
  for (let it = 0; it < 200; it++) {
    const y = s.map((row) => row.reduce((acc, v, j) => add(acc, mul(v, x[j])), cplx(0)));
    const z = Array.from({ length: n }, (_, j) => s.reduce((acc, row, i) => add(acc, mul(conj(row[j]), y[i])), cplx(0)));
    const nz = Math.sqrt(z.reduce((a, v) => a + v.re * v.re + v.im * v.im, 0));
    const nx = Math.sqrt(x.reduce((a, v) => a + v.re * v.re + v.im * v.im, 0));
    if (!(nz > 0)) return 0;
    const next = nz / nx;
    x = z.map((v) => cplx(v.re / nz, v.im / nz));
    if (Math.abs(next - lam) < 1e-12 * Math.max(1, next)) { lam = next; break; }
    lam = next;
  }
  return Math.sqrt(lam);
}
const conj = (a: Complex): Complex => cplx(a.re, -a.im);

/**
 * Largest scaling (dB) a coupler file built from curves may need to be passive. Beyond it the curves, as read, do not fit
 * together (e.g. an insertion loss that leaves out the coupled power of a 3 dB hybrid) and no file is proposed.
 */
export const COUPLER_PASSIVITY_DB = 0.5;

/** Measured S-parameters from a gain curve: |S21| = 10^(G/20); the rest is not in a gain plot. */
export function gainTouchstone(points: [number, number][], comments: string[]): string {
  return touchstoneText(2, points.map(([f, g]) => ({ f, s: [[0, 0], [10 ** (g / 20), 0]] })), [
    ...comments,
    'Only |S21| comes from the source: the phase of S21 and S11, S12, S22 are not in it and are written as 0',
    '(magnitude 0: no reflection, no reverse transmission).',
  ]);
}

/** Options for the chart proposals (from the element). */
export interface ChartOptions {
  /** The element's type id (circulator: 3-port file with circulation 1 → 2 → 3 → 1). */
  typeId?: string;
  /** Number of RF ports of the element. */
  rfPorts?: number;
  /** The unit's serial number: curves labelled with it are this unit's measurement. */
  serial?: string;
  /** Band for the median values, GHz (else the band read from the PDF, else the whole curve). */
  band?: [number, number];
  /** Base of the proposed file names (e.g. the PDF name without extension). */
  baseName?: string;
  /** Name of the element's type ("Circulator (3-port)"): rows of a model table that name it give the model. */
  typeName?: string;
  /** The element is reciprocal (passive, no ferrite): S12 = S21. Default: true unless it has a gain or is a circulator / isolator type. */
  reciprocal?: boolean;
  /** Port ids in data (Touchstone) order (model/resolve.ts dataPortOrder); default: the type's port order. Used for couplers. */
  portOrder?: string[];
}

/** Linear interpolation of a curve at x (clamped to its ends). */
function interp(pts: [number, number][], x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m][0] <= x) lo = m; else hi = m; }
  const t = (x - pts[lo][0]) / (pts[hi][0] - pts[lo][0] || 1);
  return pts[lo][1] + t * (pts[hi][1] - pts[lo][1]);
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const fmtK = (t: number) => (t < 1 ? `${round(t * 1000)} mK` : `${round(t)} K`);
const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
const tokenIn = (name: string | undefined, tok: string) => !!name && new RegExp(`(?:^|[\\s,;:(])${escapeRe(tok)}(?:$|[\\s,;:)])`, 'i').test(name);

/** A set of curves measured together: one chart at one temperature, or the curves of one serial number. */
interface CurveGroup { charts: Chart[]; tempK?: number; byKind: Map<CurveKind, ChartSeries[]>; serial?: string }

function chartHits(charts: Chart[], params: ParamDef[], band: [number, number] | undefined, file: string | undefined, o: ChartOptions, docSerial: boolean): Hit[] {
  const has = (k: string) => params.some((p) => p.key === k && p.kind === 'number');
  const nPorts = o.rfPorts;
  const circ = o.typeId === 'circulator' && nPorts === 3;
  const amp = has('gainDb');
  const passive2 = !amp && nPorts === 2;
  const reciprocal = o.reciprocal ?? !/^(?:isolator|isolator2|circulator)$/.test(o.typeId ?? '');
  const coupler = o.typeId === 'coupler' && nPorts === 4;
  if (!amp && !passive2 && !circ && !coupler) return [];
  const xf = (c: Chart) => (c.x.unit === 'GHz' ? 1 : c.x.unit === 'MHz' ? 1e-3 : undefined);
  const tempOf = (c: Chart, s: ChartSeries) => s.tempK ?? c.tempK;
  const chartOf = new Map<ChartSeries, Chart>();

  // Groups: per chart and temperature (couplers: all charts at one temperature, as coupling, directivity and loss are
  // often plotted apart); and, when the unit's serial number labels curves, those curves across charts.
  const groups: CurveGroup[] = [];
  const add = (g: CurveGroup, c: Chart, s: ChartSeries) => {
    const k = kindOf(s, coupler);
    if (!k) return;
    chartOf.set(s, c);
    if (!g.charts.includes(c)) g.charts.push(c);
    g.byKind.set(k, [...(g.byKind.get(k) ?? []), s]);
  };
  const byTemp = new Map<number | undefined, CurveGroup>();
  for (const c of charts) {
    if (xf(c) === undefined) continue;
    const temps = [...new Set(c.series.map((s) => tempOf(c, s)))];
    for (const t of temps) {
      const g: CurveGroup = coupler ? byTemp.get(t) ?? { charts: [], tempK: t, byKind: new Map() } : { charts: [], tempK: t, byKind: new Map() };
      for (const s of c.series) if (tempOf(c, s) === t) add(g, c, s);
      if (coupler) byTemp.set(t, g);
      else if (g.byKind.size) groups.push(g);
    }
  }
  if (coupler) groups.push(...[...byTemp.values()].filter((g) => g.byKind.size));
  if (o.serial && o.serial.trim().length >= 3) {
    const sn = o.serial.trim();
    const byT = new Map<number | undefined, CurveGroup>();
    for (const c of charts) {
      if (xf(c) === undefined) continue;
      for (const s of c.series) {
        if (!tokenIn(s.name, sn)) continue;
        const t = tempOf(c, s);
        if (!byT.has(t)) byT.set(t, { charts: [], tempK: t, byKind: new Map(), serial: sn });
        add(byT.get(t)!, c, s);
      }
    }
    groups.unshift(...byT.values());
  }
  groups.sort((a, b) => (a.serial ? 0 : 1) - (b.serial ? 0 : 1) || (a.tempK ?? Infinity) - (b.tempK ?? Infinity));

  const out: Hit[] = [];
  const base = safeName(o.baseName ?? (file ? file.replace(/\.[^.]+$/, '') : 'pdf')) || 'pdf';
  for (const g of groups) {
    const one = (k: CurveKind) => { const l = g.byKind.get(k); return l?.length === 1 ? l[0] : undefined; };
    const c0 = g.charts[0];
    const temp = g.tempK !== undefined ? fmtK(g.tempK) : undefined;
    const all = [...g.byKind.values()].flat();
    const temperatureFrom = temp === undefined ? undefined : all.some((s) => s.tempK !== undefined) ? 'chart legend' : 'chart title or the text above the chart';
    const typical = g.charts.some((c) => /typical/i.test(`${c.context ?? ''} ${c.title ?? ''}`));
    // A unit's own measurement: curves with its serial number, or a test report (serial number in the text) that
    // does not call its data typical. Otherwise datasheet data: the part's.
    const target: 'unit' | 'part' = g.serial || (docSerial && !typical) ? 'unit' : 'part';
    const where = g.charts.map((c) => `p. ${c.page}${c.title ? ` "${c.title}"` : ''}`).join(', ') + (c0.context ? `, "${c0.context}"` : '');
    const snippet = [...new Set(g.charts.flatMap((c) => [c.context, c.title]).filter(Boolean))].join(' · ') || `chart on p. ${c0.page}`;
    const tag = `${g.serial ? `_${safeName(g.serial)}` : ''}${temp ? `_${safeName(temp.replace(' ', ''))}` : ''}`;
    const approx = g.charts.some((c) => c.approximate) ? '; scale from the label positions (no grid lines): approximate' : '';
    // Frequencies strictly increasing (Touchstone and noise data need it): vertices that share a frequency after
    // rounding (a vertical step in the drawn curve) are merged into their mean.
    const pts = (s: ChartSeries) => {
      const out: [number, number, number][] = [];
      const f0 = xf(chartOf.get(s) ?? c0)!;
      for (const [x, y] of s.points) {
        const fx = round(x * f0), last = out[out.length - 1];
        if (last && fx <= last[0]) { last[1] += y; last[2]++; } else out.push([fx, y, 1]);
      }
      return out.map(([fx, sum, n]) => [fx, n > 1 ? sum / n : sum] as [number, number]);
    };
    const label = (s: ChartSeries) => s.name ?? s.axis.title ?? 'curve';
    const extra = (list: ChartSeries[]) => list.map((s) =>
      (s.dropped ? `; ${label(s)}: ${s.dropped} point${s.dropped > 1 ? 's' : ''} outside the plotted frequency span left out` : '')
      + (s.clipped ? `; ${label(s)}: ${s.clipped} point${s.clipped > 1 ? 's' : ''} beyond the y-axis range (drawn clipped) kept from the drawing data` : '')).join('');
    const src = (list: ChartSeries[]) => `${file ? `${file}, ` : ''}${where}; curve${list.length > 1 ? 's' : ''} ${list.map((s) => `"${label(s)}"`).join(', ')} (the plotted points of the vector chart)`;
    const meta = (list: ChartSeries[]) => [`Read from ${src(list)}`, ...(temp ? [`Measurement temperature: ${temp}`] : []), ...(typical ? ['Typical data of the model (datasheet), not of one unit'] : [])];
    const rangeOf = (p: [number, number][]) => `${p.length} points, ${round(p[0][0])}–${round(p[p.length - 1][0])} GHz`;
    const yRange = (p: [number, number][], u: string) => `${round(Math.min(...p.map((q) => q[1])))}–${round(Math.max(...p.map((q) => q[1])))} ${u}`;
    const filePart = (name: string) => ({ temperature: temp, temperatureFrom, target, page: c0.page, snippet, value: name });

    // Medians over the band.
    const inBandOf = (p: [number, number][]) => {
      const lo = band?.[0] ?? p[0][0], hi = band?.[1] ?? p[p.length - 1][0];
      return { lo, hi, ys: p.filter(([x]) => x >= lo - 1e-9 && x <= hi + 1e-9).map((q) => q[1]) };
    };
    const medianHit = (key: string, what: string, p: [number, number][], tf: (v: number) => number, unit: string, more = '') => {
      if (!has(key)) return;
      const { lo, hi, ys } = inBandOf(p);
      if (!ys.length) return;
      const vs = ys.map(tf);
      const pd = params.find((x) => x.key === key)!;
      out.push({
        field: `param:${key}`, label: pd.label, value: round(Number(median(vs).toPrecision(4))), unit, page: c0.page, snippet,
        ...(temp ? { temperature: temp, temperatureFrom } : {}),
        note: `median of the ${what} curve${g.serial ? ` of ${g.serial}` : ''}${temp ? ` at ${temp}` : ''} over ${round(lo)}–${round(hi)} GHz${band ? '' : ' (whole curve)'} (${round(Math.min(...vs))}–${round(Math.max(...vs))} ${unit})${typical ? '; typical data' : ''}${approx}${more}`,
      });
    };

    if (amp) {
      const gs = one('gain'), ns = one('noise');
      if (gs && nPorts === 2) {
        const p = pts(gs);
        out.push({
          field: 'touchstone', label: FIELD_LABEL.touchstone, ...filePart(`${base}${tag}_gain.s2p`), points: p,
          note: `${rangeOf(p)}, ${yRange(p, 'dB')}${temp ? ` at ${temp}` : ''}. Only |S21|: phase, S11, S12, S22 are not in the PDF (written as 0)${extra([gs])}${approx}`,
          data: gainTouchstone(p, meta([gs]).map((m, i) => (i === 0 ? `S21 magnitude from a gain curve. ${m}` : m))),
        });
      }
      if (ns && has('noiseK')) {
        const p = pts(ns);
        out.push({
          field: 'noiseData', label: FIELD_LABEL.noiseData, ...filePart(`${base}${tag}_noise.txt`), target: 'unit', points: p,
          note: `${rangeOf(p)}, ${yRange(p, 'K')}${temp ? ` at ${temp}` : ''}${extra([ns])}${approx}`,
          data: formatNoiseData({ fGHz: p.map((q) => q[0]), TK: p.map((q) => q[1]) }, meta([ns])),
        });
      }
      if (gs) medianHit('gainDb', 'gain', pts(gs), (v) => v, 'dB');
      if (ns) medianHit('noiseK', 'noise', pts(ns), (v) => v, 'K');
      continue;
    }

    // Signs: transmission in dB is ≤ 0 (a curve of positive "insertion loss" is negated); isolation, coupling and port
    // match are stored as S ≤ 0 dB (positive "isolation" / "coupling" / "return loss" values are negated).
    const neg = (p: [number, number][]) => (median(p.map((q) => q[1])) > 0 ? p.map(([x, y]) => [x, -y] as [number, number]) : p);
    const flip = (p: [number, number][]) => p.map(([x, y]) => [x, -y] as [number, number]);
    const lin = (v: number) => 10 ** (v / 20);

    if (coupler) {
      // Directional coupler: coupling required; through, isolation (or directivity) and port match when plotted.
      const cp = one('coupling');
      if (!cp) continue;
      const th = one('fwd'), iso = one('rev'), dir = one('directivity'), rl = one('refl');
      const order = o.portOrder ?? TYPE_BY_ID.coupler.ports({}).map((p) => p.id);
      const ix = ['in', 'out', 'cpl', 'iso'].map((id) => order.indexOf(id));
      if (order.length !== 4 || ix.some((i) => i < 0)) continue;
      const [iIn, iOut, iCpl, iIso] = ix;
      const cDb = neg(pts(cp)), thDb = th ? neg(pts(th)) : undefined, isoDb = iso ? neg(pts(iso)) : undefined;
      const dirDb = !iso && dir ? flip(neg(pts(dir))) : undefined; // directivity as a positive number of dB
      const rlDb = rl ? neg(pts(rl)) : undefined;
      let worst = 0; // largest down-scaling for passivity, dB
      const rows = cDb.map(([f, c]) => {
        const C = lin(c);
        const T = thDb ? lin(interp(thDb, f)) : Math.sqrt(Math.max(0, 1 - C * C));
        const L = isoDb ? lin(interp(isoDb, f)) : lin(c - (dirDb ? interp(dirDb, f) : COUPLER_DIRECTIVITY_DB));
        const G = rlDb ? lin(interp(rlDb, f)) : GAMMA0;
        const m: Complex[][] = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => cplx(0)));
        const set = (i: number, j: number, v: Complex) => { m[i][j] = v; m[j][i] = v; };
        for (const i of ix) m[i][i] = fromPolarDeg(G, 90);
        set(iIn, iOut, cplx(T)); set(iCpl, iIso, cplx(T));
        set(iIn, iCpl, fromPolarDeg(C, 90)); set(iOut, iIso, fromPolarDeg(C, 90));
        set(iIn, iIso, fromPolarDeg(L, 90)); set(iOut, iCpl, fromPolarDeg(L, 90));
        const sv = maxSingular(m);
        const k = sv > 1 ? 1 / sv : 1;
        worst = Math.max(worst, -20 * Math.log10(k));
        return { f, s: m.map((r) => r.map((v): SEntry => (Math.hypot(v.re, v.im) === 0 ? 0 : [Math.hypot(v.re, v.im) * k, (Math.atan2(v.im, v.re) * 180) / Math.PI]))) };
      });
      const used = [cp, th, iso ?? dir, rl].filter((s): s is ChartSeries => !!s);
      const worstTxt = `${Number(worst.toPrecision(2))} dB`;
      if (worst > COUPLER_PASSIVITY_DB) {
        medianHit('couplingDb', 'coupling', cDb, (v) => -v, 'dB', `. No S-parameter file: with these curves the coupler would put out more power than goes in (by up to ${worstTxt}, more than the ${COUPLER_PASSIVITY_DB} dB allowed for reading errors); e.g. an insertion loss curve that leaves out the coupled power. Attach a Touchstone file instead`);
        continue;
      }
      const assumptions = [
        `Port order: ${order.map((id, i) => `${i + 1} = ${id}`).join(', ')} (the coupler type's ports).`,
        'The four ports are assumed alike (symmetric, reciprocal coupler): S(out,in) = S(iso,cpl) = through, S(cpl,in) = S(iso,out) = coupling, S(iso,in) = S(cpl,out) = isolation, every S(i,i) = port match.',
        ...(th ? [] : ['Through (insertion loss) not in the source: generic model, lossless main line, |through| = √(1 − |coupling|²).']),
        ...(iso ? (dir ? ['The isolation curve is used, the directivity curve is not.'] : []) : dir ? ['Isolation = coupling − directivity.'] : [`Isolation not in the source: generic model, coupling − ${COUPLER_DIRECTIVITY_DB} dB (directivity ${COUPLER_DIRECTIVITY_DB} dB).`]),
        ...(rl ? [] : ['Port match not in the source: generic model, matched (|S(i,i)| = 0).']),
        'Phases are not in the source and are assumed: through 0°, coupled and isolated paths 90° (as in the generic model), reflections 90° (in quadrature with the through path).',
        ...(worst > 1e-4 ? [`Scaled down by up to ${worstTxt} to keep the matrix passive.`] : []),
        ...(used.length > 1 ? ['Other curves are interpolated linearly onto the frequencies of the coupling curve (held at their end values beyond their span).'] : []),
      ];
      const ranges = [`coupling ${yRange(flip(cDb), 'dB')}`, ...(thDb ? [`insertion loss ${yRange(flip(thDb), 'dB')}`] : []),
        ...(isoDb ? [`isolation ${yRange(flip(isoDb), 'dB')}`] : dirDb ? [`directivity ${yRange(dirDb, 'dB')}`] : []), ...(rlDb ? [`return loss ${yRange(flip(rlDb), 'dB')}`] : [])];
      out.push({
        field: 'touchstone', label: 'S-parameters (4-port, from the curves)', ...filePart(`${base}${tag}_sparams.s4p`), points: cDb,
        note: `${rangeOf(cDb)}; ${ranges.join(', ')}${temp ? ` at ${temp}` : ''}. ${assumptions.slice(1).join(' ')}${extra(used)}${approx}`,
        data: touchstoneText(4, rows, [...meta(used), ...assumptions]),
      });
      medianHit('couplingDb', 'coupling', cDb, (v) => -v, 'dB');
      continue;
    }

    // Passive non-reciprocal elements: transmission (S21 / insertion loss), isolation (S12), port match (S11).
    const fw = one('fwd');
    if (!fw) continue;
    const rv = one('rev'), rf = one('refl');
    const fp = pts(fw);
    const fwdDb = neg(fp), revDb = rv ? neg(pts(rv)) : undefined, reflDb = rf ? neg(pts(rf)) : undefined;
    const used = [fw, rv, rf].filter((s): s is ChartSeries => !!s);
    const missing = [!rv && !reciprocal && 'isolation (S12)', !rf && 'port match (S11)'].filter(Boolean) as string[];
    const rows = fwdDb.map(([f, t]) => {
      const T = lin(t), G = reflDb ? lin(interp(reflDb, f)) : 0;
      const R = revDb ? lin(interp(revDb, f)) : reciprocal ? T : 0;
      if (circ) return { f, s: [[G, R, T], [T, G, R], [R, T, G]] }; // 1 → 2 → 3 → 1: S21 = S32 = S13 = T, S12 = S23 = S31 = R
      return { f, s: [[G, R], [T, G]] };
    });
    const n = circ ? 3 : 2;
    const assumptions = [
      ...(circ ? ['The three ports are assumed alike (circulation 1 → 2 → 3 → 1): S21 = S32 = S13, S12 = S23 = S31, S11 = S22 = S33.'] : ['Both ports are assumed alike: S22 = S11.']),
      ...(!circ && reciprocal && !rv ? ['Reciprocal element: S12 = S21.'] : []),
      ...(missing.length ? [`Not in the source, written as 0: ${missing.join(', ')}.`] : []),
      'Phases are not in the source and are written as 0.',
      ...(rv || rf ? ['Curves on other frequency points are interpolated linearly onto those of the transmission curve.'] : []),
    ];
    out.push({
      field: 'touchstone', label: n === 3 ? 'S-parameters (3-port, from the curves)' : 'S-parameters (from the curves)', ...filePart(`${base}${tag}_sparams.s${n}p`), points: fwdDb,
      note: `${rangeOf(fwdDb)}; S21 ${yRange(fwdDb, 'dB')}${revDb ? `, isolation ${yRange(revDb.map(([x, y]) => [x, -y]), 'dB')}` : ''}${reflDb ? `, port match ${yRange(reflDb.map(([x, y]) => [x, -y]), 'dB')}` : ''}${temp ? ` at ${temp}` : ''}. ${assumptions.join(' ')}${extra(used)}${approx}`,
      data: touchstoneText(n, rows, [...meta(used), ...assumptions]),
    });
    medianHit('insertionLossDb', 'transmission', fwdDb, (v) => -v, 'dB');
    medianHit('attenuationDb', 'transmission', fwdDb, (v) => -v, 'dB');
    if (revDb) medianHit('isolationDb', 'isolation', revDb, (v) => -v, 'dB');
    if (reflDb) medianHit('returnLossDb', 'port match', reflDb, (v) => -v, 'dB');
  }
  return out;
}

// ───────────────────────── numeric parameters ─────────────────────────

/** Accepted unit spellings per parameter unit, with the factor to the parameter's unit. Case-sensitive (mK ≠ MK). */
const UNIT_FAMILIES: Record<string, [string, number][]> = {
  dB: [['dB', 1]],
  K: [['mK', 1e-3], ['K', 1]],
  GHz: [['GHz', 1], ['MHz', 1e-3], ['kHz', 1e-6], ['Hz', 1e-9]],
  MHz: [['GHz', 1e3], ['MHz', 1], ['kHz', 1e-3], ['Hz', 1e-6]],
  kHz: [['GHz', 1e6], ['MHz', 1e3], ['kHz', 1], ['Hz', 1e-3]],
  'Ω': [['MΩ', 1e6], ['kΩ', 1e3], ['mΩ', 1e-3], ['Ω', 1], ['kOhms', 1e3], ['kOhm', 1e3], ['kohms', 1e3], ['kohm', 1e3], ['Ohms', 1], ['Ohm', 1], ['ohms', 1], ['ohm', 1]],
  mH: [['mH', 1], ['µH', 1e-3], ['μH', 1e-3], ['uH', 1e-3], ['H', 1e3]],
  V: [['mV', 1e-3], ['V', 1]],
  mA: [['µA', 1e-3], ['μA', 1e-3], ['uA', 1e-3], ['mA', 1], ['A', 1e3]],
  photons: [['photons', 1], ['photon', 1], ['quanta', 1]],
};
function unitsFor(unit: string): [string, number][] {
  return UNIT_FAMILIES[unit] ?? [[unit, 1]];
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Label synonyms per built-in parameter key (regex source, case-insensitive). Short symbols (Tn, NF, fc) need ":" or
 * "=" after them. Parameters not listed use their label (without the parenthesised part).
 */
const SYNONYMS: Record<string, { words: string[]; symbols?: string[] }> = {
  gainDb: { words: ['small[- ]signal gain', 'gain'] },
  noiseK: { words: ['noise temperature', 'noise temp\\.?', 'equivalent noise temperature'], symbols: ['T_?n', 'T_?noise', 'T_?e'] },
  noiseFigureDb: { words: ['noise figure'], symbols: ['NF'] },
  attenuationDb: { words: ['attenuation'] },
  couplingDb: { words: ['coupling factor', 'coupling'] },
  cutoffGHz: { words: ['cut-?off frequency', 'cut-?off', 'corner frequency', '-3 ?dB frequency'], symbols: ['f_?c'] },
  cutoffKHz: { words: ['cut-?off frequency', 'cut-?off', 'corner frequency', '-3 ?dB frequency'], symbols: ['f_?c'] },
  resistanceOhm: { words: ['resistance'] },
  inductanceMH: { words: ['inductance'] },
  addedNoiseQuanta: { words: ['added noise'] },
  insertionLossDb: { words: ['insertion loss'], symbols: ['IL'] },
  isolationDb: { words: ['isolation'] },
  returnLossDb: { words: ['return loss', 'port match', 'input match'], symbols: ['RL'] },
  // Bias of an amplifier (HEMT): drain(-source) voltage, drain current, gate(-source) voltage.
  drainVoltageV: { words: ['drain(?:[- ]source)? (?:bias )?voltage', 'drain bias'], symbols: ['V_?[dD](?:[sSdD])?'] },
  drainCurrentMA: { words: ['drain(?:[- ]source)? (?:bias )?current'], symbols: ['I_?[dD](?:[sSdD])?'] },
  gateVoltageV: { words: ['gate(?:[- ]source)? (?:bias )?voltage', 'gate bias'], symbols: ['V_?[gG](?:[sS])?'] },
};
/** Operating-bias parameters: a minimum or maximum (a rating) is not an operating point and is not proposed. */
const BIAS_KEYS = new Set(['drainVoltageV', 'drainCurrentMA', 'gateVoltageV']);
const BAND_KEYS = ['fMinGHz', 'fMaxGHz'] as const;
const BAND_LABELS = ['frequency range', 'freq\\.? range', 'operating frequency range', 'operating frequency', 'operating band', 'frequency band', 'bandwidth', 'frequency', 'band'];

/** Words between a label and its value that make the number something else ("Gain flatness ±1 dB"). */
const STOP_BETWEEN = /flatness|ripple|compression|variation|stability|slope|return|isolation|reverse|vswr|tolerance|accuracy|uncertainty|error|drift|power|p1db|ip3|step|resolution/i;
/** Words right before a label that change its meaning ("Reverse gain"). */
const STOP_BEFORE = /(?:reverse|return|isolation|max(?:imum)?\s+input)\s*$/i;

/** Qualifier words and signs allowed between a label and its number. */
const GAP = /^(?:[\s:=≈~<>≤≥()[\],]|typ(?:ical|\.)?|min(?:imum|\.)?|max(?:imum|\.)?|nom(?:inal|\.)?|approx(?:imately|\.)?|better than|less than|greater than|more than|up to|at least|is|of)*/i;

function qualifierNote(q: string): string | undefined {
  const notes: string[] = [];
  if (/[>≥]|min|greater|more than|better than|at least/i.test(q)) notes.push('lower bound (min / >)');
  if (/[<≤]|max|less than|up to/i.test(q)) notes.push('upper bound (max / <)');
  if (/typ/i.test(q)) notes.push('typical');
  if (/nom/i.test(q)) notes.push('nominal');
  if (/[≈~]|approx/i.test(q)) notes.push('approximate');
  return notes.length ? notes.join(', ') : undefined;
}

const NUM = '[-+−]?\\d+(?:\\.\\d+)?';

/** A value read after a label; `at` / `end`: where the number (with its unit) starts and ends in the text after the label. */
interface Parsed { values: number[]; unit: string; factor: number; qualifier: string; condition?: string; at: number; end: number }

/** Parameters stored as positive dB (a value read as "−20 dB" is a loss of 20 dB). */
const POSITIVE_DB = new Set(['attenuationDb', 'couplingDb', 'insertionLossDb', 'isolationDb', 'returnLossDb']);

/** A frequency condition between a label and its value in a table: "Insertion loss   4-8 GHz   0.17   dB". */
const CONDITION = /^(?:@\s*|at\s+)?(\d+(?:\.\d+)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*(?:GHz|MHz)|\d+(?:\.\d+)?\s*(?:GHz|MHz))(?![A-Za-z])/i;

/**
 * The value after a label: optional unit in brackets, qualifier words, then a number (or `range` = two numbers
 * "a–b", "a to b", "DC–b") with a unit of the family (or the bracketed unit). Tolerances (± x) are skipped.
 */
function valueAfter(rest: string, units: [string, number][], range: boolean): Parsed | undefined {
  const unitAlt = units.map(([u]) => escapeRe(u)).join('|');
  let s = rest;
  let bracket: [string, number] | undefined;
  const b = new RegExp(`^\\s*[([]\\s*(${unitAlt})\\s*[)\\]]`).exec(s);
  if (b) { bracket = units.find(([u]) => u === b[1]); s = s.slice(b[0].length); }
  const tryAt = (t: string): Parsed | undefined => {
    let g = GAP.exec(t)![0];
    let u = t.slice(g.length);
    // Skip a frequency condition before a single value (not for ranges: that would be the value itself).
    let condition: string | undefined;
    const cm = range ? null : CONDITION.exec(u);
    if (cm && !units.some(([x]) => /Hz$/.test(x))) {
      condition = cm[1].replace(/\s+/g, ' ');
      const g2 = GAP.exec(u.slice(cm[0].length))![0];
      g += g2;
      u = u.slice(cm[0].length + g2.length);
    }
    const unitRe = `\\s*(${unitAlt})(?![A-Za-z])`;
    const m = range
      ? new RegExp(`^(DC|${NUM})(?:\\s*(?:${unitAlt}))?\\s*(?:-|–|—|to|\\.\\.\\.?|…)\\s*(${NUM})(?:${unitRe})?`, 'i').exec(u)
      : new RegExp(`^(${NUM})(?:\\s*(?:±|\\+/-|\\+/−)\\s*\\d+(?:\\.\\d+)?)?(?:${unitRe})?`).exec(u);
    if (!m) return undefined;
    const unitTok = range ? m[3] : m[2];
    const unit = unitTok ? units.find(([x]) => x === unitTok) : bracket;
    if (!unit) return undefined;
    // A single value must not be the start of a range ("Gain (dB): 38–42" is not one gain value).
    if (!range && !unitTok && /^\s*(?:-|–|—|to)\s*\d/.test(u.slice(m[0].length))) return undefined;
    const values = range ? [m[1].toUpperCase() === 'DC' ? 0 : num(m[1]), num(m[2])] : [num(m[1])];
    const at = rest.length - u.length;
    return { values, unit: unit[0], factor: unit[1], qualifier: g, ...(condition ? { condition } : {}), at, end: at + m[0].length };
  };
  const direct = tryAt(s);
  if (direct) return direct;
  // "Gain at 6 GHz: 40 dB": the value after the first ":" / "=" within 30 characters, unless the words in between
  // make it another quantity.
  const c = /[:=]/.exec(s.slice(0, 30));
  if (!c || STOP_BETWEEN.test(s.slice(0, c.index))) return undefined;
  return tryAt(s.slice(c.index + 1));
}

/**
 * Label regexes of a parameter: synonyms or its own label. Symbols need ":" or "=" after them, or must be the whole
 * first cell of a table row ("Vds   0.7 V", "Vd [V]   0.7").
 */
function labelRes(pd: ParamDef): RegExp[] {
  const syn = SYNONYMS[pd.key];
  const own = pd.label.replace(/\(.*?\)/g, '').trim().toLowerCase();
  const words = syn?.words ?? (own ? [escapeRe(own).replace(/\s+/g, '\\s+')] : []);
  const out = words.map((w) => new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`, 'gi'));
  for (const sym of syn?.symbols ?? []) {
    out.push(new RegExp(`(?<![A-Za-z])${sym}(?=\\s*[:=])`, 'g'));
    out.push(new RegExp(`(?<=^\\s*)${sym}(?=\\s*[([][^)\\]]{1,10}[)\\]]\\s{3,}|\\s{3,}|\\t)`, 'g'));
  }
  return out;
}

/** All label matches on a line, earliest first, longest first, without overlaps. */
function labelMatches(line: string, res: RegExp[]): { index: number; end: number }[] {
  const all = res.flatMap((re) => [...line.matchAll(re)].map((m) => ({ index: m.index!, end: m.index! + m[0].length })));
  all.sort((a, b) => a.index - b.index || b.end - a.end);
  const out: { index: number; end: number }[] = [];
  for (const m of all) if (!out.length || m.index >= out[out.length - 1].end) out.push(m);
  return out;
}

const round = (v: number) => Number(v.toPrecision(6));

// ───────────────────────── table and heading context of text values ─────────────────────────

/** A cell of a line (text between column gaps) and where it starts and ends on the line. */
interface Cell { s: string; at: number; end: number }
function cellsOf(line: string): Cell[] {
  const out: Cell[] = [];
  let pos = 0;
  for (const part of line.split(/(\s{3,}|\t)/)) {
    const s = part.trim();
    if (s) { const at = pos + part.length - part.trimStart().length; out.push({ s, at, end: at + s.length }); }
    pos += part.length;
  }
  return out;
}
/** Index of the cell that holds position x of the line (-1: before the first cell). */
const cellIndex = (cells: Cell[], x: number) => cells.reduce((k, c, i) => (c.at <= x ? i : k), -1);

/** A number of kelvin or millikelvin ("4 K", "20 mK", "296K"). */
const K_NUM = /(?<![\w.])(\d+(?:\.\d+)?)\s*(mK|K)(?![A-Za-z])/g;
const kOf = (v: string, u: string) => (u === 'mK' ? Number(v) / 1000 : Number(v));

/** A stated temperature: "T = 4 K", "Tamb=5 K", "@ 4 K", "at 4 K" (model/pdfCharts.ts temperatureOf) or "(4 K)", in K. */
function statedTemp(text: string): number | undefined {
  const t = temperatureOf(text);
  if (t !== undefined) return t;
  const m = /\(\s*(\d+(?:\.\d+)?)\s*(mK|K)\s*\)/.exec(text);
  return m ? kOf(m[1], m[2]) : undefined;
}

/** Temperature of a column-header cell: "300 K", "T = 4 K", "@ 4 K", "Value at 4 K", "RT", "Room temp.". */
function cellTemp(c: string): string | undefined {
  const m = /^(?:T\s*[_ ]?\s*(?:amb|a|phys|base|op)?\s*[=:]\s*|@\s*|[Aa]t\s+)?(\d+(?:\.\d+)?)\s*(mK|K)$/.exec(c);
  if (m) return fmtK(kOf(m[1], m[2]));
  const t = c.length <= 24 ? statedTemp(c) : undefined;
  if (t !== undefined) return fmtK(t);
  return /^RT$/.test(c) || /^room\s+temp(?:\.|erature)?$/i.test(c) ? 'room temperature' : undefined;
}

/** A line that looks like a heading: no column gaps, short, has words. */
const headingLike = (t: string) => t.length >= 3 && t.length <= 80 && !/\s{3,}|\t/.test(t) && /[A-Za-z]{3}/.test(t);
const RATINGS = /absolute\s+max|maximum\s+ratings?|\bratings\b/i;

/**
 * A heading that sets the temperature of the values below it ("Nominal bias @ 5 K", "Cryogenic performance (4 K)",
 * "Room temperature data") or ends it ("77 K vs 3 K": two temperatures), or a maximum-ratings heading. Other
 * numbers make it a value line, not a heading.
 */
interface Heading { text: string; temp?: string; ratings: boolean }
function headingOf(line: string): Heading | undefined {
  const t = line.trim();
  if (!headingLike(t)) return undefined;
  const ratings = RATINGS.test(t);
  if (/\d/.test(t.replace(K_NUM, ' '))) return ratings ? { text: t, ratings } : undefined;
  const ks = new Set([...t.matchAll(K_NUM)].map((m) => kOf(m[1], m[2])));
  const st = statedTemp(t);
  if (st !== undefined && ks.size <= 1) return { text: t, temp: fmtK(st), ratings };
  if (ks.size >= 2) return { text: t, ratings };
  if (!ks.size && /\broom[- ]temperature\b/i.test(t)) return { text: t, temp: 'room temperature', ratings };
  return ratings ? { text: t, ratings } : undefined;
}

/** A table header line: two or more cells, none with a number other than a temperature. */
function headerCells(line: string): Cell[] | undefined {
  const cells = cellsOf(line);
  return cells.length >= 2 && cells.every((c) => cellTemp(c.s) !== undefined || !/\d/.test(c.s)) ? cells : undefined;
}

/** The header cell above cell k of a row: same index when both have as many cells, else aligned on the right. */
function headerCell(header: Cell[], row: Cell[], k: number): string | undefined {
  if (k < 0) return undefined;
  if (header.length === row.length) return header[k].s;
  const j = header.length - (row.length - k);
  return j >= 0 && j < header.length ? header[j].s : undefined;
}

/**
 * A sentence, not a heading: ends with a full stop (or ! ?) after a few words ("Stresses beyond those listed below may
 * cause permanent damage to the device."). Short abbreviations such as "Room temp." stay headings.
 */
const proseLike = (t: string) => /[.!?]$/.test(t) && t.split(/\s+/).length >= 4;

/**
 * Context of each line of a page: the temperature heading above it, maximum ratings, the table header above it, and
 * whether the line is itself a header of temperature columns (`tempHeader`: it names columns, it holds no values).
 */
interface LineCtx { heading?: Heading; ratings: boolean; header?: Cell[]; headerLine?: string; tempHeader: boolean }
function pageContext(lines: string[]): LineCtx[] {
  const heads = lines.map(headingOf);
  let temp: Heading | undefined, ratings = false;
  return lines.map((line, i) => {
    const h = heads[i];
    // A temperature heading holds until the next one (two-column layouts interleave other headings); a ratings
    // heading until the next heading of any kind. A sentence under the ratings heading (the usual "stresses beyond
    // these may damage the device") is not a heading and keeps the ratings.
    if (h && (h.temp !== undefined || !h.ratings)) temp = h;
    if (h) ratings = h.ratings;
    else if (ratings && headingLike(line.trim()) && !/\d/.test(line) && !proseLike(line.trim())) ratings = false;
    let header: Cell[] | undefined, headerLine: string | undefined;
    for (let j = i - 1; j >= Math.max(0, i - 8); j--) {
      if (heads[j] || (headingLike(lines[j].trim()) && !/\d/.test(lines[j]))) break;
      header = headerCells(lines[j]);
      if (header) { headerLine = lines[j]; break; }
    }
    // Two or more temperature cells and no other numbers ("Noise temperature   300 K   4 K") make a header of
    // temperature columns. The same cells are values (a noise temperature in K) only under a header above with as many
    // cells and a temperature over each of them ("Parameter   300 K   4 K" over "Noise temperature   50 K   4 K"). One
    // temperature cell ("Noise temperature   4 K") stays a value.
    const own = headerCells(line);
    const temps = own?.map((c) => cellTemp(c.s) !== undefined);
    const tempHeader = !!temps && temps.filter(Boolean).length >= 2
      && !(header && header.length === own!.length && temps.every((t, k) => !t || cellTemp(header![k].s) !== undefined));
    return { ...(temp?.temp !== undefined ? { heading: temp } : {}), ratings, ...(header ? { header, headerLine } : {}), tempHeader };
  });
}

/** Qualifier of a column header ("Min", "Typ.", "Max", "Nom."). */
function columnQualifier(h: string | undefined): { note: string; bound: boolean } | undefined {
  if (!h) return undefined;
  if (/^min(?:imum|\.)?$/i.test(h)) return { note: `lower bound (column "${h}")`, bound: true };
  if (/^max(?:imum|\.)?$/i.test(h)) return { note: `upper bound (column "${h}")`, bound: true };
  if (/^typ(?:ical|\.)?$/i.test(h)) return { note: `typical (column "${h}")`, bound: false };
  if (/^nom(?:inal|\.)?$/i.test(h)) return { note: `nominal (column "${h}")`, bound: false };
  return undefined;
}

/**
 * Values of a table row under temperature columns ("Parameter   300 K   4 K" over "Gain (dB)   35   40"): each value cell
 * whose header is a temperature, with the unit in the cell, in brackets in the label cell or in a unit cell.
 */
function columnValues(cells: Cell[], labelCell: number, header: Cell[], units: [string, number][]): { raw: number; unit: [string, number]; qualifier: string; temp: string; head: string }[] {
  if (labelCell < 0 || !header.some((c) => cellTemp(c.s))) return [];
  const unitAlt = units.map(([u]) => escapeRe(u)).join('|');
  const unitCell = new RegExp(`^(${unitAlt})$`);
  const hint = new RegExp(`[([]\\s*(${unitAlt})\\s*[)\\]]`).exec(cells[labelCell].s)?.[1]
    ?? cells.slice(labelCell + 1).find((c) => unitCell.test(c.s))?.s;
  const valRe = new RegExp(`^(${NUM})(?:\\s*(?:±|\\+/-|\\+/−)\\s*\\d+(?:\\.\\d+)?)?(?:\\s*(${unitAlt}))?\\s*$`);
  const out: ReturnType<typeof columnValues> = [];
  for (let k = labelCell + 1; k < cells.length; k++) {
    const head = headerCell(header, cells, k);
    const temp = head !== undefined ? cellTemp(head) : undefined;
    if (!temp) continue;
    const g = GAP.exec(cells[k].s)![0];
    const vm = valRe.exec(cells[k].s.slice(g.length));
    const unit = vm ? units.find(([u]) => u === (vm[2] ?? hint)) : undefined;
    if (!vm || !unit) continue;
    out.push({ raw: num(vm[1]), unit, qualifier: g, temp, head: head! });
  }
  return out;
}

function paramHits(p: PdfPage, params: ParamDef[]): Hit[] {
  const out: Hit[] = [];
  const numeric = params.filter((pd) => pd.kind === 'number' && pd.unit);
  const band = BAND_KEYS.every((k) => numeric.some((pd) => pd.key === k));
  const ctx = pageContext(p.lines);
  p.lines.forEach((line, i) => {
    const cx = ctx[i];
    if (cx.ratings) return; // maximum ratings are limits, not values of the element
    if (cx.tempHeader) return; // column temperatures, not values (the rows below read them via columnValues)
    const cells = cellsOf(line);
    const hit = (pd: ParamDef, raw: number, unit: [string, number], notes: (string | undefined)[], snippet: string, temp?: { t: string; from: string }) => {
      let value = round(raw * unit[1]);
      if (unit[0] !== pd.unit) notes.push(`converted from ${raw} ${unit[0]}`);
      if (POSITIVE_DB.has(pd.key) && value < 0) { value = -value; notes.push('sign dropped (stored as a positive number)'); }
      out.push({
        field: `param:${pd.key}`, label: pd.label, value, unit: pd.unit, note: notes.filter(Boolean).join('; ') || undefined, page: p.page, snippet,
        ...(temp ? { temperature: temp.t, temperatureFrom: temp.from } : {}),
      });
    };
    const headingTemp = cx.heading ? { t: cx.heading.temp!, from: `heading "${cx.heading.text}"` } : undefined;
    for (const pd of numeric) {
      if (band && (BAND_KEYS as readonly string[]).includes(pd.key)) continue;
      const units = unitsFor(pd.unit!);
      const bias = BIAS_KEYS.has(pd.key);
      for (const m of labelMatches(line, labelRes(pd))) {
        if (STOP_BEFORE.test(line.slice(0, m.index))) continue;
        const labelCell = cellIndex(cells, m.index);
        // One value per temperature column of a table.
        const cols = cx.header ? columnValues(cells, labelCell, cx.header, units) : [];
        if (cols.length) {
          const snippet = `${snippetOf(cx.headerLine!, 0)} ⏎ ${snippetOf(line, m.index)}`;
          for (const c of cols) {
            const q = qualifierNote(c.qualifier);
            if (bias && q && /bound/.test(q)) continue;
            hit(pd, c.raw, c.unit, [q], snippet, { t: c.temp, from: `column "${c.head}"` });
          }
          continue;
        }
        const v = valueAfter(line.slice(m.end), units, false);
        if (!v) continue;
        const vAt = m.end + v.at, vEnd = m.end + v.end;
        const valueCell = cellIndex(cells, vAt);
        const head = cx.header ? headerCell(cx.header, cells, valueCell) : undefined;
        const colQ = columnQualifier(head);
        const q = qualifierNote(v.qualifier);
        // A bias value given as a minimum or maximum is a limit (rating), not the operating point.
        if (bias && ((q && /bound/.test(q)) || colQ?.bound)) continue;
        // Temperature: on the same line (from the label's cell to the value's and the condition cells after it, label
        // and value left out), else in the column header, else in the heading above. Condition cells: no number but a
        // temperature ("Gain   40 dB   at 4 K"); a cell with another number belongs to another column and ends them.
        let last = valueCell;
        while (last >= 0 && last + 1 < cells.length && !/\d/.test(cells[last + 1].s.replace(K_NUM, ' '))) last++;
        const from = cells[Math.max(0, labelCell)]?.at ?? 0, to = cells[last]?.end ?? line.length;
        const own = `${line.slice(from, m.index)} ${line.slice(m.end, vAt)} ${line.slice(vEnd, Math.max(to, vEnd))}`;
        const st = statedTemp(own);
        const colT = head !== undefined ? cellTemp(head) : undefined;
        const temp = st !== undefined ? { t: fmtK(st), from: 'same line' } : colT ? { t: colT, from: `column "${head}"` } : headingTemp;
        hit(pd, v.values[0], [v.unit, v.factor], [q, colQ?.note, v.condition ? `condition: ${v.condition}` : undefined], snippetOf(line, m.index), temp);
      }
    }
    if (band) {
      const res = BAND_LABELS.map((w) => new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`, 'gi'));
      const units = unitsFor('GHz');
      for (const m of labelMatches(line, res)) {
        const v = valueAfter(line.slice(m.end), units, true);
        if (!v || !(v.values[1] > v.values[0])) continue;
        const conv = v.unit !== 'GHz' ? `converted from ${v.values[0]}–${v.values[1]} ${v.unit}` : undefined;
        const note = [qualifierNote(v.qualifier), conv].filter(Boolean).join('; ') || undefined;
        const snippet = snippetOf(line, m.index);
        const pdOf = (k: string) => params.find((x) => x.key === k)!;
        out.push({ field: 'param:fMinGHz', label: pdOf('fMinGHz').label, value: round(v.values[0] * v.factor), unit: 'GHz', note, page: p.page, snippet });
        out.push({ field: 'param:fMaxGHz', label: pdOf('fMaxGHz').label, value: round(v.values[1] * v.factor), unit: 'GHz', note, page: p.page, snippet });
      }
    }
  });
  return out;
}

/** At most this many different values per field (the first ones in the document). */
export const MAX_PER_FIELD = 6;

/**
 * Proposals from the text of a PDF for an element whose type has `params`. Same field and value found in several
 * places: one proposal (the first), with `alsoAt`; a value found at different temperatures gives one proposal per
 * temperature, and places without a temperature join the proposal of the only temperature found (if there is one).
 * Order: serial, model, manufacturer, then parameters in the type's order; within a field, document order.
 */
export function findProposals(pages: PdfPage[], params: ParamDef[], file?: string, opts: ChartOptions = {}): Proposal[] {
  const hits: Hit[] = [];
  for (const p of pages) {
    hits.push(
      ...serialHits(p), ...labelledHits(p, 'model', MODEL_RE, 4, 40), ...titleModelHits(p), ...tableModelHits(p, opts.typeName),
      ...labelledHits(p, 'manufacturer', MFR_RE, 6, 60), ...webNameHits(p), ...paramHits(p, params), ...titleBandHits(p, params),
    );
  }
  // Medians of curves over the element's band, else the first band read from the text, else the whole curve.
  const first = (k: string) => hits.find((h) => h.field === `param:${k}`)?.value as number | undefined;
  const textBand = first('fMinGHz') !== undefined && first('fMaxGHz') !== undefined ? [first('fMinGHz')!, first('fMaxGHz')!] as [number, number] : undefined;
  hits.push(...chartHits(pages.flatMap((p) => p.charts ?? []), params, opts.band ?? textBand, file, opts, hits.some((h) => h.field === 'serial')));
  const order: FillField[] = ['serial', 'model', 'manufacturer', 'touchstone', 'noiseData', ...params.map((pd) => `param:${pd.key}` as const)];
  const out: Proposal[] = [];
  for (const field of order) {
    const byValue = new Map<string, Hit[]>();
    for (const h of hits.filter((x) => x.field === field)) {
      const k = String(h.value).toLowerCase();
      byValue.set(k, [...(byValue.get(k) ?? []), h]);
    }
    // Representatives (a hit) with the number of other places, in document order of their first place.
    const reps: { h: Hit; first: number; n: number }[] = [];
    for (const list of byValue.values()) {
      const temps = [...new Set(list.map((h) => h.temperature).filter((t): t is string => !!t))];
      const groups = temps.length <= 1 ? [list] : [...temps.map((t) => list.filter((h) => h.temperature === t)), list.filter((h) => !h.temperature)];
      for (const g of groups) {
        if (!g.length) continue;
        reps.push({ h: g.find((h) => h.temperature) ?? g[0], first: hits.indexOf(g[0]), n: g.length - 1 });
      }
    }
    reps.sort((a, b) => a.first - b.first);
    for (const { h, n } of reps.slice(0, MAX_PER_FIELD)) {
      const pr: Proposal = { ...h, ...(file ? { file } : {}), ...(n ? { alsoAt: n } : {}) };
      if (!pr.note) delete pr.note;
      if (!pr.unit) delete pr.unit;
      if (!pr.temperature) { delete pr.temperature; delete pr.temperatureFrom; }
      out.push(pr);
    }
  }
  return out;
}

/** Characters of text on the pages (whitespace excluded): near 0 for a scanned PDF without a text layer. */
export const textAmount = (pages: PdfPage[]) => pages.reduce((n, p) => n + p.lines.join('').replace(/\s+/g, '').length, 0);

// ───────────────────────── applying ─────────────────────────

/** Number of ports of Touchstone text, from its first data line (1 + 2N² numbers). */
function touchstonePorts(text: string): number | undefined {
  const line = text.split(/\r?\n/).map((l) => l.replace(/!.*$/, '').trim()).find((l) => l && !l.startsWith('#'));
  const k = line ? line.split(/\s+/).length : 0;
  const n = Math.round(Math.sqrt((k - 1) / 2));
  return n >= 1 && 1 + 2 * n * n === k ? n : undefined;
}

/**
 * A ticked proposal, possibly edited by the user. For parameters, `label`, `unit`, `file` and `page` (from the proposal)
 * name the value in the line written to the notes when it has a `temperature` (see applyChoices).
 */
export interface Choice { field: FillField; value: string | number; data?: string; temperature?: string; target?: 'unit' | 'part'; label?: string; unit?: string; file?: string; page?: number }

/** Marker of the note lines written by applyChoices (one per parameter; replaced when the parameter is filled again). */
const NOTE_MARK = '(Fill from PDF:';

/**
 * Notes with one line per filled parameter that has a temperature: "Gain 40 dB at 4 K (Fill from PDF: report.pdf, p. 2)".
 * A line written earlier for the same parameter is removed (also when the new value has no temperature).
 */
export function notesWithTemperatures(notes: string | undefined, choices: Choice[]): string | undefined {
  const params = choices.filter((c) => c.field.startsWith('param:') && c.label);
  if (!params.length) return notes;
  const mine = (line: string, label: string) => line.startsWith(`${label} `) && line.includes(NOTE_MARK) && /^[-+−]?\d/.test(line.slice(label.length + 1));
  const before = notes ? notes.split('\n') : [];
  const lines = before.filter((l) => !params.some((c) => mine(l, c.label!)));
  for (const c of params) {
    if (!c.temperature) continue;
    lines.push(`${c.label} ${Number(c.value)}${c.unit ? ` ${c.unit}` : ''} at ${c.temperature} ${NOTE_MARK} ${c.file ?? 'PDF'}${c.page ? `, p. ${c.page}` : ''})`);
  }
  if (lines.length === before.length && lines.every((l, i) => l === before[i])) return notes;
  return lines.join('\n') || undefined;
}

/**
 * Check choices before applying: numbers must be finite, text non-empty; one value per field; manufacturer without
 * a part needs a model (a new part is created from the model). Returns problems (empty = fine).
 */
export function checkChoices(setup: Setup, instId: string, choices: Choice[]): string[] {
  const inst = setup.components.find((c) => c.id === instId);
  if (!inst) return ['The element no longer exists.'];
  const errs: string[] = [];
  const fields = new Set<string>();
  for (const c of choices) {
    if (fields.has(c.field)) errs.push(`Choose one value for ${c.field.replace(/^param:/, '')}.`);
    fields.add(c.field);
    if (c.field.startsWith('param:') ? !Number.isFinite(Number(c.value)) || String(c.value).trim() === '' : !String(c.value).trim()) {
      errs.push(`Not a valid value for ${c.field.replace(/^param:/, '')}: "${c.value}".`);
    }
    if (c.field === 'touchstone' || c.field === 'noiseData') {
      const name = String(c.value).trim();
      if (!c.data) errs.push(`No data for ${name}.`);
      if (/[\\/]/.test(name)) errs.push(`A file name cannot contain / or \\: "${name}".`);
      const n = c.field === 'touchstone' && c.data ? touchstonePorts(c.data) : undefined;
      if (n !== undefined && !name.toLowerCase().endsWith(`.s${n}p`)) errs.push(`The S-parameter file name must end in .s${n}p: "${name}".`);
    }
  }
  const hasPart = !!inst.part && setup.parts.some((p) => p.id === inst.part);
  if (!hasPart && choices.some((c) => c.field === 'touchstone' && c.target === 'part') && !fields.has('model')) {
    errs.push('Datasheet S-parameters go to the catalogue part, and this element has none: tick a model too (it creates the part).');
  }
  if (!hasPart && fields.has('manufacturer') && !fields.has('model')) errs.push('This element has no catalogue part: tick a model too (it creates the part) or untick the manufacturer.');
  return errs;
}

/**
 * Apply checked choices to the element `instId`: serial → the unit; model / manufacturer → its part (a new part with
 * id `newPartId` is created from the model when the element has none); parameters → the part's nominal values
 * (`paramsTo` 'part', when there is a part) or the unit's own values; a parameter read at a stated temperature also gets
 * a line in the same object's notes (notesWithTemperatures). Returns the same setup when nothing applies.
 * Call checkChoices first; invalid choices are skipped here.
 */
export function applyChoices(setup: Setup, instId: string, choices: Choice[], paramsTo: 'part' | 'unit', newPartId: string): Setup {
  const inst = setup.components.find((c) => c.id === instId);
  if (!inst || !choices.length) return setup;
  const get = (f: FillField) => choices.find((c) => c.field === f);
  let parts = setup.parts;
  let partId = inst.part && parts.some((p) => p.id === inst.part) ? inst.part : undefined;
  const model = get('model'), mfr = get('manufacturer');
  if (!partId && model && String(model.value).trim() && !parts.some((p) => p.id === newPartId)) {
    const np: Part = { id: newPartId, type: inst.type, model: String(model.value).trim() };
    if (mfr && String(mfr.value).trim()) np.manufacturer = String(mfr.value).trim();
    parts = [...parts, np];
    partId = newPartId;
  } else if (partId && (model || mfr)) {
    parts = parts.map((p) => p.id !== partId ? p : {
      ...p,
      ...(model && String(model.value).trim() ? { model: String(model.value).trim() } : {}),
      ...(mfr && String(mfr.value).trim() ? { manufacturer: String(mfr.value).trim() } : {}),
    });
  }
  const paramChoices = choices.filter((c) => c.field.startsWith('param:') && Number.isFinite(Number(c.value)) && String(c.value).trim() !== '');
  // Parameters, and a line in the same object's notes for each one read at a stated temperature.
  const setParams = <O extends { params?: Record<string, ParamValue>; notes?: string }>(o: O): O => {
    if (!paramChoices.length) return o;
    const params = { ...(o.params ?? {}) };
    for (const c of paramChoices) params[c.field.slice('param:'.length)] = Number(c.value);
    const notes = notesWithTemperatures(o.notes, paramChoices);
    const n: O = { ...o, params, notes };
    if (notes === undefined) delete n.notes;
    return n;
  };
  const toPart = paramsTo === 'part' && !!partId;
  if (toPart) parts = parts.map((p) => (p.id === partId ? setParams(p) : p));
  const serial = get('serial');
  // Curves: a unit's measurement goes to the unit (measured.file / noiseFile), datasheet data to its part (touchstone).
  const files = { ...setup.files };
  const replaced: string[] = [];
  const fileChoice = (f: 'touchstone' | 'noiseData') => {
    const c = get(f);
    const name = c ? String(c.value).trim() : '';
    if (!c?.data || !name || /[\\/]/.test(name)) return undefined;
    if (f === 'touchstone' && c.target === 'part') return partId ? { key: `parts/${partId}/${name}`, c, toPart: true } : undefined;
    return { key: `measured/${instId}/${name}`, c, toPart: false };
  };
  const tsAny = fileChoice('touchstone'), nd = fileChoice('noiseData');
  const ts = tsAny && !tsAny.toPart ? tsAny : undefined;
  if (tsAny?.toPart) {
    files[tsAny.key] = tsAny.c.data!;
    parts = parts.map((p) => {
      if (p.id !== partId) return p;
      if (p.touchstone && p.touchstone !== tsAny.key) replaced.push(p.touchstone);
      return { ...p, touchstone: tsAny.key };
    });
  }
  if (ts) files[ts.key] = ts.c.data!;
  if (nd) files[nd.key] = nd.c.data!;
  const components = setup.components.map((c): Instance => {
    if (c.id !== instId) return c;
    let n: Instance = { ...c };
    if (serial && String(serial.value).trim()) n.serial = String(serial.value).trim();
    if (partId && !c.part) n.part = partId;
    if (!toPart) n = setParams(n);
    if (ts || nd) {
      const m = { ...(c.measured ?? {}) };
      if (ts) {
        if (m.file && m.file !== ts.key) replaced.push(m.file);
        m.file = ts.key;
        if (ts.c.temperature) m.temperature = ts.c.temperature;
      }
      if (nd) {
        if (m.noiseFile && m.noiseFile !== nd.key) replaced.push(m.noiseFile);
        m.noiseFile = nd.key;
        if (nd.c.temperature && !m.temperature) m.temperature = nd.c.temperature;
      }
      n.measured = m;
    }
    return n;
  });
  const out: Setup = { ...setup, parts, components, files };
  for (const k of replaced) if (!fileUsed(out, k)) delete files[k];
  return out;
}
