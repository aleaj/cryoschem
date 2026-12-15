/**
 * Setup → standalone SVG (string) for print: a lab-notebook sheet ("detailed", A4/A3) or a journal figure
 * ("publication", exact column width). Rendered from the Setup document only, never from the React Flow DOM:
 * node boxes, port positions and wire routes come from layout/geometry.ts, symbols from SymbolGlyph, and the
 * markup is produced with react-dom/server (no DOM needed; custom SVG symbols need the browser's DOMParser
 * and fall back to "?" elsewhere).
 *
 * Units: the root viewBox is in canvas units; `scale` = mm per canvas unit. Text sizes and line widths are
 * specified at printed size (pt) and converted with the scale. Legend, tables and title block are laid out
 * in mm inside a group scaled by 1/scale.
 *
 * Output is deterministic: the same setup and options give the same string (numbers rounded, no dates
 * unless passed in the options).
 */
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  baseSize, nodeBox, placedTransform, PORT_LABEL_FONT, portLabelLayout, rotationOf, scaleOf, TERM_GLYPH, terminationGlyphs, terminationRect,
  terminationReach, type Pt, type TerminationGlyph,
} from '../layout/geometry';
import { longestSegmentMid, roundedPath, routeWires } from '../layout/route';
import { stretchGaps } from '../layout/stretch';
import { TIDY_COMPACT, tidySetup, type TidyOptions } from '../layout/tidy';
import { typeOf } from '../library/registry';
import { tagColor, usedTags } from '../model/tags';
import { cableColor, usedMaterials } from '../model/materials';
import { partName, portsOf, stageTop, summary, wireStyle } from '../model/resolve';
import type { ComponentType, Connection, Instance, Setup } from '../model/types';
import { SymbolGlyph, TerminationMark } from '../symbols/Symbol';
import { bomRows, cableRows, hasBusWires, legendEntries } from './legend';
import {
  DETAILED_MIN_PT, DETAILED_PREFERRED_PT, FONT_FAMILY, PAPER_MM, PT_MM, PUB_SYMBOL_RANGE, withDefaults,
  type DetailedOptions, type ExportOptions, type ExportPreset, type PaperName, type PublicationOptions,
} from './paper';
import { textWidth, wrapText } from './text';

export interface ExportResult {
  /** Complete SVG document (with XML declaration). */
  svg: string;
  widthMm: number;
  heightMm: number;
  /** mm per canvas unit of the drawing. */
  scale: number;
  /** Size of the element text in the drawing at printed size, pt. */
  textPt: number;
  /** Detailed preset: the paper and orientation used. */
  paper?: PaperName;
  orientation?: 'portrait' | 'landscape';
  /** Number of element labels that could not be placed without touching another element, label or wire. */
  overlaps: number;
  /** Readable problems to show to the user (empty when all is well). */
  warnings: string[];
}

// ── small helpers ────────────────────────────────────────────────────────

/** Round for output (1e-3 canvas units / mm); keeps the file small and deterministic. -0 → 0. */
const r = (v: number) => { const x = Math.round(v * 1000) / 1000; return Object.is(x, -0) ? 0 : x; };
/** More digits for scale factors. */
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const safeId = (id: string) => id.replace(/[^A-Za-z0-9_.-]/g, '_');
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Rect { x0: number; y0: number; x1: number; y1: number }
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const grow = (a: Rect, d: number): Rect => ({ x0: a.x0 - d, y0: a.y0 - d, x1: a.x1 + d, y1: a.y1 + d });
const union = (rs: Rect[]): Rect | undefined => rs.length
  ? { x0: Math.min(...rs.map((q) => q.x0)), y0: Math.min(...rs.map((q) => q.y0)), x1: Math.max(...rs.map((q) => q.x1)), y1: Math.max(...rs.map((q) => q.y1)) }
  : undefined;

/** Ascent of the baseline below the top of a line box of height LINE × size (Helvetica cap height ≈ 0.72 em). */
const LINE = 1.2;
const BASE = 0.95;

/** Wire corner radius (canvas units), as in the editor (src/editor/WireEdge.tsx). */
const WIRE_RADIUS = 4;

function cableText(c: Connection, s: Setup): string | undefined {
  const cab = s.cables.find((x) => x.id === c.cable?.part);
  const len = c.cable?.lengthM;
  if (!cab) return len ? `${len} m` : undefined;
  return cab.name + (len ? ` · ${len} m` : '');
}

// ── drawing style ────────────────────────────────────────────────────────

interface Colours {
  ink: string; wire: string; bus: string; text: string; text2: string; part: string; mute: string;
  stageLine: string; stageText: string; band: [string, string]; labelBg: string;
}

const MONO: Colours = {
  ink: '#000', wire: '#000', bus: '#000', text: '#000', text2: '#000', part: '#000', mute: '#000',
  stageLine: '#808080', stageText: '#000', band: ['none', 'none'], labelBg: '#fff',
};
const LAB: Colours = {
  ink: '#0f172a', wire: '#334155', bus: '#92400e', text: '#0f172a', text2: '#475569', part: '#0369a1', mute: '#64748b',
  stageLine: '#94a3b8', stageText: '#1e3a8a', band: ['#f2f7fe', '#f6f8fa'], labelBg: '#fff',
};

interface TextLine { text: string; size: number; fill: string }

interface DiagramStyle {
  /** Base text size, canvas units. */
  fontU: number;
  wireU: number;
  busU: number;
  /** Multiplies the symbols' own stroke widths (1.5 outline / 1.1 detail). */
  strokeScale: number;
  /** Half-length of the 45° bus slash. */
  slashU: number;
  /** Gap between a box and its text, and other small spacings. */
  gapU: number;
  /** Space around the drawing. */
  padU: number;
  stageMode: 'bands' | 'lines';
  stageLineU: number;
  /** Stage name size relative to fontU. */
  stageNameSize: number;
  colours: Colours;
  /** Draw elements and wires in the colour of their first tag (see model/tags.ts). */
  tagColours: boolean;
  /** Draw wires in their cable material's colour (see model/materials.ts). */
  cableColours: boolean;
  /** Text to the right of (or left of) an element, top to bottom. */
  elementLines: (inst: Instance) => TextLine[];
  /** Line name of a line terminal: written right of the terminal (first line of its text, or vertical). */
  lineName: (inst: Instance) => string | undefined;
  cableLabels: boolean;
  /** 'all': as on the canvas (named ports, and every port of elements with more than three ports);
   *  'named': only ports that have a name, and none inside a device body. */
  portLabels: 'all' | 'named';
  /** Port name size, canvas units (the placement is the canvas's, see geometry.portLabelLayout). */
  portFontU: number;
  /** Wrap element text at spaces to this width (canvas units); words are never broken. */
  labelWrapU?: number;
  /** Line names written vertically (reading upwards), so they take only one text height of column width. */
  lineNamesVertical?: boolean;
}

/** A text item: (x, y) is the baseline anchor; `rotate` (degrees) turns it about (px, py), default (x, y). */
interface PlacedText {
  x: number; y: number; text: string; size: number; fill: string; anchor: 'start' | 'middle' | 'end';
  rotate?: number; px?: number; py?: number;
}
interface TextBlock { id: string; kind: 'element' | 'port' | 'line' | 'wire'; items: PlacedText[]; bg?: Rect; rect: Rect }

interface Diagram {
  /** The setup that was laid out (a compacted copy for the compact publication layout). */
  setup: Setup;
  bbox: Rect;
  /** `terms`: 50 Ω termination glyphs on ports (layout/geometry.ts terminationGlyphs), relative to the box. */
  comps: { inst: Instance; box: { x: number; y: number; width: number; height: number }; type?: ComponentType; portCount: number; terms: TerminationGlyph[] }[];
  /** `color`: cable material colour (only with DiagramStyle.cableColours). */
  wires: { id: string; pts: Pt[]; bus: boolean; mid: Pt; color?: string }[];
  texts: TextBlock[];
  stages: { id: string; label: string; temperature: string; top: number; bottom: number }[];
  stageLabelX: number;
  overlaps: number;
  /** Port names left out because they would overlap another port name or another element. */
  droppedPortNames: number;
}

const isTerminal = (inst: Instance) => inst.type === 'terminal';

