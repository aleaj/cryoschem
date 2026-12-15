/**
 * Estimated extents of the text drawn around an element in the editor (src/editor/nodes.tsx + styles.css):
 * the element label right of the box (title / summary / part / serial) and the port names written outside
 * the box (geometry.portLabelLayout). Pure; used by the tidy layout to reserve room and by layoutMetrics to
 * check for overlaps. Widths use Helvetica advance widths (render/text.ts); the editor's UI font differs a
 * little, so these are estimates.
 */
import { partName, summary } from '../model/resolve';
import type { Instance, Setup } from '../model/types';
import { textWidth } from '../render/text';
import { estLabelWidth, nodeBox, PORT_LABEL_FONT, portLabelLayout, terminationGlyphs, terminationReach } from './geometry';

/** Editor label: `.clabel` (left: box right + 6 px, max-width 112 px, line-height 1.25). */
const EDITOR_GAP = 6;
const EDITOR_MAX_W = 112;
const LINE_H = 1.25;
/** Bold text is roughly this much wider than the regular AFM widths. */
const BOLD = 1.06;

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** Text lines of the editor label: [text, font px, bold]. */
function editorLines(inst: Instance, setup: Setup): [string, number, boolean][] {
  const out: [string, number, boolean][] = [];
  if (inst.label) out.push([inst.label, 12, true]);
  const sum = summary(inst, setup);
  if (sum) out.push([sum, 10.5, false]);
  const pn = partName(inst, setup);
  if (pn) out.push([pn, 10, false]);
  if (inst.serial) out.push([`SN ${inst.serial}`, 10, false]);
  return out;
}

/** Size of the editor's element label (0 × 0 when it has no text). */
export function editorLabelSize(inst: Instance, setup: Setup): { width: number; height: number } {
  const lines = editorLines(inst, setup);
  if (!lines.length) return { width: 0, height: 0 };
  const w = Math.max(...lines.map(([t, fs, b]) => textWidth(t, fs) * (b ? BOLD : 1)));
  return { width: Math.min(EDITOR_MAX_W, w), height: lines.reduce((h, [, fs]) => h + LINE_H * fs, 0) };
}

/** Room the editor label needs right of the box: gap + text width (0 without text). */
export function editorLabelRoom(inst: Instance, setup: Setup): number {
  const { width } = editorLabelSize(inst, setup);
  return width ? EDITOR_GAP + width + 2 : 0;
}

/** Height of the editor label (0 without text). */
export function editorLabelHeight(inst: Instance, setup: Setup): number {
  return editorLabelSize(inst, setup).height;
}

/**
 * Width of the port names written outside on the right side, or of the 50 Ω termination glyphs there if wider; the
 * editor moves the element label right by this.
 */
export function rightPortTextWidth(inst: Instance, setup: Setup): number {
  const term = terminationReach(terminationGlyphs(inst, setup), 'right');
  const W = nodeBox(inst, setup).width;
  // A name starts 2.5 right of the box, or past a termination glyph (geometry.portLabelLayout).
  return Math.max(term ? term + 2 : 0, ...portLabelLayout(inst, setup)
    .filter((l) => !l.inside && l.side === 'right' && !l.rotate).map((l) => l.x - W + estLabelWidth(l.text) + 0.5));
}

/** Rectangles of the port names written outside the box, absolute canvas coordinates. */
export function outsidePortLabelRects(inst: Instance, setup: Setup): Rect[] {
  const { x: bx, y: by } = inst.position;
  const fs = PORT_LABEL_FONT;
  return portLabelLayout(inst, setup).filter((l) => !l.inside).map((l) => {
    const w = estLabelWidth(l.text), x = bx + l.x, y = by + l.y;
    const a0 = l.anchor === 'start' ? 0 : l.anchor === 'end' ? -w : -w / 2;
    if (l.rotate === 0) return { x0: x + a0, x1: x + a0 + w, y0: y - fs / 2, y1: y + fs / 2 };
    if (l.rotate === 90) return { x0: x - fs / 2, x1: x + fs / 2, y0: y + a0, y1: y + a0 + w };
    return { x0: x - fs / 2, x1: x + fs / 2, y0: y - a0 - w, y1: y - a0 };
  });
}

/** Rectangle of the editor element label (undefined when it has no text). */
export function editorLabelRect(inst: Instance, setup: Setup): Rect | undefined {
  const { width, height } = editorLabelSize(inst, setup);
  if (!width) return undefined;
  const b = nodeBox(inst, setup);
  const x0 = b.x + b.width + EDITOR_GAP + rightPortTextWidth(inst, setup);
  const cy = b.y + b.height / 2;
  return { x0, x1: x0 + width, y0: cy - height / 2, y1: cy + height / 2 };
}
