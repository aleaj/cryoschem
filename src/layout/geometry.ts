/**
 * Canvas geometry of placed elements, derived from the Setup only (no React Flow state).
 * Node position = top-left corner of the placed symbol box; the box is nodeWidth() wide and nodeHeight() tall
 * (base box at least NODE_H × NODE_H, then rotated and scaled, see "rotation and scale" below).
 * Port handles sit at `offset` (default 0.5) along their side; `flip` swaps top/bottom, left/right unchanged;
 * then Instance.rotation turns the box clockwise and Instance.scale scales it.
 */
import { getSmoothStepPath, type Position } from '@xyflow/system';
import { portsOf, stageAt } from '../model/resolve';
import { terminatedPortIds } from '../model/terminations';
import { typeOf } from '../library/registry';
import type { Connection, Instance, PortDef, Setup } from '../model/types';
import { routeWires } from './route';

/** Minimum (and most common) node height and width. Use nodeHeight() for the height of a given node. */
export const NODE_H = 44;

/** Space per port slot on a crowded side. */
export const PORT_PITCH = 12;

/** Symbols drawn natively at any box size that put their port names inside the body (IC pin-name style). */
const LABELS_INSIDE = new Set(['device']);

const FLIPPED: Record<PortDef['side'], PortDef['side']> = { top: 'bottom', bottom: 'top', left: 'left', right: 'right' };

const count = (ports: PortDef[], side: PortDef['side']) => ports.filter((p) => p.side === side).length;

/**
 * Box size for a port list (pure; also used by the component-type editor preview):
 *   width  = max(44, (n + 1) · 12), n = most ports on the top or bottom side;
 *   height = max(44, (m + 1) · 12), m = most ports on the left or right side.
 * A `device` symbol with ports on both the left and the right side is at least 84 wide, so the port names
 * written inside the chip stay readable.
 */
export function nodeSize(ports: PortDef[], symbol?: string): { width: number; height: number } {
  const n = Math.max(count(ports, 'top'), count(ports, 'bottom'));
  const m = Math.max(count(ports, 'left'), count(ports, 'right'));
  let width = Math.max(NODE_H, (n + 1) * PORT_PITCH);
  if (symbol && LABELS_INSIDE.has(symbol) && count(ports, 'left') && count(ports, 'right')) width = Math.max(width, 7 * PORT_PITCH);
  return { width, height: Math.max(NODE_H, (m + 1) * PORT_PITCH) };
}

/** Symbol id drawn for an instance ('' for an unknown type; custom SVG symbols are not drawn natively). */
const symbolOf = (inst: Instance, setup: Setup) => {
  const t = typeOf(inst.type, setup);
  return t && !t.svg ? t.symbol : '';
};

// ── rotation and scale (Instance.rotation / Instance.scale) ──────────────
//
// The symbol is drawn natively in its *base* box (nodeSize: unrotated, unscaled). The placed box is the base box
// mirrored by `flip` (top ↔ bottom), then rotated clockwise by `rotation` about its centre, then scaled by `scale`;
// Instance.position is the top-left corner of the placed box. Everything else (port positions and sides, label
// placement, router, tidy, exporter) works on the placed box, so it never needs to know about the transform.

export type Rotation = 0 | 90 | 180 | 270;
export const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];
/** Range of Instance.scale offered by the editor. */
export const SCALE_MIN = 0.5;
export const SCALE_MAX = 3;

/** The instance's rotation (anything else than 90/180/270 counts as 0). */
export const rotationOf = (inst: Pick<Instance, 'rotation'>): Rotation =>
  inst.rotation === 90 || inst.rotation === 180 || inst.rotation === 270 ? inst.rotation : 0;
/** The instance's scale (1 unless a positive finite number). */
export const scaleOf = (inst: Pick<Instance, 'scale'>): number =>
  typeof inst.scale === 'number' && Number.isFinite(inst.scale) && inst.scale > 0 ? inst.scale : 1;
/** Add `delta` degrees (a multiple of 90) to a rotation. */
export const addRotation = (r: Rotation | undefined, delta: number): Rotation =>
  ((((r ?? 0) + delta) % 360 + 360) % 360) as Rotation;