/** Text block of `lines` with its top-left (anchor start) or top-right (anchor end) at x, top. */
function blockAt(lines: TextLine[], x: number, top: number, fontU: number, anchor: 'start' | 'end'): { items: PlacedText[]; rect: Rect } {
  let y = top;
  let w = 0;
  const items: PlacedText[] = [];
  for (const l of lines) {
    const size = l.size * fontU;
    items.push({ x, y: y + BASE * size, text: l.text, size, fill: l.fill, anchor });
    w = Math.max(w, textWidth(l.text, size));
    y += LINE * size;
  }
  return { items, rect: anchor === 'start' ? { x0: x, y0: top, x1: x + w, y1: y } : { x0: x - w, y0: top, x1: x, y1: y } };
}
const blockHeight = (lines: TextLine[], fontU: number) => lines.reduce((h, l) => h + LINE * l.size * fontU, 0);
const blockWidth = (lines: TextLine[], fontU: number) => Math.max(0, ...lines.map((l) => textWidth(l.text, l.size * fontU)));

/** Positions of everything in the drawing, in canvas units. Pure. */
function layoutDiagram(setup: Setup, st: DiagramStyle): Diagram {
  const comps = setup.components.map((inst) => ({
    inst, box: nodeBox(inst, setup), type: typeOf(inst.type, setup), portCount: portsOf(inst, setup).length, terms: terminationGlyphs(inst, setup),
  }));
  // Element text starts past the termination glyphs on that side of the box, and past the port names written
  // outside on that side (beside a lead, or beyond a glyph's tip; geometry.portLabelLayout), as on the canvas
  // (labelBoxes.rightPortTextWidth).
  const termReach = (c: Diagram['comps'][number], side: 'left' | 'right') => {
    const names = portLabelLayout(c.inst, setup).filter((l) => !l.inside && !l.rotate && l.side === side);
    const w = (l: (typeof names)[number]) => textWidth(l.text, st.portFontU) + 0.5;
    return Math.max(terminationReach(c.terms, side), ...names.map((l) => (side === 'right' ? l.x - c.box.width : -l.x) + w(l)));
  };
  const textRight = (c: Diagram['comps'][number]) => c.box.x + c.box.width + termReach(c, 'right') + st.gapU;
  const textLeft = (c: Diagram['comps'][number]) => c.box.x - termReach(c, 'left') - st.gapU;
  // Wires from the orthogonal router, on the setup actually drawn (possibly a compact-tidied copy). Track spacing
  // is in canvas units: keep at least ~1.5 stroke widths of white between neighbouring tracks at this scale.
  // The element text's preferred place (right of the box, placed below) is a soft obstacle for the wires.
  const labelRects = comps.flatMap((c) => {
    const lines = elementText(c.inst, st);
    if (!lines.length) return [];
    const top = c.box.y + c.box.height / 2 - blockHeight(lines, st.fontU) / 2;
    return [grow(blockAt(lines, textRight(c), top, st.fontU, 'start').rect, st.gapU)];
  });
  const routes = routeWires(setup, {
    trackSpacing: Math.max(6, 2.5 * st.wireU), minTrackSpacing: Math.max(2.5, 1.8 * st.wireU), labelRects, labelPenalty: 6,
  });
  const wires: Diagram['wires'] = [];
  for (const c of setup.connections) {
    const pts = routes.get(c.id);
    if (!pts || pts.length < 2) continue; // orphaned (port no longer exists): not drawable
    const color = (st.tagColours ? tagColor(setup, c) : undefined) ?? (st.cableColours ? cableColor(c, setup) : undefined);
    wires.push({ id: c.id, pts, bus: wireStyle(c, setup).bus, mid: longestSegmentMid(pts), ...(color ? { color } : {}) });
  }

  // Element boxes, and the termination glyphs on their ports (own id: other text keeps off them, the content box includes them).
  const boxRects = comps.flatMap((c) => [
    { id: c.inst.id, rect: { x0: c.box.x, y0: c.box.y, x1: c.box.x + c.box.width, y1: c.box.y + c.box.height } },
    ...c.terms.map((g) => {
      const q = terminationRect(g);
      return { id: `${c.inst.id}#${g.port}`, rect: { x0: c.box.x + q.x0, y0: c.box.y + q.y0, x1: c.box.x + q.x1, y1: c.box.y + q.y1 } };
    }),
  ]);
  const segRects: Rect[] = [];
  for (const w of wires) {
    const d = (w.bus ? st.busU : st.wireU) / 2 + 0.5;
    for (let i = 1; i < w.pts.length; i++) {
      const p = w.pts[i - 1], q = w.pts[i];
      segRects.push(grow({ x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) }, d));
    }
  }
  const texts: TextBlock[] = [];

  // Port names, placed as on the canvas (geometry.portLabelLayout). That placement is computed for the
  // canvas font size; a larger export font is moved outwards by the extra half height so it stays clear.
  // A name that would overlap a name already placed, or another element's box, is left out (dense instruments
  // such as an OPX+ with 12 ports at a 12-unit pitch cannot carry their names at print size).
  let droppedPortNames = 0;
  for (const c of comps) {
    for (const pl of portLabelLayout(c.inst, setup)) {
      if (st.portLabels === 'named' && (pl.inside || pl.full === pl.port)) continue;
      const size = pl.inside ? PORT_LABEL_FONT : st.portFontU;
      const extra = (size - PORT_LABEL_FONT) / 2;
      let x = c.box.x + pl.x, y = c.box.y + pl.y;
      if (!pl.inside) {
        if (pl.rotate) x += extra;
        else if (pl.side === 'bottom') y += extra;
        else y -= extra;
      }
      const w = textWidth(pl.text, size);
      // Extent along the text direction from the anchor, and across it (centre line ± size/2).
      const a0 = pl.anchor === 'start' ? 0 : pl.anchor === 'end' ? -w : -w / 2;
      const rect: Rect = pl.rotate === 0
        ? { x0: x + a0, x1: x + a0 + w, y0: y - size / 2, y1: y + size / 2 }
        : pl.rotate === 90
          ? { x0: x - size / 2, x1: x + size / 2, y0: y + a0, y1: y + a0 + w }
          : { x0: x - size / 2, x1: x + size / 2, y0: y - a0 - w, y1: y - a0 };
      const clash = texts.some((t) => t.kind === 'port' && overlaps(rect, t.rect))
        || boxRects.some((b) => (pl.inside ? b.id !== c.inst.id : true) && overlaps(rect, b.id === c.inst.id ? grow(b.rect, -0.01) : b.rect));
      if (clash) { droppedPortNames++; continue; }
      texts.push({
        id: `${c.inst.id}.${pl.port}`, kind: 'port', rect,
        items: [{ x, y: y + 0.35 * size, text: pl.text, size, fill: st.colours.text2, anchor: pl.anchor, rotate: pl.rotate || undefined, px: x, py: y }],
      });
    }
  }

  // Vertical line names: right of the terminal, reading upwards from the bottom of its box. (Horizontal names
  // are the first line of the terminal's text, see elementText.) Not above the terminal: its top lead and the
  // wire into its `rt` port run there.
  if (st.lineNamesVertical) {
    for (const c of comps) {
      const name = isTerminal(c.inst) ? st.lineName(c.inst) : undefined;
      if (!name) continue;
      const size = st.fontU, w = textWidth(name, size);
      const x0 = c.box.x + c.box.width + st.gapU, y = c.box.y + c.box.height;
      texts.push({
        id: c.inst.id, kind: 'line', items: [{ x: x0 + 0.85 * size, y, text: name, size, fill: st.colours.text, anchor: 'start', rotate: -90 }],
        rect: { x0, y0: y - w, x1: x0 + size, y1: y },
      });
    }
  }

  // Wire labels: DC loom pair count and/or cable type · length, right of the wire's midpoint.
  for (const w of wires) {
    const conn = setup.connections.find((c) => c.id === w.id)!;
    const lines: TextLine[] = [];
    if (w.bus) {
      const pairs = wireStyle(conn, setup).pairs;
      lines.push({ text: pairs !== undefined ? `${pairs} TP` : 'loom', size: 0.9, fill: st.colours.bus });
    }
    const cab = st.cableLabels ? cableText(conn, setup) : undefined;
    if (cab) lines.push({ text: cab, size: 0.9, fill: st.colours.text2 });
    if (!lines.length) continue;
    const h = blockHeight(lines, st.fontU);
    const b = blockAt(lines, w.mid.x + (w.bus ? st.slashU : 0) + st.gapU, w.mid.y - h / 2, st.fontU, 'start');
    texts.push({ id: w.id, kind: 'wire', items: b.items, rect: b.rect, bg: cab ? grow(b.rect, 0.15 * st.fontU) : undefined });
  }

  // Element text: right of the box, else left of it; if both collide, right (counted as an overlap).
  let nOverlap = 0;
  for (const c of comps) {
    const lines = elementText(c.inst, st);
    if (!lines.length) continue;
    const h = blockHeight(lines, st.fontU);
    const top = c.box.y + c.box.height / 2 - h / 2;
    const free = (rect: Rect) =>
      !boxRects.some((b) => b.id !== c.inst.id && overlaps(rect, b.rect)) &&
      !segRects.some((q) => overlaps(rect, q)) &&
      !texts.some((t) => overlaps(rect, t.rect));
    const right = blockAt(lines, textRight(c), top, st.fontU, 'start');
    let pick = right;
    if (!free(right.rect)) {
      const left = blockAt(lines, textLeft(c), top, st.fontU, 'end');
      if (free(left.rect)) pick = left;
      else nOverlap++;
    }
    texts.push({ id: c.inst.id, kind: 'element', items: pick.items, rect: pick.rect });
  }

  // Extent of the content (everything except the stage labels).
  const content = union([...boxRects.map((b) => b.rect), ...segRects, ...texts.map((t) => t.rect)])
    ?? { x0: 0, y0: 0, x1: 10 * st.fontU, y1: 0 };

  // Stage labels in a column left of the content; the last stage is trimmed to the content.
  const nameSize = st.stageNameSize * st.fontU, tempSize = 0.9 * st.fontU;
  const showTemp = (label: string, t: string) => !!t && label.replace(/\s/g, '') !== t.replace(/[~≈\s]/g, '');
  const labelW = Math.max(0, ...setup.stages.map((s) => Math.max(textWidth(s.label, nameSize), showTemp(s.label, s.temperature) ? textWidth(s.temperature, tempSize) : 0)));
  const labelH = LINE * (nameSize + tempSize) + st.gapU;
  const stageLabelX = content.x0 - 3 * st.gapU - labelW;
  const stages = setup.stages.map((s) => {
    const top = stageTop(s.id, setup);
    return { id: s.id, label: s.label, temperature: showTemp(s.label, s.temperature) ? s.temperature : '', top, bottom: top + s.height };
  });
  if (stages.length) {
    const last = stages[stages.length - 1];
    last.bottom = Math.max(content.y1 + 2 * st.gapU, last.top + labelH + st.gapU);
    if (st.stageMode === 'bands') stages[0].top = Math.min(stages[0].top, content.y0 - st.gapU);
  }
  const y0 = Math.min(content.y0, stages[0]?.top ?? content.y0);
  const y1 = Math.max(content.y1, stages[stages.length - 1]?.bottom ?? content.y1);
  const bbox: Rect = {
    x0: (stages.length ? stageLabelX - st.gapU : content.x0) - st.padU,
    y0: y0 - (st.stageMode === 'bands' ? 0 : st.padU),
    x1: content.x1 + st.padU,
    y1: y1 + (st.stageMode === 'bands' ? 0 : st.padU),
  };
  return { setup, bbox, comps, wires, texts, stages, stageLabelX, overlaps: nOverlap, droppedPortNames };
}

