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
 *    The band (fMinGHz / fMaxGHz) comes from a labelled range, e.g. "Frequency range: 4–8 GHz".
 * Qualifiers (typ., min., >, ≈) are kept as a note; ranges for single values (e.g. "Gain 38–42 dB") are not
 * proposed.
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
 *    are assumed alike. What the curves do not give is written as 0 and stated in the file.
 * Curves are grouped by chart and temperature (from the legend, chart title or heading: "@3K", "Tamb=5 K"); a group
 * with two curves of one kind (e.g. ten units in one plot) gives nothing, except the curves labelled with this unit's
 * serial number, which are this unit's measurement. Otherwise a test report (serial number in the text, data not
 * called typical) is the unit's measurement, and datasheet curves are the part's. Coldest measurement first.
 */
import { formatNoiseData } from '../sim/noiseData';
import { fileUsed } from './attachments';
import type { Chart, ChartSeries } from './pdfCharts';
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
  /** touchstone / noiseData: measurement temperature, e.g. "5 K". */
  temperature?: string;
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

interface Hit { field: FillField; label: string; value: string | number; unit?: string; note?: string; page: number; snippet: string; data?: string; temperature?: string; points?: [number, number][]; target?: 'unit' | 'part' }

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
type CurveKind = 'gain' | 'noise' | 'fwd' | 'rev' | 'refl';
const CURVE_KINDS: [CurveKind, RegExp, string][] = [
  ['gain', /\bgain\b/i, 'dB'],
  ['noise', /\bnoise\b/i, 'K'],
  ['fwd', /\bS21\b|insertion loss|\btransmission\b/i, 'dB'],
  ['rev', /\bisolation\b|\bS12\b/i, 'dB'],
  ['refl', /\bS11\b|\bS22\b|port match|return loss|\bVSWR\b/i, 'dB'],
];
const kindOf = (s: ChartSeries): CurveKind | undefined => {
  const text = s.name ?? s.axis.title ?? '';
  const k = CURVE_KINDS.filter(([, re, unit]) => re.test(text) && s.axis.unit === unit && !/VSWR/i.test(text));
  return k.length === 1 ? k[0][0] : undefined;
};

/** Touchstone v1 text from S-matrices per frequency (GHz, magnitude/angle; angle 0 throughout). */
function touchstoneText(n: number, rows: { f: number; s: number[][] }[], comments: string[]): string {
  const mag = (v: number) => Number(v.toPrecision(6));
  return [
    ...comments.map((c) => `! ${c}`),
    '# GHz S MA R 50',
    ...rows.map(({ f, s }) => {
      // 2-port files list S11 S21 S12 S22; others row by row.
      const order = n === 2 ? [[0, 0], [1, 0], [0, 1], [1, 1]] : s.flatMap((r, i) => r.map((_, j) => [i, j]));
      return `${Number(f.toFixed(6))} ${order.map(([i, j]) => `${mag(s[i][j])} 0`).join(' ')}`;
    }),
  ].join('\n') + '\n';
}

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
  if (!amp && !passive2 && !circ) return [];
  const xf = (c: Chart) => (c.x.unit === 'GHz' ? 1 : c.x.unit === 'MHz' ? 1e-3 : undefined);
  const tempOf = (c: Chart, s: ChartSeries) => s.tempK ?? c.tempK;

  // Groups: per chart and temperature; and, when the unit's serial number labels curves, those curves across charts.
  const groups: CurveGroup[] = [];
  const add = (g: CurveGroup, c: Chart, s: ChartSeries) => {
    const k = kindOf(s);
    if (!k) return;
    if (!g.charts.includes(c)) g.charts.push(c);
    g.byKind.set(k, [...(g.byKind.get(k) ?? []), s]);
  };
  for (const c of charts) {
    if (xf(c) === undefined) continue;
    const temps = [...new Set(c.series.map((s) => tempOf(c, s)))];
    for (const t of temps) {
      const g: CurveGroup = { charts: [], tempK: t, byKind: new Map() };
      for (const s of c.series) if (tempOf(c, s) === t) add(g, c, s);
      if (g.byKind.size) groups.push(g);
    }
  }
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
    const f0 = xf(c0)!;
    const temp = g.tempK !== undefined ? fmtK(g.tempK) : undefined;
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
    const filePart = (name: string) => ({ temperature: temp, target, page: c0.page, snippet, value: name });

    // Medians over the band.
    const inBandOf = (p: [number, number][]) => {
      const lo = band?.[0] ?? p[0][0], hi = band?.[1] ?? p[p.length - 1][0];
      return { lo, hi, ys: p.filter(([x]) => x >= lo - 1e-9 && x <= hi + 1e-9).map((q) => q[1]) };
    };
    const medianHit = (key: string, what: string, p: [number, number][], tf: (v: number) => number, unit: string) => {
      if (!has(key)) return;
      const { lo, hi, ys } = inBandOf(p);
      if (!ys.length) return;
      const vs = ys.map(tf);
      const pd = params.find((x) => x.key === key)!;
      out.push({
        field: `param:${key}`, label: pd.label, value: round(Number(median(vs).toPrecision(4))), unit, page: c0.page, snippet,
        note: `median of the ${what} curve${g.serial ? ` of ${g.serial}` : ''}${temp ? ` at ${temp}` : ''} over ${round(lo)}–${round(hi)} GHz${band ? '' : ' (whole curve)'} (${round(Math.min(...vs))}–${round(Math.max(...vs))} ${unit})${typical ? '; typical data' : ''}${approx}`,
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

    // Passive non-reciprocal elements: transmission (S21 / insertion loss), isolation (S12), port match (S11).
    const fw = one('fwd');
    if (!fw) continue;
    const rv = one('rev'), rf = one('refl');
    const fp = pts(fw);
    // Signs: transmission in dB is ≤ 0 (a curve of positive "insertion loss" is negated); isolation and port match
    // are stored as S12, S11 ≤ 0 dB (positive "isolation" / "return loss" values are negated).
    const neg = (p: [number, number][]) => (median(p.map((q) => q[1])) > 0 ? p.map(([x, y]) => [x, -y] as [number, number]) : p);
    const fwdDb = neg(fp), revDb = rv ? neg(pts(rv)) : undefined, reflDb = rf ? neg(pts(rf)) : undefined;
    const used = [fw, rv, rf].filter((s): s is ChartSeries => !!s);
    const missing = [!rv && !reciprocal && 'isolation (S12)', !rf && 'port match (S11)'].filter(Boolean) as string[];
    const lin = (v: number) => 10 ** (v / 20);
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
};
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

interface Parsed { values: number[]; unit: string; factor: number; qualifier: string; condition?: string }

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
    return { values, unit: unit[0], factor: unit[1], qualifier: g, ...(condition ? { condition } : {}) };
  };
  const direct = tryAt(s);
  if (direct) return direct;
  // "Gain at 6 GHz: 40 dB": the value after the first ":" / "=" within 30 characters, unless the words in between
  // make it another quantity.
  const c = /[:=]/.exec(s.slice(0, 30));
  if (!c || STOP_BETWEEN.test(s.slice(0, c.index))) return undefined;
  return tryAt(s.slice(c.index + 1));
}