/** Side after one clockwise quarter turn. */
const CW: Record<PortDef['side'], PortDef['side']> = { top: 'right', right: 'bottom', bottom: 'left', left: 'top' };

/** Size of the placed box for a base box w × h. */
export function placedSize(w: number, h: number, rotation: Rotation, scale: number): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: h * scale, height: w * scale } : { width: w * scale, height: h * scale };
}

/** Point (u, v) of the base box w × h (after flip) → the same point in the placed box (relative to its top-left). */
export function toPlaced(u: number, v: number, w: number, h: number, rotation: Rotation, scale: number): Pt {
  switch (rotation) {
    case 90: return { x: scale * (h - v), y: scale * u };
    case 180: return { x: scale * (w - u), y: scale * (h - v) };
    case 270: return { x: scale * v, y: scale * (w - u) };
    default: return { x: scale * u, y: scale * v };
  }
}

/**
 * SVG transform that maps the base box w × h (symbol coordinates, origin top-left) onto the placed box (origin
 * top-left): rotate clockwise about the centre, scale. '' when identity. Same mapping as toPlaced.
 */
export function placedTransform(w: number, h: number, rotation: Rotation, scale: number): string {
  if (!rotation && scale === 1) return '';
  const { width, height } = placedSize(w, h, rotation, scale);
  const n = (v: number) => Math.round(v * 1e4) / 1e4;
  return `translate(${n(width / 2)} ${n(height / 2)})${rotation ? ` rotate(${rotation})` : ''}${scale !== 1 ? ` scale(${n(scale)})` : ''} translate(${n(-w / 2)} ${n(-h / 2)})`;
}

/** Unrotated, unscaled box the symbol is drawn in (what nodeSize gives for the instance's ports). */
export function baseSize(inst: Instance, setup: Setup): { width: number; height: number } {
  return nodeSize(portsOf(inst, setup), symbolOf(inst, setup));
}

/**
 * The instance's ports in the frame of the placed box: `side` is the side drawn on (after flip and rotation),
 * `offset` the position along that side of the placed box (left → right, top → bottom). Ids and names unchanged.
 * Also returns the placed box size.
 */
export function placedPorts(inst: Instance, setup: Setup): { ports: PortDef[]; width: number; height: number } {
  const ports = portsOf(inst, setup);
  const { width: w, height: h } = nodeSize(ports, symbolOf(inst, setup));
  const rot = rotationOf(inst), s = scaleOf(inst);
  const { width, height } = placedSize(w, h, rot, s);
  if (!rot && s === 1 && !inst.flip && !inst.flipH) return { ports, width, height };
  const out = ports.map((p): PortDef => {
    // Flip swaps top/bottom and keeps the offset (the convention of the symbols); flipH swaps left/right and
    // mirrors the offset along top/bottom (o → 1 − o). Each clockwise quarter turn
    // maps top(o) → right(o), right(o) → bottom(1 − o), bottom(o) → left(o), left(o) → top(1 − o) (same as
    // toPlaced; computed on the fraction so an unrotated port keeps its exact offset). Scale keeps fractions.
    let side = inst.flip ? FLIPPED[p.side] : p.side;
    let offset = p.offset;
    if (inst.flipH) {
      if (side === 'left' || side === 'right') side = side === 'left' ? 'right' : 'left';
      else offset = 1 - (offset ?? 0.5);
    }
    for (let k = 0; k < rot / 90; k++) {
      if (side === 'right' || side === 'left') offset = 1 - (offset ?? 0.5);
      side = CW[side];
    }
    return { ...p, side, offset };
  });
  return { ports: out, width, height };
}

/**
 * The instance with a new rotation and/or scale, its box centre kept in place (position rounded to 0.1, like the
 * serialised form). Defaults are stored as absent (rotation 0, scale 1). Returns `inst` itself when nothing changes.
 */