/** Element text, wrapped at spaces to st.labelWrapU if set. */
function elementText(inst: Instance, st: DiagramStyle): TextLine[] {
  let lines = st.elementLines(inst);
  const name = isTerminal(inst) && !st.lineNamesVertical ? st.lineName(inst) : undefined;
  if (name) lines = [{ text: name, size: 1, fill: st.colours.text }, ...lines];
  const wrap = st.labelWrapU;
  if (wrap === undefined) return lines;
  return lines.flatMap((l) => wrapText(l.text, l.size * st.fontU, wrap, false).map((text) => ({ ...l, text })));
}

/** Widest single word of any element text (canvas units): the narrowest the text can be wrapped to. */
function widestWord(setup: Setup, st: DiagramStyle): number {
  let w = 0;
  for (const inst of setup.components) {
    for (const l of st.elementLines(inst)) for (const word of l.text.split(/\s+/)) w = Math.max(w, textWidth(word, l.size * st.fontU));
  }
  return w;
}

/** Largest element text block (width, height) for the given style — used to size the compact layout. */
function labelExtents(setup: Setup, st: DiagramStyle) {
  let w = 0, h = 0, name = 0;
  for (const inst of setup.components) {
    const lines = elementText(inst, st);
    w = Math.max(w, blockWidth(lines, st.fontU));
    h = Math.max(h, blockHeight(lines, st.fontU));
    const n = isTerminal(inst) && st.lineNamesVertical ? st.lineName(inst) : undefined;
    if (n) name = Math.max(name, st.fontU);
  }
  return { w, h, name };
}

// ── SVG elements ─────────────────────────────────────────────────────────

/** Symbol of a component type, its box at the origin (canvas units). */
/** Symbol of an element (or of a type, for the legend) in its box at the origin, canvas units. */
function Glyph({ type, inst, setup, width, height, portCount, strokeScale }: {
  type?: ComponentType; inst: Instance; setup: Setup; width: number; height: number; portCount?: number; strokeScale: number;
}) {
  const ports = portsOf(inst, setup);
  return (
    <SymbolGlyph symbol={type?.symbol ?? ''} svg={type?.svg} flip={!!inst.flip} flipH={!!inst.flipH} width={width} height={height}
      portCount={portCount ?? ports.length} ports={ports} strokeScale={r6(strokeScale)} />
  );
}

/**
 * An element's symbol in its placed box at the origin: drawn in the base box, then rotated / scaled about the
 * centre (geometry.placedTransform, the canvas's mapping). Strokes are divided by the scale so a scaled element
 * keeps the drawing's line weight.
 */
function PlacedGlyph({ type, inst, setup, portCount, strokeScale }: {
  type?: ComponentType; inst: Instance; setup: Setup; portCount?: number; strokeScale: number;
}) {
  const { width, height } = baseSize(inst, setup);
  const sc = scaleOf(inst);
  const g = <Glyph type={type} inst={inst} setup={setup} width={width} height={height} portCount={portCount} strokeScale={strokeScale / sc} />;
  const tf = placedTransform(width, height, rotationOf(inst), sc);
  return tf ? <g transform={tf}>{g}</g> : g;
}

function Text({ t }: { t: PlacedText }) {
  return (
    <text x={r(t.x)} y={r(t.y)} fontSize={r(t.size)} fill={t.fill} textAnchor={t.anchor === 'start' ? undefined : t.anchor}
      transform={t.rotate ? `rotate(${t.rotate} ${r(t.px ?? t.x)} ${r(t.py ?? t.y)})` : undefined}>{t.text}</text>
  );
}

