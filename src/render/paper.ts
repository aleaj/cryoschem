/**
 * Export presets: paper sizes, journal column widths, and every default line width / font size in one place.
 * Physical sizes are given at final printed size (pt, mm) and converted to canvas units with the export scale.
 */

/** 1 pt (PostScript point) in mm. */
export const PT_MM = 25.4 / 72;

export const FONT_FAMILY = "Helvetica, Arial, 'Liberation Sans', sans-serif";

export type PaperName = 'A4' | 'A3';
/** Portrait width × height in mm (ISO 216). */
export const PAPER_MM: Record<PaperName, { w: number; h: number }> = {
  A4: { w: 210, h: 297 },
  A3: { w: 297, h: 420 },
};

/**
 * Common journal figure widths. These are the values published by APS and Nature at the time of writing;
 * check the journal's current guidelines before submission.
 */
export const JOURNAL_WIDTHS: { id: string; label: string; mm: number }[] = [
  { id: 'aps1', label: 'APS single column (3⅜ in, 86 mm)', mm: 86 },
  { id: 'aps2', label: 'APS double column (7 in, 178 mm)', mm: 178 },
  { id: 'nat1', label: 'Nature single column (89 mm)', mm: 89 },
  { id: 'nat2', label: 'Nature double column (183 mm)', mm: 183 },
];

export interface PublicationOptions {
  preset: 'publication';
  /** Figure width in mm; the height follows the content. */
  widthMm: number;
  /**
   * Printed height of a standard symbol box (44 canvas units), mm. The compact layout spreads or tightens the
   * spacing to keep it; only if the drawing cannot fit the width otherwise are the symbols drawn smaller (reported).
   */
  symbolMm: number;
  /** Text size at printed size, pt (5–9). */
  fontPt: number;
  /** Coax wire width, pt. DC looms are drawn at twice this width. */
  wirePt: number;
  /** Symbol outline width, pt (the symbols' inner detail keeps its ratio to the outline). */
  symbolPt: number;
  /** Draw DC looms in colour (otherwise everything is black / grey). */
  colourBus: boolean;
  /** Add manufacturer + model to each element's text. */
  partNames: boolean;
  /** Add instance labels (e.g. "SW1") to each element's text. Without it the label is shown only when the element has no summary. */
  instanceLabels: boolean;
  /** Run the tidy layout with tighter spacing on a copy before rendering (the diagram itself is not changed). */
  compact: boolean;
  legend: boolean;
  /** Draw elements and wires in the colour of their first tag (Setup.tags) and list the tags in the legend. Text stays dark. */
  tagColours: boolean;
  /** Draw wires in the colour of their cable material (model/materials.ts) and list the materials in the legend. */
  cableColours: boolean;
}

export interface DetailedOptions {
  preset: 'detailed';
  paper: 'auto' | PaperName;
  orientation: 'auto' | 'portrait' | 'landscape';
  marginMm: number;
  /** Largest size of the smallest text in the drawing (port names), pt: the drawing is never scaled up beyond it.
   *  It is scaled down to fit the paper, see DETAILED_PREFERRED_PT and DETAILED_MIN_PT. */
  fontPt: number;
  /** Text size of legend, notes, parts table and title block, pt (fixed, independent of the drawing's scale). */
  tableFontPt: number;
  /** Draw a compact-tidied copy of the setup (does not change the setup itself). */
  compact: boolean;
  /** Widen the vertical gaps between elements so the drawing fills the page height (symbols and text keep their size). */
  fillHeight: boolean;
  wirePt: number;
  symbolPt: number;
  notes: boolean;
  bom: boolean;
  cableLabels: boolean;
  legend: boolean;
  /** Draw elements and wires in the colour of their first tag (Setup.tags) and list the tags in the legend. Text stays dark. */
  tagColours: boolean;
  /** Draw wires in the colour of their cable material (model/materials.ts) and list the materials in the legend. */
  cableColours: boolean;
  /** Date written in the title block as "Generated"; omitted when empty (keeps the output deterministic). */
  generatedOn: string;
}

export type ExportOptions = PublicationOptions | DetailedOptions;
export type ExportPreset = ExportOptions['preset'];

export const PUBLICATION_DEFAULTS: PublicationOptions = {
  preset: 'publication',
  widthMm: 183,
  symbolMm: 5.5,
  fontPt: 7,
  wirePt: 0.5,
  symbolPt: 0.65,
  colourBus: false,
  partNames: false,
  instanceLabels: false,
  compact: true,
  legend: true,
  tagColours: false,
  cableColours: false,
};

export const DETAILED_DEFAULTS: DetailedOptions = {
  preset: 'detailed',
  paper: 'auto',
  orientation: 'auto',
  marginMm: 10,
  fontPt: 10,
  tableFontPt: 8,
  compact: true,
  fillHeight: true,
  wirePt: 0.6,
  symbolPt: 0.7,
  notes: true,
  bom: true,
  cableLabels: true,
  legend: true,
  tagColours: true,
  cableColours: true,
  generatedOn: '',
};

/** "Auto" paper picks A4 when the drawing's smallest text is at least this size on A4, else A3. */
export const DETAILED_PREFERRED_PT = 8;
/** Below this the detailed drawing's smallest text is reported as too small to read. */
export const DETAILED_MIN_PT = 6;
/** Publication symbol size range offered in the dialog, mm (symbol box height). */
export const PUB_SYMBOL_RANGE: [number, number] = [2, 8];
/** Publication text size range offered in the dialog. */
export const PUB_FONT_RANGE: [number, number] = [5, 9];

export function withDefaults(opts: Partial<PublicationOptions> & { preset: 'publication' }): PublicationOptions;
export function withDefaults(opts: Partial<DetailedOptions> & { preset: 'detailed' }): DetailedOptions;
export function withDefaults(opts: Partial<ExportOptions> & { preset: ExportPreset }): ExportOptions;
export function withDefaults(opts: Partial<ExportOptions> & { preset: ExportPreset }): ExportOptions {
  return opts.preset === 'publication'
    ? { ...PUBLICATION_DEFAULTS, ...(opts as Partial<PublicationOptions>), preset: 'publication' }
    : { ...DETAILED_DEFAULTS, ...(opts as Partial<DetailedOptions>), preset: 'detailed' };
}