export function transformInstance(inst: Instance, setup: Setup, t: { rotation?: Rotation; scale?: number }): Instance {
  const rot = t.rotation ?? rotationOf(inst);
  const sc = t.scale ?? scaleOf(inst);
  if (rot === rotationOf(inst) && sc === scaleOf(inst)) return inst;
  const { width: w, height: h } = baseSize(inst, setup);
  const a = placedSize(w, h, rotationOf(inst), scaleOf(inst)), b = placedSize(w, h, rot, sc);
  const r1 = (v: number) => Math.round(v * 10) / 10 + 0;
  const next: Instance = {
    ...inst,
    position: { x: r1(inst.position.x + (a.width - b.width) / 2), y: r1(inst.position.y + (a.height - b.height) / 2) },
    rotation: rot || undefined,
    scale: sc === 1 ? undefined : sc,
  };
  if (next.rotation === undefined) delete next.rotation;
  if (next.scale === undefined) delete next.scale;
  return next;
}

/**
 * Set an element's scale (clamped to SCALE_MIN..SCALE_MAX, rounded to 0.01) keeping one point of its placed box
 * fixed on the canvas: (fx, fy) are fractions of the box (0 = left / top, 1 = right / bottom); the opposite corner of a
 * dragged one. Idempotent for a given (k, fx, fy) as long as the anchor was not moved meanwhile. Returns `s` itself
 * when nothing changes.
 */
export function scaleAnchored(s: Setup, id: string, k: number, fx: number, fy: number): Setup {
  const kk = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(k * 100) / 100));
  const inst = s.components.find((c) => c.id === id);
  if (!inst || kk === scaleOf(inst)) return s;
  const { width: w, height: h } = baseSize(inst, s);
  const a = placedSize(w, h, rotationOf(inst), scaleOf(inst)), b = placedSize(w, h, rotationOf(inst), kk);
  const r1 = (v: number) => Math.round(v * 10) / 10 + 0;
  const next: Instance = {
    ...inst, scale: kk === 1 ? undefined : kk,
    position: { x: r1(inst.position.x + fx * (a.width - b.width)), y: r1(inst.position.y + fy * (a.height - b.height)) },
  };
  if (next.scale === undefined) delete next.scale;
  return { ...s, components: s.components.map((c) => (c === inst ? next : c)) };
}

/**
 * Scale factor for dragging a corner of a box (size w0 × h0 at scale k0): the anchor is the opposite corner, the
 * corner sits at (sx·w0, sy·h0) from it (sx, sy = ±1); `dx`, `dy` = pointer movement in canvas units. The pointer is
 * projected onto the box diagonal so the aspect ratio is kept. Snaps to multiples of `snap` when given.
 */
export function cornerDragScale(k0: number, w0: number, h0: number, sx: number, sy: number, dx: number, dy: number, snap?: number): number {
  const ux = sx * w0, uy = sy * h0;
  let k = k0 * ((dx + ux) * ux + (dy + uy) * uy) / (ux * ux + uy * uy);
  if (snap) k = Math.round(k / snap) * snap;
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, k));
}

/**
 * Rotate (by `delta` degrees, a multiple of 90) and/or re-scale (`scale`; 1 = reset) the given elements, each
 * about its own box centre. Layout only. Returns `s` itself when nothing changes.
 */
export function transformComponents(s: Setup, ids: ReadonlySet<string>, t: { delta?: number; scale?: number }): Setup {
  let changed = false;
  const components = s.components.map((c) => {
    if (!ids.has(c.id)) return c;
    const n = transformInstance(c, s, { rotation: t.delta ? addRotation(c.rotation, t.delta) : undefined, scale: t.scale });
    if (n !== c) changed = true;
    return n;
  });
  return changed ? { ...s, components } : s;
}

/**
 * Move the given elements by (dx, dy) canvas units (arrow keys); each takes the stage its centre is in afterwards, as
 * after a drag. Positions to 0.1 (tidy may leave sub-pixel positions). Returns `s` itself when nothing moves.
 */
export function moveComponents(s: Setup, ids: ReadonlySet<string>, dx: number, dy: number): Setup {
  if (!dx && !dy) return s;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  let changed = false;
  const components = s.components.map((c) => {
    if (!ids.has(c.id)) return c;
    changed = true;
    const position = { x: r1(c.position.x + dx), y: r1(c.position.y + dy) };
    return { ...c, position, stage: stageAt(position.y + nodeHeight(c, s) / 2, s) };
  });
  return changed ? { ...s, components } : s;
}

/** Width of the placed box (base box after rotation and scale; base: see nodeSize). */
export function nodeWidth(inst: Instance, setup: Setup): number {
  const { width: w, height: h } = baseSize(inst, setup);
  return placedSize(w, h, rotationOf(inst), scaleOf(inst)).width;
}