function DiagramSvg({ d, st }: { d: Diagram; st: DiagramStyle }) {
  const setup = d.setup;
  const c = st.colours;
  const { x0, x1 } = d.bbox;
  const nameSize = st.stageNameSize * st.fontU, tempSize = 0.9 * st.fontU;
  const textsOf = (kinds: TextBlock['kind'][]) => d.texts.filter((t) => kinds.includes(t.kind));
  return (
    <>
      <g id="stages">
        {d.stages.map((s, i) => (
          <g key={s.id} id={`stage-${safeId(s.id)}`}>
            {st.stageMode === 'bands' && c.band[i % 2] !== 'none' && (
              <rect x={r(x0)} y={r(s.top)} width={r(x1 - x0)} height={r(s.bottom - s.top)} fill={c.band[i % 2]} />
            )}
            {i > 0 && (
              <line x1={r(x0)} y1={r(s.top)} x2={r(x1)} y2={r(s.top)} stroke={c.stageLine} strokeWidth={r(st.stageLineU)}
                strokeDasharray={st.stageMode === 'bands' ? `${r(4 * st.stageLineU)} ${r(3 * st.stageLineU)}` : undefined} />
            )}
            <text x={r(d.stageLabelX)} y={r(s.top + st.gapU + BASE * nameSize)} fontSize={r(nameSize)} fill={c.stageText}>{s.label}</text>
            {s.temperature && (
              <text x={r(d.stageLabelX)} y={r(s.top + st.gapU + LINE * nameSize + BASE * tempSize)} fontSize={r(tempSize)} fill={c.text2}>{s.temperature}</text>
            )}
          </g>
        ))}
      </g>
      <g id="wires" fill="none" strokeLinejoin="round" strokeLinecap="round">
        {d.wires.map((w) => (
          <g key={w.id} id={`wire-${safeId(w.id)}`} stroke={w.color ?? (w.bus ? c.bus : c.wire)} strokeWidth={r(w.bus ? st.busU : st.wireU)}>
            <path d={roundedPath(w.pts, WIRE_RADIUS)} />
            {w.bus && (
              <path d={`M${r(w.mid.x - st.slashU)} ${r(w.mid.y + st.slashU)} L${r(w.mid.x + st.slashU)} ${r(w.mid.y - st.slashU)}`} strokeWidth={r(st.wireU * 1.2)} />
            )}
          </g>
        ))}
      </g>
      <g id="components" color={c.ink} data-ink={c.ink}>
        {d.comps.map(({ inst, box, type, portCount, terms }) => {
          const col = st.tagColours ? tagColor(setup, inst) : undefined;
          return (
            <g key={inst.id} id={`comp-${safeId(inst.id)}`} transform={`translate(${r(box.x)} ${r(box.y)})`} color={col} data-ink={col}>
              <PlacedGlyph type={type} inst={inst} setup={setup} portCount={portCount} strokeScale={st.strokeScale} />
              {terms.map((g) => <TerminationMark key={g.port} side={g.side} x={r(g.x)} y={r(g.y)} k={g.k} dims={TERM_GLYPH} strokeScale={r6(st.strokeScale)} />)}
            </g>
          );
        })}
      </g>
      <g id="labels">
        {textsOf(['line']).length > 0 && <g id="line-names">{textsOf(['line']).map((t) => <g key={t.id}>{t.items.map((it, k) => <Text key={k} t={it} />)}</g>)}</g>}
        {textsOf(['port']).length > 0 && <g id="port-labels">{textsOf(['port']).map((t) => t.items.map((it, k) => <Text key={`${t.id}-${k}`} t={it} />))}</g>}
        {textsOf(['wire']).length > 0 && (
          <g id="wire-labels">
            {textsOf(['wire']).map((t) => (
              <g key={t.id}>
                {t.bg && <rect x={r(t.bg.x0)} y={r(t.bg.y0)} width={r(t.bg.x1 - t.bg.x0)} height={r(t.bg.y1 - t.bg.y0)} fill={c.labelBg} fillOpacity={0.85} />}
                {t.items.map((it, k) => <Text key={k} t={it} />)}
              </g>
            ))}
          </g>
        )}
        <g id="element-labels">
          {textsOf(['element']).map((t) => (
            <g key={t.id} id={`label-${safeId(t.id)}`}>{t.items.map((it, k) => <Text key={k} t={it} />)}</g>
          ))}
        </g>
      </g>
    </>
  );
}

// ── blocks laid out in mm (legend, tables, title) ──────────────────────

interface Block { id: string; w: number; h: number; draw: (x: number, y: number) => ReactElement }

/** Parameters that set a port count are reduced to 2 for the legend symbol (a switch is shown as SP2T). */
const LEGEND_COUNT_PARAMS = new Set(['throws', 'ports', 'analogOutputs', 'analogInputs', 'digitalOutputs', 'loInputs', 'channels']);
/** Widest legend symbol, in symbol heights (instruments with many fixed ports are drawn smaller). */
const LEGEND_MAX_ASPECT = 2.6;

/** Tags carried by at least one element or wire, with their colours, for the legend. */
const usedTagColours = (setup: Setup): { name: string; color: string }[] => usedTags(setup).map((t) => ({ name: t.name, color: t.color }));

/** Filled rounded-square colour swatch, side hMm. */
const swatch = (x: number, y: number, hMm: number, color: string) => (
  <rect x={r(x)} y={r(y)} width={r(hMm)} height={r(hMm)} rx={r(hMm * 0.2)} fill={color} />
);

/** Symbol for a legend entry, box height hMm, drawn with the type's defaults (port counts reduced to 2). */
function legendGlyph(setup: Setup, type: ComponentType, hMm: number, symbolPt: number, colour: string) {
  const params: Record<string, number> = {};
  for (const p of type.params) {
    if (LEGEND_COUNT_PARAMS.has(p.key) && p.kind === 'number' && typeof p.default === 'number' && p.default > 2) params[p.key] = 2;
  }
  const fake: Instance = { id: '__legend__', type: type.id, stage: '', position: { x: 0, y: 0 }, params };
  const box = nodeBox(fake, setup);
  // Box height = hMm, unless the symbol would then be wider than LEGEND_MAX_ASPECT × hMm (centred vertically).
  const k = Math.min(hMm / box.height, (LEGEND_MAX_ASPECT * hMm) / box.width);
  const dy = (hMm - box.height * k) / 2;
  const ss = (symbolPt * PT_MM) / (1.5 * k);
  return {
    w: box.width * k,
    draw: (x: number, y: number) => (
      <g transform={`translate(${r(x)} ${r(y + dy)}) scale(${r6(k)})`} color={colour} data-ink={colour}>
        <Glyph type={type} inst={fake} setup={setup} width={box.width} height={box.height} strokeScale={ss} />
      </g>
    ),
  };
}

function busSample(wMm: number, hMm: number, wirePt: number, colour: string) {
  const sl = hMm * 0.22;
  return (x: number, y: number) => (
    <g stroke={colour} fill="none" strokeLinecap="round">
      <path d={`M${r(x)} ${r(y + hMm / 2)} H${r(x + wMm)}`} strokeWidth={r(2 * wirePt * PT_MM)} />
      <path d={`M${r(x + wMm / 2 - sl)} ${r(y + hMm / 2 + sl)} L${r(x + wMm / 2 + sl)} ${r(y + hMm / 2 - sl)}`} strokeWidth={r(1.2 * wirePt * PT_MM)} />
    </g>
  );
}

/** Short coax wire sample in a material colour. */
function wireSample(wMm: number, hMm: number, wirePt: number, colour: string) {
  return (x: number, y: number) => (
    <path d={`M${r(x)} ${r(y + hMm / 2)} H${r(x + wMm)}`} stroke={colour} strokeWidth={r(1.6 * wirePt * PT_MM)} strokeLinecap="round" fill="none" />
  );
}

/** Cable materials with a colour on the drawn wires, for the legend ("NbTi/NbTi cable"). */
function materialLegend(setup: Setup): { name: string; label: string; color: string }[] {
  return usedMaterials(setup).flatMap((m) => (m.color ? [{ name: m.name, label: `${m.name} cable`, color: m.color }] : []));
}

const T = ({ x, y, size, fill, children, anchor }: { x: number; y: number; size: number; fill: string; children: ReactNode; anchor?: 'middle' | 'end' }) => (
  <text x={r(x)} y={r(y)} fontSize={r(size)} fill={fill} textAnchor={anchor}>{children}</text>
);

/** Publication legend: entries in rows, wrapping at `widthMm`. */
function publicationLegend(setup: Setup, o: PublicationOptions, symMm: number, widthMm: number, c: Colours): Block | undefined {
  const fs = o.fontPt * PT_MM;
  const items: { w: number; draw: (x: number, y: number) => ReactElement }[] = [];
  const rowH = Math.max(symMm, LINE * fs);
  const textY = (y: number) => y + rowH / 2 + 0.35 * fs;
  for (const e of legendEntries(setup)) {
    const g = legendGlyph(setup, e.type, symMm, o.symbolPt, c.ink);
    const tw = textWidth(e.shortName, fs);
    items.push({
      w: g.w + 0.8 + tw,
      draw: (x, y) => <g key={e.typeId}>{g.draw(x, y + (rowH - symMm) / 2)}<T x={x + g.w + 0.8} y={textY(y)} size={fs} fill={c.text}>{e.shortName}</T></g>,
    });
  }
  if (hasBusWires(setup)) {
    const label = 'DC loom (twisted pairs)';
    const sw = 1.6 * symMm, draw = busSample(sw, rowH, o.wirePt, c.bus);
    items.push({ w: sw + 0.8 + textWidth(label, fs), draw: (x, y) => <g key="__bus">{draw(x, y)}<T x={x + sw + 0.8} y={textY(y)} size={fs} fill={c.text}>{label}</T></g> });
  }
  if (o.tagColours) {
    const sw = symMm * 0.7;
    for (const cat of usedTagColours(setup)) {
      items.push({ w: sw + 0.8 + textWidth(cat.name, fs), draw: (x, y) => <g key={`__tag-${cat.name}`}>{swatch(x, y + (rowH - sw) / 2, sw, cat.color)}<T x={x + sw + 0.8} y={textY(y)} size={fs} fill={c.text}>{cat.name}</T></g> });
    }
  }
  if (o.cableColours) {
    for (const m of materialLegend(setup)) {
      const sw = 1.6 * symMm, draw = wireSample(sw, rowH, o.wirePt, m.color);
      items.push({ w: sw + 0.8 + textWidth(m.label, fs), draw: (x, y) => <g key={`__mat-${m.name}`}>{draw(x, y)}<T x={x + sw + 0.8} y={textY(y)} size={fs} fill={c.text}>{m.label}</T></g> });
    }
  }
  if (!items.length) return undefined;
  const gapX = 2.5, gapY = 0.8;
  const rows: { x: number; it: (typeof items)[number] }[][] = [[]];
  let x = 0;
  for (const it of items) {
    if (x > 0 && x + it.w > widthMm) { rows.push([]); x = 0; }
    rows[rows.length - 1].push({ x, it });
    x += it.w + gapX;
  }
  const h = rows.length * rowH + (rows.length - 1) * gapY;
  return {
    id: 'legend', w: widthMm, h,
    draw: (x0, y0) => <g id="legend">{rows.map((row, i) => row.map(({ x: dx, it }) => it.draw(x0 + dx, y0 + i * (rowH + gapY))))}</g>,
  };
}

