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
 * proposed. S-parameters are never read from a PDF (only from Touchstone files).
 */
import type { Instance, ParamDef, ParamValue, Part, Setup } from './types';

/** One line of text per entry, top to bottom; columns separated by three or more spaces (see itemsToLines). */
export interface PdfPage { page: number; lines: string[] }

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

export type FillField = 'serial' | 'model' | 'manufacturer' | `param:${string}`;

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
}

/** Plain fields first, then parameters in the type's order. */
export const FIELD_LABEL: Record<'serial' | 'model' | 'manufacturer', string> = { serial: 'Serial number', model: 'Model / part number', manufacturer: 'Manufacturer' };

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

interface Hit { field: FillField; label: string; value: string | number; unit?: string; note?: string; page: number; snippet: string }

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

interface Parsed { values: number[]; unit: string; factor: number; qualifier: string }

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
    const g = GAP.exec(t)![0];
    const u = t.slice(g.length);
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
    return { values, unit: unit[0], factor: unit[1], qualifier: g };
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
        if ((pd.key === 'attenuationDb' || pd.key === 'couplingDb') && value < 0) { value = -value; notes.push('sign dropped (stored as a positive number)'); }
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
export function findProposals(pages: PdfPage[], params: ParamDef[], file?: string): Proposal[] {
  const hits: Hit[] = [];
  for (const p of pages) {
    hits.push(...serialHits(p), ...labelledHits(p, 'model', MODEL_RE, 4, 40), ...labelledHits(p, 'manufacturer', MFR_RE, 6, 60), ...paramHits(p, params));
  }
  const order: FillField[] = ['serial', 'model', 'manufacturer', ...params.map((pd) => `param:${pd.key}` as const)];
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

/** A ticked proposal, possibly edited by the user. */
export interface Choice { field: FillField; value: string | number }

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
  }
  const hasPart = !!inst.part && setup.parts.some((p) => p.id === inst.part);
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
  const toPart = paramsTo === 'part' && !!partId && !!inst.part;
  if (toPart) parts = parts.map((p) => (p.id === partId ? setParams(p) : p));
  const serial = get('serial');
  const components = setup.components.map((c): Instance => {
    if (c.id !== instId) return c;
    let n: Instance = { ...c };
    if (serial && String(serial.value).trim()) n.serial = String(serial.value).trim();
    if (partId && !c.part) n.part = partId;
    if (!toPart) n = setParams(n);
    return n;
  });
  return { ...setup, parts, components };
}