/** Height of the placed box (base box after rotation and scale; base: see nodeSize). */
export function nodeHeight(inst: Instance, setup: Setup): number {
  const { width: w, height: h } = baseSize(inst, setup);
  return placedSize(w, h, rotationOf(inst), scaleOf(inst)).height;
}

/** Placed box of an element (after rotation and scale), canvas coordinates. */
export function nodeBox(inst: Instance, setup: Setup): { x: number; y: number; width: number; height: number } {
  const { width: w, height: h } = baseSize(inst, setup);
  const { width, height } = placedSize(w, h, rotationOf(inst), scaleOf(inst));
  return { x: inst.position.x, y: inst.position.y, width, height };
}

/** Absolute canvas coordinates of a port centre, and the side it is drawn on (after flip, rotation and scale). */
export function portPosition(
  inst: Instance, portId: string, setup: Setup,
): { x: number; y: number; side: PortDef['side'] } | undefined {
  const { ports, width: w, height: h } = placedPorts(inst, setup);
  const port = ports.find((p) => p.id === portId);
  if (!port) return undefined;
  const side = port.side;
  const off = port.offset ?? 0.5;
  const { x, y } = inst.position;
  switch (side) {
    case 'top': return { x: x + off * w, y, side };
    case 'bottom': return { x: x + off * w, y: y + h, side };
    case 'left': return { x, y: y + off * h, side };
    case 'right': return { x: x + w, y: y + off * h, side };
  }
}

// ── 50 Ω terminations on ports (Instance.terminatedPorts) ─────────────────

/**
 * Termination glyph drawn at a terminated port, pointing outward from the box (canvas units at scale 1): a lead of
 * `lead`, then a filled cap `cap` long and 2 · `half` wide (the `termination` symbol in small). Scaled with the element.
 * Canvas (editor/nodes.tsx) and exporter (render/exportSvg.tsx) both draw it from terminationGlyphs with
 * symbols/Symbol.tsx TerminationMark; the router and the label placement treat it as part of the element.
 */
export const TERM_GLYPH = { lead: 3.5, cap: 8, half: 3 } as const;

/** A termination glyph: the port centre (x, y) relative to the placed box's top-left, the side it points out of, scale k. */
export interface TerminationGlyph { port: string; side: PortDef['side']; x: number; y: number; k: number }

/** Length of a termination glyph outward from its port, at scale k. */
export const termLength = (k = 1) => (TERM_GLYPH.lead + TERM_GLYPH.cap) * k;

/** Termination glyphs of an instance (ports with a termination in effect, model/terminations.ts), placed frame. */
export function terminationGlyphs(inst: Instance, setup: Setup): TerminationGlyph[] {
  const on = terminatedPortIds(inst, setup);
  if (!on.size) return [];
  const { ports, width: w, height: h } = placedPorts(inst, setup);
  const k = scaleOf(inst);
  return ports.filter((p) => on.has(p.id)).map((p) => {
    const o = p.offset ?? 0.5;
    const x = p.side === 'left' ? 0 : p.side === 'right' ? w : o * w;
    const y = p.side === 'top' ? 0 : p.side === 'bottom' ? h : o * h;
    return { port: p.id, side: p.side, x, y, k };
  });
}

/**
 * Rectangle covered by a glyph, relative to the same origin as the glyph's (x, y); `beyond` extends it outward past
 * the tip (e.g. over the port name written there, see portLabelLayout).
 */
export function terminationRect(g: TerminationGlyph, beyond = 0): { x0: number; y0: number; x1: number; y1: number } {
  const len = termLength(g.k) + beyond, hw = TERM_GLYPH.half * g.k;
  switch (g.side) {
    case 'top': return { x0: g.x - hw, x1: g.x + hw, y0: g.y - len, y1: g.y };
    case 'bottom': return { x0: g.x - hw, x1: g.x + hw, y0: g.y, y1: g.y + len };
    case 'left': return { x0: g.x - len, x1: g.x, y0: g.y - hw, y1: g.y + hw };
    case 'right': return { x0: g.x, x1: g.x + len, y0: g.y - hw, y1: g.y + hw };
  }
}