/** Detailed legend: symbol + type name + count, in one or two columns. */
function detailedLegend(setup: Setup, o: DetailedOptions, c: Colours): Block | undefined {
  const fs = o.tableFontPt * PT_MM, hs = fs * 1.15, symMm = 4.2;
  type Item = { w: number; draw: (x: number, y: number, colW: number) => ReactElement };
  const items: Item[] = [];
  const rowH = Math.max(symMm, LINE * fs) + 0.8;
  const ty = (y: number) => y + rowH / 2 + 0.35 * fs;
  for (const e of legendEntries(setup)) {
    const g = legendGlyph(setup, e.type, symMm, o.symbolPt, c.ink);
    const count = `× ${e.count}`;
    items.push({
      w: 7 + textWidth(e.name, fs) + 3 + textWidth(count, fs),
      draw: (x, y, colW) => (
        <g key={e.typeId}>
          {g.draw(x + (6 - g.w) / 2, y + (rowH - symMm) / 2)}
          <T x={x + 7} y={ty(y)} size={fs} fill={c.text}>{e.name}</T>
          <T x={x + colW} y={ty(y)} size={fs} fill={c.text2} anchor="end">{count}</T>
        </g>
      ),
    });
  }
  if (hasBusWires(setup)) {
    const label = 'DC loom (twisted pairs)', draw = busSample(6, rowH, o.wirePt, c.bus);
    items.push({ w: 7 + textWidth(label, fs), draw: (x, y) => <g key="__bus">{draw(x, y)}<T x={x + 7} y={ty(y)} size={fs} fill={c.text}>{label}</T></g> });
  }
  if (o.tagColours) {
    const sw = symMm * 0.7;
    for (const cat of usedTagColours(setup)) {
      items.push({ w: 7 + textWidth(cat.name, fs), draw: (x, y) => <g key={`__tag-${cat.name}`}>{swatch(x + (6 - sw) / 2, y + (rowH - sw) / 2, sw, cat.color)}<T x={x + 7} y={ty(y)} size={fs} fill={c.text}>{cat.name}</T></g> });
    }
  }
  if (o.cableColours) {
    for (const m of materialLegend(setup)) {
      const draw = wireSample(6, rowH, o.wirePt, m.color);
      items.push({ w: 7 + textWidth(m.label, fs), draw: (x, y) => <g key={`__mat-${m.name}`}>{draw(x, y)}<T x={x + 7} y={ty(y)} size={fs} fill={c.text}>{m.label}</T></g> });
    }
  }
  if (!items.length) return undefined;
  const ncol = items.length > 10 ? 2 : 1, perCol = Math.ceil(items.length / ncol);
  const colW = Math.max(...items.map((i) => i.w)), gap = 5;
  const head = LINE * hs + 0.6;
  return {
    id: 'legend', w: ncol * colW + (ncol - 1) * gap, h: head + perCol * rowH,
    draw: (x0, y0) => (
      <g id="legend">
        <T x={x0} y={y0 + BASE * hs} size={hs} fill={c.text}>Legend</T>
        {items.map((it, i) => it.draw(x0 + Math.floor(i / perCol) * (colW + gap), y0 + head + (i % perCol) * rowH, colW))}
      </g>
    ),
  };
}

/** A simple table: header row, rule, rows with wrapped cells. Column widths fit the content up to `maxW`. */
function table(id: string, title: string, head: string[], rows: string[][], maxW: number[], fs: number, c: Colours, ruleMm: number): Block {
  const hs = fs * 1.15, lh = LINE * fs, pad = 2.2;
  const widths = head.map((h, k) => Math.min(maxW[k], Math.max(textWidth(h, fs), ...rows.map((row) => textWidth(row[k] ?? '', fs)))));
  const cells = rows.map((row) => row.map((v, k) => wrapText(v, fs, widths[k])));
  const rowH = cells.map((row) => Math.max(1, ...row.map((l) => l.length)) * lh);
  const titleH = LINE * hs + 0.6;
  const w = widths.reduce((a, b) => a + b, 0) + pad * (widths.length - 1);
  const h = titleH + lh + 0.8 + rowH.reduce((a, b) => a + b, 0);
  const xs = widths.map((_, k) => widths.slice(0, k).reduce((a, b) => a + b + pad, 0));
  return {
    id, w, h,
    draw: (x0, y0) => {
      let y = y0 + titleH + lh + 0.8;
      return (
        <g id={id}>
          <T x={x0} y={y0 + BASE * hs} size={hs} fill={c.text}>{title}</T>
          {head.map((hd, k) => <T key={k} x={x0 + xs[k]} y={y0 + titleH + BASE * fs} size={fs} fill={c.text2}>{hd}</T>)}
          <line x1={r(x0)} y1={r(y0 + titleH + lh + 0.3)} x2={r(x0 + w)} y2={r(y0 + titleH + lh + 0.3)} stroke={c.mute} strokeWidth={r(ruleMm)} />
          {cells.map((row, i) => {
            const top = y;
            y += rowH[i];
            return (
              <g key={i}>
                {row.map((lines, k) => lines.map((l, j) => <T key={`${k}-${j}`} x={x0 + xs[k]} y={top + j * lh + BASE * fs} size={fs} fill={c.text}>{l}</T>))}
              </g>
            );
          })}
        </g>
      );
    },
  };
}

function bomBlock(setup: Setup, o: DetailedOptions, c: Colours): Block[] {
  const fs = o.tableFontPt * PT_MM, out: Block[] = [];
  const rows = bomRows(setup).map((b) => [b.part || '—', b.model, b.type, String(b.count), b.serials.join(', ')]);
  if (rows.length) out.push(table('parts', 'Parts', ['Part', 'Manufacturer / model', 'Type', 'n', 'Serials'], rows, [32, 52, 38, 8, 40], fs, c, 0.3 * PT_MM));
  const cab = cableRows(setup).map((r_) => [r_.name, String(r_.connections), r_.totalLengthM !== undefined ? `${Math.round(r_.totalLengthM * 1000) / 1000} m` : '—']);
  if (cab.length) out.push(table('cables', 'Cables', ['Cable', 'Connections', 'Total length'], cab, [70, 20, 22], fs, c, 0.3 * PT_MM));
  return out;
}

function notesBlock(setup: Setup, marks: Map<string, number>, o: DetailedOptions, c: Colours): Block | undefined {
  const fs = o.tableFontPt * PT_MM, hs = fs * 1.15, lh = LINE * fs, W = 95;
  const paras: string[] = [];
  if (setup.notes?.trim()) paras.push(...setup.notes.split('\n').map((l) => l.trim()).filter(Boolean));
  for (const l of setup.lines) if (l.notes?.trim()) paras.push(`${l.label}: ${l.notes.trim()}`);
  for (const inst of setup.components) {
    const n = marks.get(inst.id);
    if (n !== undefined) paras.push(`[${n}] ${inst.label ? `${inst.label} (${inst.id})` : inst.id}: ${inst.notes!.trim()}`);
  }
  if (!paras.length) return undefined;
  const lines = paras.map((p) => wrapText(p, fs, W));
  const titleH = LINE * hs + 0.6;
  const h = titleH + lines.reduce((a, l) => a + l.length * lh + 0.6, 0);
  return {
    id: 'notes', w: W, h,
    draw: (x0, y0) => {
      let y = y0 + titleH;
      return (
        <g id="notes">
          <T x={x0} y={y0 + BASE * hs} size={hs} fill={c.text}>Notes</T>
          {lines.map((ls, i) => {
            const top = y;
            y += ls.length * lh + 0.6;
            return <g key={i}>{ls.map((l, j) => <T key={j} x={x0} y={top + j * lh + BASE * fs} size={fs} fill={c.text}>{l}</T>)}</g>;
          })}
        </g>
      );
    },
  };
}