/** Label regexes of a parameter: synonyms or its own label; symbols need ":" or "=". */
function labelRes(pd: ParamDef): RegExp[] {
  const syn = SYNONYMS[pd.key];
  const own = pd.label.replace(/\(.*?\)/g, '').trim().toLowerCase();
  const words = syn?.words ?? (own ? [escapeRe(own).replace(/\s+/g, '\\s+')] : []);
  const out = words.map((w) => new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`, 'gi'));
  for (const sym of syn?.symbols ?? []) out.push(new RegExp(`(?<![A-Za-z])${sym}(?=\\s*[:=])`, 'g'));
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

function paramHits(p: PdfPage, params: ParamDef[]): Hit[] {
  const out: Hit[] = [];
  const numeric = params.filter((pd) => pd.kind === 'number' && pd.unit);
  const band = BAND_KEYS.every((k) => numeric.some((pd) => pd.key === k));
  for (const line of p.lines) {
    for (const pd of numeric) {
      if (band && (BAND_KEYS as readonly string[]).includes(pd.key)) continue;
      const units = unitsFor(pd.unit!);
      for (const m of labelMatches(line, labelRes(pd))) {
        if (STOP_BEFORE.test(line.slice(0, m.index))) continue;
        const v = valueAfter(line.slice(m.end), units, false);
        if (!v) continue;
        let value = round(v.values[0] * v.factor);
        const notes = [qualifierNote(v.qualifier)];
        if (v.unit !== pd.unit) notes.push(`converted from ${v.values[0]} ${v.unit}`);
        if (v.condition) notes.push(`condition: ${v.condition}`);
        if (POSITIVE_DB.has(pd.key) && value < 0) { value = -value; notes.push('sign dropped (stored as a positive number)'); }
        out.push({ field: `param:${pd.key}`, label: pd.label, value, unit: pd.unit, note: notes.filter(Boolean).join('; ') || undefined, page: p.page, snippet: snippetOf(line, m.index) });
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
  }
  return out;
}

/** At most this many different values per field (the first ones in the document). */
export const MAX_PER_FIELD = 6;

/**
 * Proposals from the text of a PDF for an element whose type has `params`. Same field and value found in several
 * places: one proposal (the first), with `alsoAt`. Order: serial, model, manufacturer, then parameters in the
 * type's order; within a field, document order.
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
    const seen = new Map<string, Proposal>();
    for (const h of hits.filter((x) => x.field === field)) {
      const k = String(h.value).toLowerCase();
      const prev = seen.get(k);
      if (prev) { prev.alsoAt = (prev.alsoAt ?? 0) + 1; continue; }
      if (seen.size >= MAX_PER_FIELD) continue;
      const pr: Proposal = { ...h, ...(file ? { file } : {}) };
      if (!pr.note) delete pr.note;
      if (!pr.unit) delete pr.unit;
      seen.set(k, pr);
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

/** A ticked proposal, possibly edited by the user. */
export interface Choice { field: FillField; value: string | number; data?: string; temperature?: string; target?: 'unit' | 'part' }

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
 * (`paramsTo` 'part', when there is a part) or the unit's own values. Returns the same setup when nothing applies.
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
  const setParams = <O extends { params?: Record<string, ParamValue> }>(o: O): O => {
    if (!paramChoices.length) return o;
    const params = { ...(o.params ?? {}) };
    for (const c of paramChoices) params[c.field.slice('param:'.length)] = Number(c.value);
    return { ...o, params };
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