/** Rectangles of the instance's termination glyphs, absolute canvas coordinates (`beyond`: see terminationRect). */
export function terminationRects(inst: Instance, setup: Setup, beyond = 0): { x0: number; y0: number; x1: number; y1: number }[] {
  return terminationGlyphs(inst, setup).map((g) => {
    const r = terminationRect(g, beyond);
    return { x0: r.x0 + inst.position.x, x1: r.x1 + inst.position.x, y0: r.y0 + inst.position.y, y1: r.y1 + inst.position.y };
  });
}

/** How far termination glyphs reach beyond the placed box on one side (0 when there are none). */
export const terminationReach = (glyphs: TerminationGlyph[], side: PortDef['side']) =>
  Math.max(0, ...glyphs.filter((g) => g.side === side).map((g) => termLength(g.k)));

// ── port names ────────────────────────────────────────────────────────────

/** Font size (canvas units) of port names. */
export const PORT_LABEL_FONT = 7;
/** Rough advance width of one character at PORT_LABEL_FONT (no text measurement in a pure module). */
const CHAR_W = 0.58 * PORT_LABEL_FONT;

/** Estimated width of a port name at PORT_LABEL_FONT. */
export const estLabelWidth = (text: string) => text.length * CHAR_W;

/**
 * Where to write one port name, relative to the node's top-left corner.
 * (x, y) is the anchor on the text's centre line: draw with text-anchor = `anchor`, rotated by `rotate`
 * degrees about (x, y), and dy = 0.35em (≈ vertical centring that also works in PDF converters).
 * rotate 90 reads downwards, -90 upwards. `text` may be shortened with "…" to fit; `full` is the whole name.
 */
export interface PortLabelPlacement {
  port: string;
  side: PortDef['side'];
  text: string;
  full: string;
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  rotate: 0 | 90 | -90;
  /** True when written inside the body (device symbol), false when outside next to the lead. */
  inside: boolean;
}

function fit(text: string, maxLen: number): string {
  if (estLabelWidth(text) <= maxLen) return text;
  const n = Math.max(1, Math.floor(maxLen / CHAR_W) - 1);
  return text.length <= n ? text : `${text.slice(0, n)}…`;
}

/**
 * Port names of an instance and where to draw them (canvas and exporter use the same placement).
 * Shown: every port with a name (type label or Instance.portLabels), and on elements with more than three
 * ports every port (its id when it has no name).
 *
 * Device symbol: inside the chip, next to its bond pad (horizontal; rotated along the lead when a top/bottom
 * name is wider than the port pitch). Other symbols: outside, beside the lead (not on it), so a wire leaving
 * the port never runs through the text; top/bottom names are rotated along the lead when the side is crowded.
 * Left/right names outside sit above the wire.
 */