function titleBlock(setup: Setup, o: DetailedOptions, c: Colours): Block {
  const fs = o.tableFontPt * PT_MM, big = fs * 1.6, lh = LINE * fs, pad = 2, W = 72;
  const rows: [string, string][] = [];
  if (setup.fridge) rows.push(['Fridge', setup.fridge]);
  if (setup.date) rows.push(['Date', setup.date]);
  if (o.generatedOn) rows.push(['Generated', o.generatedOn]);
  rows.push(['Setup id', setup.id]);
  const nameLines = wrapText(setup.name || setup.id, big, W - 2 * pad);
  const keyW = Math.max(...rows.map(([k]) => textWidth(k, fs))) + 2.5;
  const valLines = rows.map(([, v]) => wrapText(v, fs, W - 2 * pad - keyW));
  const h = pad + nameLines.length * LINE * big + 0.8 + valLines.reduce((a, l) => a + l.length * lh, 0) + lh * 0.9 + pad;
  return {
    id: 'title', w: W, h,
    draw: (x0, y0) => {
      let y = y0 + pad + nameLines.length * LINE * big + 0.8;
      return (
        <g id="title">
          <rect x={r(x0)} y={r(y0)} width={W} height={r(h)} fill="none" stroke={c.mute} strokeWidth={r(0.4 * PT_MM)} />
          {nameLines.map((l, i) => <T key={`n${i}`} x={x0 + pad} y={y0 + pad + i * LINE * big + BASE * big} size={big} fill={c.text}>{l}</T>)}
          {rows.map(([k], i) => {
            const top = y;
            y += valLines[i].length * lh;
            return (
              <g key={k}>
                <T x={x0 + pad} y={top + BASE * fs} size={fs} fill={c.text2}>{k}</T>
                {valLines[i].map((l, j) => <T key={j} x={x0 + pad + keyW} y={top + j * lh + BASE * fs} size={fs} fill={c.text}>{l}</T>)}
              </g>
            );
          })}
          <T x={x0 + W - pad} y={y0 + h - pad} size={fs * 0.85} fill={c.mute} anchor="end">Drawn with CryoSchem</T>
        </g>
      );
    },
  };
}

// ── presets ──────────────────────────────────────────────────────────────

const XML_DECL = '<?xml version="1.0" encoding="UTF-8"?>\n';

function finish(el: ReactElement): string {
  // Symbols use currentColor; resolve it so every viewer / converter gets the same colours. Groups that set
  // `color` also carry data-ink with the same value, which is consumed here and not written out.
  return XML_DECL + resolveCurrentColor(renderToStaticMarkup(el)) + '\n';
}

/** Replace currentColor with the colour of the nearest enclosing data-ink group (string-level, deterministic). */
function resolveCurrentColor(svg: string): string {
  const out: string[] = [];
  const stack: (string | undefined)[] = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    out.push(svg.slice(last, m.index));
    last = re.lastIndex;
    const [all, close, , attrs, selfClose] = m;
    if (close) { stack.pop(); out.push(all); continue; }
    const own = /\sdata-ink="([^"]+)"/.exec(attrs)?.[1];
    const ink = own ?? stack[stack.length - 1];
    let tag = all.replace(/\sdata-ink="[^"]+"/, '');
    if (ink) tag = tag.replace(/currentColor/g, ink);
    out.push(tag);
    if (!selfClose) stack.push(ink);
  }
  out.push(svg.slice(last));
  return out.join('');
}

function noteMarks(setup: Setup): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of setup.components) if (c.notes?.trim()) m.set(c.id, m.size + 1);
  return m;
}

function publicationStyle(setup: Setup, o: PublicationOptions, s: number): DiagramStyle {
  const c = o.colourBus ? { ...MONO, bus: LAB.bus } : MONO;
  const fontU = (o.fontPt * PT_MM) / s;
  return {
    fontU,
    wireU: (o.wirePt * PT_MM) / s,
    busU: (2 * o.wirePt * PT_MM) / s,
    strokeScale: (o.symbolPt * PT_MM) / s / 1.5,
    slashU: 0.6 / s,
    gapU: 0.6 / s,
    padU: 0.4 / s,
    stageMode: 'lines',
    stageLineU: (0.35 * PT_MM) / s,
    stageNameSize: 1,
    colours: c,
    tagColours: o.tagColours,
    cableColours: o.cableColours,
    lineName: (inst) => inst.label,
    elementLines: (inst) => {
      const out: TextLine[] = [];
      const sum = summary(inst, setup);
      if (isTerminal(inst)) return out;
      if (o.instanceLabels && inst.label) out.push({ text: inst.label, size: 1, fill: c.text });
      if (sum) out.push({ text: sum, size: 1, fill: c.text });
      else if (!o.instanceLabels && inst.label) out.push({ text: inst.label, size: 1, fill: c.text });
      const pn = o.partNames ? partName(inst, setup) : undefined;
      if (pn) out.push({ text: pn, size: 1, fill: c.text });
      return out;
    },
    cableLabels: false,
    portLabels: 'named',
    portFontU: Math.max(PORT_LABEL_FONT, 0.8 * fontU),
  };
}

/** Tidy options for the compact publication layout, from the label sizes at the current scale. */
function compactTidy(setup: Setup, st: DiagramStyle, spread: number): Partial<TidyOptions> {
  const NODE = 44, g = st.gapU;
  const up5 = (v: number) => Math.ceil(v / 5) * 5;
  // Stage label: name + temperature (two lines) must fit inside the band (see layoutDiagram).
  const nameSize = st.stageNameSize * st.fontU, tempSize = 0.9 * st.fontU;
  const stageLabelH = LINE * (nameSize + tempSize) + 3 * g;
  // Line names: horizontal ones are part of the terminal's text block (labelWidth / labelHeight). Vertical ones
  // run upwards right of the terminal: room on the right, and above the box for the part longer than the box.
  // Tidy reserves room above only for terminals with a non-zero lineNameWidth, so 1 unit (within the box) is passed.
  const vName = (inst: Instance) => (st.lineNamesVertical && isTerminal(inst) && st.lineName(inst) ? st.fontU + 2 * g : 0);
  const longestName = Math.max(0, ...setup.components.filter(isTerminal).map((c) => textWidth(st.lineName(c) ?? '', st.fontU)));
  return {
    ...TIDY_COMPACT,
    // per element: the text block actually drawn right of the box (plus the spread that widens narrow figures)
    labelWidth: (inst) => { const lines = elementText(inst, st); return (lines.length ? g + blockWidth(lines, st.fontU) + g : 0) + vName(inst) + spread; },
    labelHeight: (inst) => { const lines = elementText(inst, st); return lines.length ? blockHeight(lines, st.fontU) + g : 0; },
    lineNameWidth: (inst) => (vName(inst) ? 1 : 0),
    lineNameHeight: Math.max(0, longestName + g - 44),
    colPitch: up5(NODE + 2 * g + spread),
    rowPitch: up5(Math.max(1.4 * NODE, NODE + 3 * g)),
    gap: g,
    stubGap: Math.max(2, g / 2),
    sideGap: Math.max(12, 2 * g),
    trackSpacing: Math.max(6, 2.5 * st.wireU),
    padTop: Math.max(8, 1.5 * g),
    padBottom: Math.max(8, 1.5 * g),
    minStageHeight: up5(Math.max(NODE + 2 * g, stageLabelH)),
  };
}

/** Publication symbols are never drawn smaller than this (mm, symbol box height); the text shrinks instead. */
const PUB_SYMBOL_FLOOR_MM = 1.2;
/** The requested symbol size counts as kept down to this fraction of it. */
const PUB_SYMBOL_TOLERANCE = 0.97;

/**
 * Publication figure. The symbol size (o.symbolMm, box height of a standard 44-unit symbol) is the target and the
 * maximum: a narrower drawing is spread (compact layout) or centred. If the drawing is too wide at that size the
 * compact layout first gives up label room (vertical line names, wrapped labels), and only then are the symbols
 * drawn smaller (reported in the warnings), down to PUB_SYMBOL_FLOOR_MM; the text size is kept unless the symbols
 * would fall below that floor.
 */
