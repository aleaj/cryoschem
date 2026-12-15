/**
 * Quality measures of a placed setup (pure): overlapping boxes / labels, wire crossings, wires drawn on top of
 * each other, wires through boxes. Used by tests and to compare tidy-layout versions. Wire routes default to
 * the editor's smoothstep route (geometry.wireRoute); pass `routes` (e.g. from the orthogonal router) to
 * measure those instead.
 */
import type { Setup } from '../model/types';
import { nodeBox, routeHitsBox, wireRoute, type Pt } from './geometry';
import { editorLabelRect, outsidePortLabelRects, type Rect } from './labelBoxes';

export interface LayoutReport {
  /** Pairs of element boxes that overlap. */
  boxOverlaps: string[];
  /** Text (element label or outside port name) over another element's box or text: "a:label / b:box". */
  labelOverlaps: string[];
  /** Proper crossings between two different wires (each crossing point counted once per segment pair). */
  crossings: number;
  /** Pairs of different wires that run along each other on the same line for more than 1 unit. */
  collinear: number;
  /** (wire, element) pairs where a wire runs through an element box it is not attached to. */
  wiresThroughBoxes: string[];
}

const hit = (a: Rect, b: Rect) => a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.y0 < b.y1 - 1e-6 && b.y0 < a.y1 - 1e-6;

export function allRoutes(setup: Setup): Map<string, Pt[]> {
  const m = new Map<string, Pt[]>();
  for (const w of setup.connections) { const r = wireRoute(w, setup); if (r) m.set(w.id, r); }
  return m;
}

/** Segments of a polyline without zero-length pieces. */
function segments(pts: Pt[]): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i];
    if (Math.abs(p.x - q.x) > 1e-6 || Math.abs(p.y - q.y) > 1e-6) out.push([p, q]);
  }
  return out;
}

const orient = (a: Pt, b: Pt, c: Pt) => {
  const v = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return Math.abs(v) < 1e-6 ? 0 : Math.sign(v);
};

/** Strict crossing: the segments intersect at one point interior to both. */
function properCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** Length along which two collinear segments overlap (0 if not collinear). */
function collinearOverlap(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (orient(a, b, c) !== 0 || orient(a, b, d) !== 0) return 0;
  const horiz = Math.abs(a.y - b.y) < 1e-6;
  const [p0, p1] = horiz ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  const [q0, q1] = horiz ? [Math.min(c.x, d.x), Math.max(c.x, d.x)] : [Math.min(c.y, d.y), Math.max(c.y, d.y)];
  return Math.min(p1, q1) - Math.max(p0, q0);
}

/** Crossings and collinear overlaps among the given routes (optionally only among `ids`). */
export function wireConflicts(routes: Map<string, Pt[]>, ids?: Iterable<string>): { crossings: number; collinear: number } {
  const keys = [...(ids ?? routes.keys())].filter((k) => routes.has(k)).sort();
  const segs = keys.map((k) => segments(routes.get(k)!));
  let crossings = 0, collinear = 0;
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      let along = false;
      for (const [a, b] of segs[i]) for (const [c, d] of segs[j]) {
        if (properCross(a, b, c, d)) crossings++;
        else if (collinearOverlap(a, b, c, d) > 1) along = true;
      }
      if (along) collinear++;
    }
  }
  return { crossings, collinear };
}

export interface OverlapReport {
  /** Total length along which two different wires run on top of each other (summed over wire pairs). */
  length: number;
  /** Wire pairs with any overlap, longest first: [a, b, length] with a < b. */
  pairs: [string, string, number][];
}

/**
 * Wires drawn on top of each other: summed length of parallel segments of different wires whose centre lines are
 * at most `sep` apart (0.05 = the same line at the router's 0.1 rounding; a larger `sep` also counts tracks too
 * close to tell apart) and whose spans overlap by more than `tol`. Crossings at a point count nothing.
 */
export function wireOverlap(routes: Map<string, Pt[]>, sep = 0.05, tol = 0.05): OverlapReport {
  type S = { id: string; h: boolean; c: number; lo: number; hi: number };
  const segs: S[] = [];
  for (const [id, pts] of routes) {
    for (const [p, q] of segments(pts)) {
      if (Math.abs(p.y - q.y) < 1e-6) segs.push({ id, h: true, c: p.y, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) });
      else if (Math.abs(p.x - q.x) < 1e-6) segs.push({ id, h: false, c: p.x, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) });
    }
  }
  segs.sort((s, t) => Number(s.h) - Number(t.h) || s.c - t.c);
  const byPair = new Map<string, number>();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    for (let j = i + 1; j < segs.length && segs[j].h === s.h && segs[j].c - s.c <= sep + 1e-9; j++) {
      const t = segs[j];
      if (t.id === s.id) continue;
      const len = Math.min(s.hi, t.hi) - Math.max(s.lo, t.lo);
      if (len <= tol) continue;
      const key = s.id < t.id ? `${s.id}\u0000${t.id}` : `${t.id}\u0000${s.id}`;
      byPair.set(key, (byPair.get(key) ?? 0) + len);
    }
  }
  const pairs = [...byPair].map(([k, l]) => { const [a, b] = k.split('\u0000'); return [a, b, l] as [string, string, number]; })
    .sort((p, q) => q[2] - p[2] || (p[0] + p[1] < q[0] + q[1] ? -1 : 1));
  return { length: pairs.reduce((a, p) => a + p[2], 0), pairs };
}

export function layoutReport(setup: Setup, opts: { routes?: Map<string, Pt[]>; clearance?: number } = {}): LayoutReport {
  const routes = opts.routes ?? allRoutes(setup);
  const clearance = opts.clearance ?? 2;
  const items = setup.components.map((c) => {
    const b = nodeBox(c, setup);
    const box: Rect = { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height };
    const label = editorLabelRect(c, setup);
    return { id: c.id, b, box, texts: [...(label ? [{ k: 'label', r: label }] : []), ...outsidePortLabelRects(c, setup).map((r) => ({ k: 'port', r }))] };
  });
  const boxOverlaps: string[] = [], labelOverlaps: string[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const a = items[i], b = items[j];
      if (i < j && hit(a.box, b.box)) boxOverlaps.push(`${a.id} / ${b.id}`);
      for (const t of a.texts) {
        if (hit(t.r, b.box)) labelOverlaps.push(`${a.id}:${t.k} / ${b.id}:box`);
        if (i < j) for (const u of b.texts) if (hit(t.r, u.r)) labelOverlaps.push(`${a.id}:${t.k} / ${b.id}:${u.k}`);
      }
    }
  }
  const wiresThroughBoxes: string[] = [];
  for (const w of setup.connections) {
    const r = routes.get(w.id);
    if (!r) continue;
    for (const it of items) {
      if (it.id !== w.from.component && it.id !== w.to.component && routeHitsBox(r, it.b, clearance)) wiresThroughBoxes.push(`${w.id} / ${it.id}`);
    }
  }
  const { crossings, collinear } = wireConflicts(routes);
  return { boxOverlaps, labelOverlaps: [...new Set(labelOverlaps)], crossings, collinear, wiresThroughBoxes };
}