export function portLabelLayout(inst: Instance, setup: Setup): PortLabelPlacement[] {
  // Placed frame (after flip, rotation, scale): names stay upright, beside the leads where they are drawn.
  const { ports, width: W, height: H } = placedPorts(inst, setup);
  const symbol = symbolOf(inst, setup);
  const inside = LABELS_INSIDE.has(symbol);
  const sideOf = (p: PortDef) => p.side;
  const k = scaleOf(inst);
  const has = (s: PortDef['side']) => ports.some((p) => sideOf(p) === s);
  const along = (p: PortDef) => {
    const s = sideOf(p), o = p.offset ?? 0.5;
    return s === 'top' || s === 'bottom' ? o * W : o * H;
  };
  // Distance to the nearest port on the same side (both directions, towards the right / below, and towards the
  // left / above), and the port that follows (right / below).
  const gaps = (p: PortDef) => {
    const a = along(p);
    const others = ports.filter((q) => q !== p && sideOf(q) === sideOf(p));
    const near = Math.min(Infinity, ...others.map((q) => Math.abs(along(q) - a)));
    const after = Math.min(Infinity, ...others.filter((q) => along(q) > a + 1e-9).map((q) => along(q) - a));
    const before = Math.min(Infinity, ...others.filter((q) => along(q) < a - 1e-9).map((q) => a - along(q)));
    const next = others.find((q) => Math.abs(along(q) - a - after) < 1e-9);
    return { near, after, before, next };
  };
  const FS = PORT_LABEL_FONT;
  const PAD_END = 19.5 * k;                  // inside: just past the bond pad (see the device symbol), scaled with it
  const OUT = 60;                            // outside: longest name drawn horizontally
  const OUT_ROT = 30;                        // outside: longest name drawn along a lead
  const inset = (s: PortDef['side']) => (has(s) ? 10 : s === 'top' || s === 'bottom' ? 4 : 3);
  const show = ports.length > 3;
  const shown = ports.filter((p) => p.label || show);
  const full = (p: PortDef) => p.label ?? p.id;
  // Names of top/bottom ports go inside only when the chip has no left/right ports (whose names fill the
  // inside); otherwise they are written outside beside the lead, like on other symbols.
  const inV = inside && !has('left') && !has('right');
  // Horizontal room of a top/bottom name: inside, centred between the neighbours; outside, up to the next lead.
  const room = (p: PortDef) => {
    const { near, after } = gaps(p);
    return inV ? Math.min(near, W - 8) - 2 : after - 4;
  };
  const halfW = has('left') && has('right'), halfH = has('top') && has('bottom');
  // Length available to a name written along the lead (rotated).
  const along_ = (s: PortDef['side']) => (inV
    ? (halfH ? H / 2 : H - inset(s === 'top' ? 'bottom' : 'top')) - PAD_END - 2
    : OUT_ROT);
  // A top or bottom side is written rotated (along the leads) when one of its names does not fit across and
  // the rotated text has more room than the tightest horizontal slot (else horizontal, shortened with "…").
  const rotated = (s: 'top' | 'bottom') => {
    const ps = shown.filter((p) => sideOf(p) === s);
    if (!ps.some((p) => estLabelWidth(full(p)) > room(p))) return false;
    return along_(s) > Math.min(...ps.map(room));
  };
  const rot = { top: rotated('top'), bottom: rotated('bottom') };
  // A name written outside at a terminated port goes past the termination glyph (below).
  const terminated = terminatedPortIds(inst, setup);
  const out: PortLabelPlacement[] = [];
  for (const p of shown) {
    const side = sideOf(p);
    const a = along(p);
    const ins = side === 'left' || side === 'right' ? inside : inV;
    const put = (x: number, y: number, anchor: PortLabelPlacement['anchor'], rotate: PortLabelPlacement['rotate'], maxLen: number) =>
      out.push({ port: p.id, side, text: fit(full(p), maxLen), full: full(p), x: round(x), y: round(y), anchor, rotate, inside: ins });
    if (ins) {
      switch (side) {
        case 'left': put(PAD_END, a, 'start', 0, (halfW ? W / 2 : W - inset('right')) - PAD_END - 2); break;
        case 'right': put(W - PAD_END, a, 'end', 0, (halfW ? W / 2 : W - inset('left')) - PAD_END - 2); break;
        case 'top':
          if (!rot.top) put(a, PAD_END + FS / 2, 'middle', 0, room(p));
          else put(a, PAD_END, 'start', 90, along_('top'));
          break;
        case 'bottom':
          if (!rot.bottom) put(a, H - PAD_END - FS / 2, 'middle', 0, room(p));
          else put(a, H - PAD_END, 'start', -90, along_('bottom'));
          break;
      }
    } else if (terminated.has(p.id)) {
      // Terminated port (no wire): the name goes past the tip of the termination glyph, on the port's axis; across
      // a top / bottom side it may be as wide as the gap to the nearest port on that side allows (centred).
      const tip = termLength(k) + 2;
      const across = Math.min(OUT, 2 * gaps(p).near - 4);
      switch (side) {
        case 'left': put(-tip, a, 'end', 0, OUT); break;
        case 'right': put(W + tip, a, 'start', 0, OUT); break;
        case 'top':
          if (!rot.top) put(a, -tip - FS / 2, 'middle', 0, across);
          else put(a, -tip, 'start', -90, OUT_ROT);
          break;
        case 'bottom':
          if (!rot.bottom) put(a, H + tip + FS / 2, 'middle', 0, across);
          else put(a, H + tip, 'start', 90, OUT_ROT);
          break;
      }
    } else {
      // A top / bottom name goes right of its lead, or left of it when the next port to the right carries a
      // termination glyph (the name would run into it) and the left is free (no port within the name's width).
      const beside = (y: number) => {
        const { before, next } = gaps(p);
        const glyphNext = !!next && terminated.has(next.id);
        if (glyphNext && before - 4 >= Math.min(OUT, estLabelWidth(full(p)))) put(a - 2, y, 'end', 0, Math.min(OUT, before - 4));
        else put(a + 2, y, 'start', 0, Math.min(OUT, room(p) - (glyphNext ? TERM_GLYPH.half * k : 0)));
      };
      switch (side) {
        case 'left': put(-2.5, a - 4, 'end', 0, OUT); break;
        case 'right': put(W + 2.5, a - 4, 'start', 0, OUT); break;
        case 'top':
          if (!rot.top) beside(-2 - FS / 2);
          else put(a + 2 + FS / 2, -2, 'start', -90, OUT_ROT);
          break;
        case 'bottom':
          if (!rot.bottom) beside(H + 2 + FS / 2);
          else put(a + 2 + FS / 2, H + 2, 'start', 90, OUT_ROT);
          break;
      }
    }
  }
  return out;
}