function renderPublication(setup: Setup, o: PublicationOptions): ExportResult {
  const W = o.widthMm > 0 && Number.isFinite(o.widthMm) ? o.widthMm : 183;
  const target = clamp(Number.isFinite(o.symbolMm) ? o.symbolMm : 5.5, PUB_SYMBOL_RANGE[0], PUB_SYMBOL_RANGE[1]);
  const sFloor = PUB_SYMBOL_FLOOR_MM / 44, sMax = target / 44, sMin = PUB_SYMBOL_TOLERANCE * sMax;
  const nCols = Math.max(1, new Set(setup.components.map((c) => c.line).filter(Boolean)).size);
  let s = Math.min(sMax, W / 1000);
  let src = setup, d: Diagram | undefined, st = publicationStyle(setup, o, s);
  let labelFactor = 1, spread = 0, vertical = false;
  // Text size in canvas units depends on the scale, which depends on the drawing's width including text:
  // iterate towards the fixed point. With the compact layout the column spacing follows the label widths;
  // a drawing narrower than W at the largest symbol size is spread out, one too wide at the smallest gets
  // less label room (labels may then overlap and are reported).
  for (let i = 0; i < 30; i++) {
    st = { ...publicationStyle(setup, o, s), lineNamesVertical: vertical };
    if (labelFactor < 1) st.labelWrapU = Math.max(widestWord(setup, st), labelFactor * labelExtents(setup, st).w);
    if (o.compact) src = tidySetup(setup, compactTidy(setup, st, spread));
    d = layoutDiagram(src, st);
    const bw = Math.max(1, d.bbox.x1 - d.bbox.x0);
    const fit = W / bw;
    if (o.compact && fit > sMax * 1.002 && nCols > 1 && i < 12) { spread += (W / sMax - bw) / nCols; s = sMax; continue; }
    if (o.compact && fit < sMin && !vertical) { vertical = true; s = sMin; continue; }
    if (o.compact && fit < sMin && labelFactor > 0.02) { labelFactor = labelFactor > 0.1 ? labelFactor * 0.7 : 0; s = sMin; continue; }
    const next = clamp(fit, sFloor, sMax);
    const done = Math.abs(next - s) / s < 2e-4;
    s = next;
    if (done) break;
  }
  d = d!;
  // Final scale from the final drawing: fills W exactly unless the symbols would exceed the maximum size.
  s = Math.min(sMax, W / Math.max(1, d.bbox.x1 - d.bbox.x0));
  const bw = d.bbox.x1 - d.bbox.x0, bh = d.bbox.y1 - d.bbox.y0;
  const offX = (W / s - bw) / 2; // > 0 only when the drawing is narrower than W at the largest scale
  const symMm = clamp(44 * s, 2.2, 4.4);
  const legend = o.legend ? publicationLegend(src, o, symMm, W, st.colours) : undefined;
  const legendGap = 2;
  const H = bh * s + (legend ? legendGap + legend.h : 0);
  const textPt = (st.fontU * s) / PT_MM;
  const warnings: string[] = [];
  if (d.overlaps) warnings.push(`${d.overlaps} element label${d.overlaps > 1 ? 's' : ''} overlap${d.overlaps > 1 ? '' : 's'} other elements, labels or wires.`);
  if (d.droppedPortNames) warnings.push(`${d.droppedPortNames} port name${d.droppedPortNames > 1 ? "s" : ""} left out: no room without overlapping other names or elements.`);
  if (textPt < o.fontPt * 0.98) warnings.push(`The text could not be kept at ${o.fontPt} pt; it is ${textPt.toFixed(1)} pt.`);
  if (s < sMin) warnings.push(`Symbols drawn at ${(44 * s).toFixed(1)} mm instead of ${target} mm: the drawing does not fit ${r(W)} mm otherwise.`);
  const el = (
    <svg xmlns="http://www.w3.org/2000/svg" width={`${r(W)}mm`} height={`${r(H)}mm`} viewBox={`0 0 ${r(W / s)} ${r(H / s)}`}
      fontFamily={FONT_FAMILY}>
      <title>{`${setup.name} — wiring diagram`}</title>
      <g id="diagram" transform={`translate(${r(offX - d.bbox.x0)} ${r(-d.bbox.y0)})`}>
        <DiagramSvg d={d} st={st} />
      </g>
      {legend && <g transform={`translate(0 ${r(bh)}) scale(${r6(1 / s)})`}>{legend.draw(0, legendGap)}</g>}
    </svg>
  );
  return { svg: finish(el), widthMm: r(W), heightMm: r(H), scale: s, textPt, overlaps: d.overlaps, warnings };
}

/** Detailed drawing text size in canvas units (≈ the editor's label size). */
const DETAIL_FONT_U = 11;
/** Smallest text actually drawn, canvas units (port names inside a symbol keep the canvas size PORT_LABEL_FONT;
 *  all other text is at least 0.9 × DETAIL_FONT_U). Text sizes do not depend on the scale. */
const smallestTextU = (d: Diagram) => Math.min(0.9 * DETAIL_FONT_U, ...d.texts.flatMap((t) => t.items.map((i) => i.size)));

function detailedStyle(setup: Setup, o: DetailedOptions, s: number, marks: Map<string, number>): DiagramStyle {
  const c = LAB;
  return {
    fontU: DETAIL_FONT_U,
    wireU: (o.wirePt * PT_MM) / s,
    busU: (2 * o.wirePt * PT_MM) / s,
    strokeScale: (o.symbolPt * PT_MM) / s / 1.5,
    slashU: 5,
    gapU: 5,
    padU: 4,
    stageMode: 'bands',
    stageLineU: (0.4 * PT_MM) / s,
    stageNameSize: 1.3,
    colours: c,
    tagColours: o.tagColours,
    cableColours: o.cableColours,
    lineName: (inst) => {
      const n = marks.get(inst.id);
      return inst.label ? (n !== undefined ? `${inst.label} [${n}]` : inst.label) : undefined;
    },
    elementLines: (inst) => {
      const out: TextLine[] = [];
      if (inst.label && !isTerminal(inst)) out.push({ text: inst.label, size: 1.05, fill: c.text });
      const sum = summary(inst, setup);
      if (sum) out.push({ text: sum, size: 0.95, fill: c.text2 });
      const pn = partName(inst, setup);
      if (pn) out.push({ text: pn, size: 0.9, fill: c.part });
      if (inst.serial) out.push({ text: `SN ${inst.serial}`, size: 0.9, fill: c.mute });
      const n = marks.get(inst.id);
      if (n !== undefined && !(isTerminal(inst) && inst.label)) {
        if (out.length) out[0] = { ...out[0], text: `${out[0].text} [${n}]` };
        else out.push({ text: `[${n}]`, size: 0.9, fill: c.mute });
      }
      return out;
    },
    cableLabels: o.cableLabels,
    portLabels: 'all',
    portFontU: 0.9 * DETAIL_FONT_U,
  };
}

interface Arrangement { paper: PaperName; orientation: 'portrait' | 'landscape'; mode: 'below' | 'right'; s: number; blocksH: number; colW: number }

/** Fill-page-height stretch: the drawing grows to at most this many times its own height. */
const FILL_MAX = 2.5;

function renderDetailed(original: Setup, o: DetailedOptions): ExportResult {
  const marks = o.notes ? noteMarks(original) : new Map<string, number>();
  // Compact layout: tidy a copy with column spacing sized to the labels (the setup itself is not changed).
  const setup = o.compact ? tidySetup(original, compactTidy(original, detailedStyle(original, o, 1, marks), 0)) : original;
  // Text and spacing are fixed in canvas units, so the layout does not depend on the scale (only stroke widths do).
  let st = detailedStyle(setup, o, 1, marks);
  let d = layoutDiagram(setup, st);
  const minU = smallestTextU(d);
  // Scale at which the smallest text is o.fontPt (the drawing is never drawn larger).
  const sMax = (o.fontPt * PT_MM) / minU;
  const dw = d.bbox.x1 - d.bbox.x0, dh = d.bbox.y1 - d.bbox.y0;

  const blocks: Block[] = [];
  const legend = o.legend ? detailedLegend(setup, o, st.colours) : undefined;
  if (legend) blocks.push(legend);
  const notes = o.notes ? notesBlock(setup, marks, o, st.colours) : undefined;
  if (notes) blocks.push(notes);
  if (o.bom) blocks.push(...bomBlock(setup, o, st.colours));
  blocks.push(titleBlock(setup, o, st.colours));
  const GAP = 6;

  /** Rows of blocks packed left → right within width w; returns total height and the rows. */
  const pack = (w: number) => {
    const rows: Block[][] = [[]];
    let x = 0;
    for (const b of blocks) {
      if (x > 0 && x + b.w > w) { rows.push([]); x = 0; }
      rows[rows.length - 1].push(b);
      x += b.w + GAP;
    }
    const h = rows.reduce((a, row) => a + Math.max(...row.map((b) => b.h)), 0) + GAP * (rows.length - 1);
    return { rows, h };
  };

  const candidates: Arrangement[] = [];
  const papers: PaperName[] = o.paper === 'auto' ? ['A4', 'A3'] : [o.paper];
  const orients: ('portrait' | 'landscape')[] = o.orientation === 'auto' ? ['portrait', 'landscape'] : [o.orientation];
  for (const paper of papers) {
    for (const orientation of orients) {
      const pw = orientation === 'portrait' ? PAPER_MM[paper].w : PAPER_MM[paper].h;
      const ph = orientation === 'portrait' ? PAPER_MM[paper].h : PAPER_MM[paper].w;
      const iw = pw - 2 * o.marginMm, ih = ph - 2 * o.marginMm;
      const below = pack(iw);
      if (below.h < ih - 20) {
        const s = Math.min(sMax, iw / dw, (ih - below.h - GAP) / dh);
        if (s > 0) candidates.push({ paper, orientation, mode: 'below', s, blocksH: below.h, colW: iw });
      }
      const colW = Math.max(...blocks.map((b) => b.w));
      const colH = blocks.reduce((a, b) => a + b.h, 0) + GAP * (blocks.length - 1);
      if (colH <= ih && colW < iw * 0.5) {
        const s = Math.min(sMax, (iw - colW - GAP) / dw, ih / dh);
        if (s > 0) candidates.push({ paper, orientation, mode: 'right', s, blocksH: colH, colW });
      }
    }
  }
  const warnings: string[] = [];
  const best = (paper: PaperName) => candidates.filter((a) => a.paper === paper).reduce<Arrangement | undefined>((b, a) => (!b || a.s > b.s + 1e-9 ? a : b), undefined);
  let pick: Arrangement | undefined;
  if (o.paper === 'auto') {
    // A4 if its smallest text is still comfortable, else A3 (the largest sheet offered).
    const a4 = best('A4');
    pick = a4 && (minU * a4.s) / PT_MM >= DETAILED_PREFERRED_PT * 0.999 ? a4 : best('A3') ?? a4;
  } else pick = best(o.paper);
  if (!pick) {
    // The tables alone do not fit: draw the diagram on top and let the tables run off the page.
    const paper: PaperName = o.paper === 'auto' ? 'A3' : o.paper;
    const orientation = o.orientation === 'landscape' ? 'landscape' : 'portrait';
    const pw = orientation === 'portrait' ? PAPER_MM[paper].w : PAPER_MM[paper].h;
    const ph = orientation === 'portrait' ? PAPER_MM[paper].h : PAPER_MM[paper].w;
    const iw = pw - 2 * o.marginMm, ih = ph - 2 * o.marginMm;
    pick = { paper, orientation, mode: 'below', s: Math.min(sMax, iw / dw, (ih * 0.6) / dh), blocksH: pack(iw).h, colW: iw };
    warnings.push('The legend and tables do not fit on the page together with the drawing; turn off notes or the parts table, or choose A3.');
  }
  const { paper, orientation, mode, s } = pick;
  const pw = orientation === 'portrait' ? PAPER_MM[paper].w : PAPER_MM[paper].h;
  const ph = orientation === 'portrait' ? PAPER_MM[paper].h : PAPER_MM[paper].w;
  const m = o.marginMm, iw = pw - 2 * m, ih = ph - 2 * m;
  st = detailedStyle(setup, o, s, marks);
  d = layoutDiagram(setup, st);
  // Fill the page height: a drawing limited by the page width leaves empty space below it. Widen the vertical gaps
  // between elements (symbols and text keep their size) until the drawing reaches the bottom of its area, at most
  // FILL_MAX × its own height.
  if (o.fillHeight) {
    const want = Math.min((mode === 'right' ? ih : ih - pick.blocksH - GAP) / s, dh * FILL_MAX);
    if (want > dh * 1.03) {
      let extra = want - dh;
      for (let i = 0; i < 3; i++) {
        const cand = stretchGaps(setup, extra);
        const dd = layoutDiagram(cand, st);
        const h = dd.bbox.y1 - dd.bbox.y0, w = dd.bbox.x1 - dd.bbox.x0;
        if (h > want * 1.005 || w > dw * 1.01) { extra -= h - want; continue; }
        d = dd;
        if (h > want * 0.995) break;
        extra += want - h;
      }
    }
  }
  const textPt = (minU * s) / PT_MM;
  if (textPt < DETAILED_MIN_PT) {
    warnings.push(`The drawing does not fit ${paper} at a readable scale: its smallest text would be ${textPt.toFixed(1)} pt (< ${DETAILED_MIN_PT} pt). ${paper === 'A4' ? 'Choose A3, t' : 'T'}urn off notes / the parts table, ${o.compact ? '' : 'turn on the compact layout, '}or use the publication preset.`);
  }
  if (d.overlaps) warnings.push(`${d.overlaps} element label${d.overlaps > 1 ? 's' : ''} overlap${d.overlaps > 1 ? '' : 's'} other elements, labels or wires; "Tidy layout" may help.`);
  if (d.droppedPortNames) warnings.push(`${d.droppedPortNames} port name${d.droppedPortNames > 1 ? "s" : ""} left out: no room without overlapping other names or elements.`);

  // Placement in mm: diagram top-left of the content area (centred horizontally in its area); blocks below or right.
  const areaW = mode === 'right' ? iw - pick.colW - GAP : iw;
  const dX = m + (areaW - dw * s) / 2, dY = m;
  const placed: ReactElement[] = [];
  if (mode === 'below') {
    const { rows } = pack(iw);
    const total = rows.reduce((a, row) => a + Math.max(...row.map((b) => b.h)), 0) + GAP * (rows.length - 1);
    let y = Math.max(dY + dh * s + GAP, ph - m - total);
    rows.forEach((row, i) => {
      const rh = Math.max(...row.map((b) => b.h));
      let x = m;
      row.forEach((b, k) => {
        // The title block goes to the right edge of the last row, as on a drawing sheet.
        const bx = i === rows.length - 1 && k === row.length - 1 && b.id === 'title' ? m + iw - b.w : x;
        placed.push(<g key={b.id}>{b.draw(bx, y + rh - b.h)}</g>);
        x += b.w + GAP;
      });
      y += rh + GAP;
    });
  } else {
    const x = m + iw - pick.colW;
    let y = m;
    blocks.forEach((b, k) => {
      const by = k === blocks.length - 1 && b.id === 'title' ? ph - m - b.h : y;
      placed.push(<g key={b.id}>{b.draw(x, by)}</g>);
      y += b.h + GAP;
    });
  }

  const el = (
    <svg xmlns="http://www.w3.org/2000/svg" width={`${pw}mm`} height={`${ph}mm`} viewBox={`0 0 ${r(pw / s)} ${r(ph / s)}`}
      fontFamily={FONT_FAMILY}>
      <title>{`${setup.name} — wiring diagram`}</title>
      <rect id="page" x={0} y={0} width={r(pw / s)} height={r(ph / s)} fill="#fff" />
      <g id="diagram" transform={`translate(${r(dX / s - d.bbox.x0)} ${r(dY / s - d.bbox.y0)})`}>
        <DiagramSvg d={d} st={st} />
      </g>
      <g id="sheet" transform={`scale(${r6(1 / s)})`}>{placed}</g>
    </svg>
  );
  return { svg: finish(el), widthMm: pw, heightMm: ph, scale: s, textPt, paper, orientation, overlaps: d.overlaps, warnings };
}

/**
 * Render a setup as SVG. `options.preset` selects the preset; missing options take the defaults in paper.ts.
 * Never mutates `setup`.
 */
export function renderSetupSvg(setup: Setup, options: Partial<ExportOptions> & { preset: ExportPreset }): ExportResult {
  const o = withDefaults(options);
  return o.preset === 'publication' ? renderPublication(setup, o) : renderDetailed(setup, o);
}

/** File name for an export: `<setup.id>-detailed.svg|pdf` or `<setup.id>-figure.svg|pdf`. */
export function exportFileName(setup: Setup, preset: ExportPreset, ext: 'svg' | 'pdf'): string {
  return `${setup.id}-${preset === 'detailed' ? 'detailed' : 'figure'}.${ext}`;
}