const round = (v: number) => Math.round(v * 100) / 100;

// ── wire routes ───────────────────────────────────────────────────────────

export interface Pt { x: number; y: number }
type PortPt = Pt & { side: PortDef['side'] };

/** Stub length React Flow's smoothstep edge uses before it turns (its default `offset`). */
const STEP = 20;
/** Corner radius the editor's wire edge passes to getSmoothStepPath (src/editor/WireEdge.tsx). */
const WIRE_RADIUS = 4;

/**
 * Route of a wire from `source` (Connection.from) to `target` (Connection.to) as drawn by the editor:
 * React Flow's own getSmoothStepPath with the editor's arguments, its SVG path read back as a polyline
 * (M/L points plus both points of each Q corner; the Q control point is the square corner, so the
 * polyline is never inside the drawn curve's convex side). Falls back to approxRoute if parsing fails.
 */
export function routeBetween(source: PortPt, target: PortPt): Pt[] {
  try {
    const [d] = getSmoothStepPath({
      sourceX: source.x, sourceY: source.y, sourcePosition: source.side as Position,
      targetX: target.x, targetY: target.y, targetPosition: target.side as Position,
      borderRadius: WIRE_RADIUS,
    });
    const pts = parsePathPoints(d);
    if (pts.length >= 2) return pts;
  } catch { /* fall through to the approximation */ }
  return approxRoute(source, target);
}

/** Vertices of an SVG path made of M, L and Q commands (absolute coordinates only). */
function parsePathPoints(d: string): Pt[] {
  if (/[^MLQ0-9eE.,\s+-]/.test(d)) throw new Error(`unexpected path command in "${d}"`);
  const nums = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
  if (nums.length % 2 || nums.some((n) => !Number.isFinite(n))) throw new Error(`cannot parse path "${d}"`);
  const pts: Pt[] = [];
  for (let i = 0; i < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
  return pts;
}

/**
 * Fallback only: orthogonal polyline approximating smoothstep between two port centres. Symmetric in a/b.
 * Known to differ from React Flow where it detours (e.g. bottom → left port with the source to the right).
 */
export function approxRoute(a: PortPt, b: PortPt): Pt[] {
  const vert = (s: PortPt['side']) => s === 'top' || s === 'bottom';
  // bottom → top: one vertical, or a jog at mid-height; upwards: out of both ports and round.
  if ((a.side === 'bottom' && b.side === 'top') || (a.side === 'top' && b.side === 'bottom')) {
    const [u, l] = a.side === 'bottom' ? [a, b] : [b, a];
    if (u.y <= l.y) {
      if (u.x === l.x) return [u, l];
      const my = (u.y + l.y) / 2;
      return [u, { x: u.x, y: my }, { x: l.x, y: my }, l];
    }
    const mx = (u.x + l.x) / 2;
    return [u, { x: u.x, y: u.y + STEP }, { x: mx, y: u.y + STEP }, { x: mx, y: l.y - STEP }, { x: l.x, y: l.y - STEP }, l];
  }
  // top → top / bottom → bottom: out of both ports to a common level beyond the outer one, across.
  if (a.side === b.side && vert(a.side)) {
    const y = a.side === 'top' ? Math.min(a.y, b.y) - STEP : Math.max(a.y, b.y) + STEP;
    return [a, { x: a.x, y }, { x: b.x, y }, b];
  }
  // top/bottom ↔ left/right: vertical to the side port's height, then horizontal into it.
  if (vert(a.side) !== vert(b.side)) {
    const [v, h] = vert(a.side) ? [a, b] : [b, a];
    const towards = v.side === 'bottom' ? h.y >= v.y : h.y <= v.y;
    if (towards) return [v, { x: v.x, y: h.y }, h];
    const vy = v.y + (v.side === 'bottom' ? STEP : -STEP);
    const hx = h.x + (h.side === 'right' ? STEP : -STEP);
    return [v, { x: v.x, y: vy }, { x: hx, y: vy }, { x: hx, y: h.y }, h];
  }
  // left/right ↔ left/right: horizontal to mid-x, vertical, horizontal.
  const mx = (a.x + b.x) / 2;
  return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b];
}

/** Routes of setups seen recently (the router is deterministic; setups are treated as immutable). */
const routeCache = new WeakMap<Setup, Map<string, Pt[]>>();
function routesOf(setup: Setup): Map<string, Pt[]> {
  let m = routeCache.get(setup);
  if (!m) { m = routeWires(setup); routeCache.set(setup, m); }
  return m;
}

/**
 * Route of a connection as drawn by the canvas and the exporter: the orthogonal router (layout/route.ts), from
 * the Connection.from port to the Connection.to port. Undefined if an end is missing.
 * Results are cached per Setup object: do not mutate a setup after routing it.
 */
export function wireRoute(conn: Connection, setup: Setup): Pt[] | undefined {
  const r = routesOf(setup).get(conn.id);
  if (r || setup.connections.includes(conn)) return r;
  // A connection that is not part of the setup: route it on its own.
  return routeWires({ ...setup, connections: [conn] }).get(conn.id);
}

/** React Flow's smoothstep route of a connection (the editor's fallback while a node is being dragged). */
export function smoothstepRoute(conn: Connection, setup: Setup): Pt[] | undefined {
  const a = setup.components.find((c) => c.id === conn.from.component);
  const b = setup.components.find((c) => c.id === conn.to.component);
  const pa = a && portPosition(a, conn.from.port, setup), pb = b && portPosition(b, conn.to.port, setup);
  return pa && pb ? routeBetween(pa, pb) : undefined;
}

/** Does the polyline pass through the box grown by `clearance` on every side? */
export function routeHitsBox(route: Pt[], box: { x: number; y: number; width: number; height: number }, clearance: number): boolean {
  const x0 = box.x - clearance, x1 = box.x + box.width + clearance, y0 = box.y - clearance, y1 = box.y + box.height + clearance;
  for (let i = 0; i + 1 < route.length; i++) {
    const p = route[i], q = route[i + 1];
    const sx0 = Math.min(p.x, q.x), sx1 = Math.max(p.x, q.x), sy0 = Math.min(p.y, q.y), sy1 = Math.max(p.y, q.y);
    if (sx0 < x1 && sx1 > x0 && sy0 < y1 && sy1 > y0) return true;
  }
  return false;
}

/**
 * Every (node, wire) pair where a wire runs through a node box (grown by `clearance`) it is not attached to.
 * Default: the wires as drawn (wireRoute, the orthogonal router). Pass `route = smoothstepRoute` for React Flow's
 * plain smoothstep paths (useful to a layout that wants wires to be straight, not merely routed around boxes).
 */
export function wiresThroughNodes(
  setup: Setup, clearance = 4, route: (conn: Connection, setup: Setup) => Pt[] | undefined = wireRoute,
): { node: string; wire: string }[] {
  const out: { node: string; wire: string }[] = [];
  const boxes = setup.components.map((c) => ({ id: c.id, box: nodeBox(c, setup) }));
  for (const w of setup.connections) {
    const r = route(w, setup);
    if (!r) continue;
    for (const { id, box } of boxes) {
      if (id !== w.from.component && id !== w.to.component && routeHitsBox(r, box, clearance)) out.push({ node: id, wire: w.id });
    }
  }
  return out;
}
