/**
 * Orthogonal wire router. Pure and deterministic: Setup → one orthogonal polyline per connection, from the
 * Connection.from port to the Connection.to port. Derived from the Setup on demand, never stored in it.
 *
 * Approach (after libavoid: Wybrow, Marriott & Stuckey, "Orthogonal connector routing", Graph Drawing 2009):
 *   1. Obstacles = node boxes (geometry.ts nodeBox) grown by `clearance`. Element text labels (right of each
 *      symbol, labelBoxes.ts editorLabelRect) are soft obstacles: running through one costs extra.
 *   2. Every wire leaves its port straight out along the port's side for `stub` before it may turn.
 *   3. A wire between two facing ports on the same x (or y) with no box in between is one straight segment,
 *      fixed before anything else is routed.
 *   4. Sparse orthogonal grid ("visibility graph"): x and y lines through obstacle edges, the midlines between
 *      neighbouring obstacle edges (channel centres) and the stub ends. A* per wire on (grid node, heading)
 *      states; cost = length + bend penalty + penalty for crossing a wire already routed + penalty for running
 *      along a grid edge already used by another wire + penalty inside obstacles (soft, very high) and labels.
 *   5. Nudging: collinear overlapping segments of different wires are spread into parallel tracks
 *      `trackSpacing` apart (shrinking towards `minTrackSpacing` where the channel is narrow), ordered by where
 *      the wires come from / go to so that the separation itself does not create crossings. Segments attached to
 *      a port stay on the port's line. Overlaps that cannot be separated are reported.
 *   6. Polylines simplified (no zero-length segments, no collinear middle points) and rounded to 0.1.
 */
import type { PortDef, Setup } from '../model/types';
import { nodeBox, portPosition, type Pt } from './geometry';
import { editorLabelRect } from './labelBoxes';

export interface RouteOptions {
  /** Node boxes grown by this are obstacles for the search (canvas units). */
  clearance: number;
  /** Nudged tracks keep at least this distance from foreign node boxes. */
  minClearance: number;
  /** Straight run out of a port before the first bend; the search clearance is capped at this. */
  stub: number;
  /** Distance between parallel tracks after nudging. */
  trackSpacing: number;
  /** Narrowest track spacing used when a channel has too little room for `trackSpacing`. */
  minTrackSpacing: number;
  /** Cost of one bend, in units of length. */
  bendPenalty: number;
  /** Cost of crossing a wire routed earlier. */
  crossingPenalty: number;
  /** Extra cost per unit length along a grid edge another wire already uses (fraction of the length). */
  sharePenalty: number;
  /** Extra cost per unit length through an element's text label area. */
  labelPenalty: number;
  /** Extra cost per unit length through a (grown) node box; high but finite so a route always exists. */
  obstaclePenalty: number;
  /** Free routing space around the drawing. */
  margin: number;
  /** Treat element text labels as soft obstacles. */
  labels: boolean;
  /** Label areas to use instead of the editor's (labelBoxes.ts editorLabelRect), e.g. the exporter's text. */
  labelRects?: { x0: number; y0: number; x1: number; y1: number }[];
}

export const ROUTE_DEFAULTS: RouteOptions = {
  clearance: 10,
  minClearance: 4,
  stub: 10,
  trackSpacing: 6,
  minTrackSpacing: 2.5,
  bendPenalty: 20,
  crossingPenalty: 40,
  sharePenalty: 0.5,
  labelPenalty: 4,
  obstaclePenalty: 200,
  margin: 40,
  labels: true,
};

export interface RouteReport {
  /** Connection id → polyline (from port first, to port last). Orphaned connections are absent. */
  routes: Map<string, Pt[]>;
  /** Pairs of different wires that still share a collinear overlapping segment after nudging. */
  overlaps: { a: string; b: string; at: Pt }[];
  /** (node, wire) pairs where a wire still runs through a node box it is not attached to (no route around). */
  through: { node: string; wire: string }[];
}

type Side = PortDef['side'];
const SIDE_DIR: Record<Side, number> = { right: 0, left: 1, bottom: 2, top: 3 };
const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
const EPS = 1e-6;
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const r1 = (v: number) => { const x = Math.round(v * 10) / 10; return Object.is(x, -0) ? 0 : x; };

interface Rect { x0: number; y0: number; x1: number; y1: number }
interface End { p: Pt; s: Pt; dir: number }
interface Wire { id: string; a: End; b: End; ca: string; cb: string }

/** Route every connection. Same input → same output, independent of the order of components / connections. */
export function routeWires(setup: Setup, opts: Partial<RouteOptions> = {}): Map<string, Pt[]> {
  return routeWiresReport(setup, opts).routes;
}

/** routeWires plus diagnostics (overlaps that could not be separated, wires that still cross a box). */
export function routeWiresReport(setup: Setup, opts: Partial<RouteOptions> = {}): RouteReport {
  const o: RouteOptions = { ...ROUTE_DEFAULTS, ...opts };
  // A stub ends on the grown obstacle boundary (or outside it), so no other wire can pass between a port and
  // the point where its wire may first turn.
  const stub = o.stub;
  o.clearance = Math.min(o.clearance, stub);
  const comps = [...setup.components].sort((a, b) => cmpStr(a.id, b.id));
  const byId = new Map(comps.map((c) => [c.id, c]));
  const boxes = comps.map((c) => {
    const b = nodeBox(c, setup);
    return { id: c.id, r: { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height } };
  });
  const wires: Wire[] = [];
  for (const c of [...setup.connections].sort((a, b) => cmpStr(a.id, b.id))) {
    const A = byId.get(c.from.component), B = byId.get(c.to.component);
    const pa = A && portPosition(A, c.from.port, setup), pb = B && portPosition(B, c.to.port, setup);
    if (!pa || !pb) continue;
    const end = (p: typeof pa): End => {
      const dir = SIDE_DIR[p.side];
      return { p: { x: p.x, y: p.y }, s: { x: p.x + DX[dir] * stub, y: p.y + DY[dir] * stub }, dir };
    };
    wires.push({ id: c.id, a: end(pa), b: end(pb), ca: c.from.component, cb: c.to.component });
  }

  const routes = new Map<string, Pt[]>();
  // ── 3. straight wires between facing, aligned ports ─────────────────
  const foreignHit = (pts: Pt[], w: Wire, d: number) =>
    boxes.some((b) => b.id !== w.ca && b.id !== w.cb && polyHitsRect(pts, grow(b.r, d)));
  const pending: Wire[] = [];
  for (const w of wires) {
    if (isStraight(w) && !foreignHit([w.a.p, w.b.p], w, 0)) routes.set(w.id, [w.a.p, w.b.p]);
    else pending.push(w);
  }

  if (pending.length) {
    const grid = buildGrid(setup, comps, boxes.map((b) => b.r), wires, o);
    // Straight wires and every stub end count as used before anything is searched.
    for (const w of wires) {
      const r = routes.get(w.id);
      if (r) grid.markPolyline(r);
      grid.markStubEnd(w.a); grid.markStubEnd(w.b);
    }
    const manhattan = (w: Wire) => Math.abs(w.a.s.x - w.b.s.x) + Math.abs(w.a.s.y - w.b.s.y);
    pending.sort((p, q) => manhattan(p) - manhattan(q) || cmpStr(p.id, q.id));
    for (const w of pending) {
      const path = grid.search(w, o);
      const pts = simplify([w.a.p, ...(path ?? [w.a.s, w.b.s]), w.b.p]);
      grid.markPolyline(pts.slice(1, -1));
      routes.set(w.id, pts);
    }
  }

  // ── 5. nudging ─────────────────────────────────────────────────────
  const list = wires.filter((w) => routes.has(w.id)).map((w) => ({ id: w.id, pts: simplify(routes.get(w.id)!) }));
  const obst = boxes.map((b) => b.r);
  for (let round = 0; round < 2; round++) {
    nudge(list, true, obst, o);
    nudge(list, false, obst, o);
  }
  for (const w of list) routes.set(w.id, simplify(w.pts.map((p) => ({ x: r1(p.x), y: r1(p.y) }))));

  const through: RouteReport['through'] = [];
  for (const w of wires) {
    const r = routes.get(w.id)!;
    for (const b of boxes) if (b.id !== w.ca && b.id !== w.cb && polyHitsRect(r, b.r)) through.push({ node: b.id, wire: w.id });
  }
  return { routes, overlaps: collinearOverlaps(routes), through };
}

function isStraight(w: Wire): boolean {
  const { a, b } = w;
  if (a.dir !== (b.dir ^ 1)) return false;
  const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y;
  if (a.dir < 2) return Math.abs(dy) < EPS && dx * DX[a.dir] > 0;
  return Math.abs(dx) < EPS && dy * DY[a.dir] > 0;
}

const grow = (r: Rect, d: number): Rect => ({ x0: r.x0 - d, y0: r.y0 - d, x1: r.x1 + d, y1: r.y1 + d });

/** Does an orthogonal polyline pass through the open rectangle? */
function polyHitsRect(pts: Pt[], r: Rect): boolean {
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i], q = pts[i + 1];
    if (Math.min(p.x, q.x) < r.x1 - EPS && Math.max(p.x, q.x) > r.x0 + EPS
      && Math.min(p.y, q.y) < r.y1 - EPS && Math.max(p.y, q.y) > r.y0 + EPS) return true;
  }
  return false;
}

// ── grid + A* ─────────────────────────────────────────────────────────────

interface Grid {
  search(w: Wire, o: RouteOptions): Pt[] | undefined;
  markPolyline(pts: Pt[]): void;
  markStubEnd(e: End): void;
}

function uniqSorted(v: number[]): number[] {
  v.sort((a, b) => a - b);
  const out: number[] = [];
  for (const x of v) if (!out.length || x - out[out.length - 1] > EPS) out.push(x);
  return out;
}

/** Index of v in sorted xs (within EPS), or -1. */
function indexOf(xs: number[], v: number): number {
  let lo = 0, hi = xs.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (xs[m] < v - EPS) lo = m + 1;
    else if (xs[m] > v + EPS) hi = m - 1;
    else return m;
  }
  return -1;
}
/** First index with xs[i] >= v - EPS. */
function lowerBound(xs: number[], v: number): number {
  let lo = 0, hi = xs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m] < v - EPS) lo = m + 1; else hi = m; }
  return lo;
}

function buildGrid(setup: Setup, comps: Setup['components'], raw: Rect[], wires: Wire[], o: RouteOptions): Grid {
  const obst = raw.map((r) => grow(r, o.clearance));
  const labels = !o.labels ? [] : o.labelRects ?? comps.map((c) => editorLabelRect(c, setup)).filter((r): r is Rect => !!r);
  const ex = uniqSorted(obst.flatMap((r) => [r.x0, r.x1]));
  const ey = uniqSorted(obst.flatMap((r) => [r.y0, r.y1]));
  const allX = [...ex], allY = [...ey];
  for (let i = 0; i + 1 < ex.length; i++) allX.push((ex[i] + ex[i + 1]) / 2);
  for (let i = 0; i + 1 < ey.length; i++) allY.push((ey[i] + ey[i + 1]) / 2);
  for (const w of wires) for (const e of [w.a, w.b]) { allX.push(e.s.x, e.p.x); allY.push(e.s.y, e.p.y); }
  const minX = Math.min(...allX), maxX = Math.max(...allX), minY = Math.min(...allY), maxY = Math.max(...allY);
  allX.push(minX - o.margin, maxX + o.margin);
  allY.push(minY - o.margin, maxY + o.margin);
  const xs = uniqSorted(allX), ys = uniqSorted(allY);
  const NX = xs.length, NY = ys.length, N = NX * NY;

  // Extra cost rate per unit length of every grid edge: h edge (i..i+1, j) at j*(NX-1)+i, v edge (i, j..j+1) at i*(NY-1)+j.
  const hRate = new Float32Array(Math.max(0, (NX - 1) * NY));
  const vRate = new Float32Array(Math.max(0, NX * (NY - 1)));
  const paint = (r: Rect, rate: number) => {
    // h edges with both ends in [x0, x1] at y strictly inside (y0, y1)
    const i0 = lowerBound(xs, r.x0), j0 = lowerBound(ys, r.y0);
    for (let j = j0; j < NY && ys[j] < r.y1 - EPS; j++) {
      if (ys[j] <= r.y0 + EPS) continue;
      for (let i = i0; i + 1 < NX && xs[i + 1] <= r.x1 + EPS; i++) {
        const k = j * (NX - 1) + i;
        if (hRate[k] < rate) hRate[k] = rate;
      }
    }
    for (let i = i0; i < NX && xs[i] < r.x1 - EPS; i++) {
      if (xs[i] <= r.x0 + EPS) continue;
      for (let j = j0; j + 1 < NY && ys[j + 1] <= r.y1 + EPS; j++) {
        const k = i * (NY - 1) + j;
        if (vRate[k] < rate) vRate[k] = rate;
      }
    }
  };
  for (const r of labels) paint(r, o.labelPenalty);
  for (const r of obst) paint(r, o.obstaclePenalty);

  const hUse = new Uint16Array(hRate.length), vUse = new Uint16Array(vRate.length);
  const nodeH = new Uint16Array(N), nodeV = new Uint16Array(N);
  // Stub ends (by stub axis): running into one along its axis would overlap that wire's port stub.
  const stubH = new Uint16Array(N), stubV = new Uint16Array(N);

  const node = (p: Pt) => {
    const i = indexOf(xs, p.x), j = indexOf(ys, p.y);
    return i < 0 || j < 0 ? -1 : j * NX + i;
  };

  const markSeg = (p: Pt, q: Pt) => {
    if (Math.abs(p.y - q.y) < EPS) {
      const j = indexOf(ys, p.y);
      if (j < 0) return;
      const a = Math.min(p.x, q.x), b = Math.max(p.x, q.x);
      for (let i = lowerBound(xs, a); i < NX && xs[i] <= b + EPS; i++) {
        nodeH[j * NX + i]++;
        if (i + 1 < NX && xs[i + 1] <= b + EPS) hUse[j * (NX - 1) + i]++;
      }
    } else {
      const i = indexOf(xs, p.x);
      if (i < 0) return;
      const a = Math.min(p.y, q.y), b = Math.max(p.y, q.y);
      for (let j = lowerBound(ys, a); j < NY && ys[j] <= b + EPS; j++) {
        nodeV[j * NX + i]++;
        if (j + 1 < NY && ys[j + 1] <= b + EPS) vUse[i * (NY - 1) + j]++;
      }
    }
  };

  // A* scratch space, reused across searches (stamp instead of refill).
  const S4 = N * 4;
  const g = new Float64Array(S4), from = new Int32Array(S4), stamp = new Int32Array(S4), closed = new Int32Array(S4);
  let run = 0;
  const heap = new MinHeap();

  return {
    markPolyline(pts) { for (let i = 0; i + 1 < pts.length; i++) markSeg(pts[i], pts[i + 1]); },
    markStubEnd(e) {
      const n = node(e.s);
      if (n < 0) return;
      if (e.dir < 2) { nodeH[n]++; stubH[n]++; } else { nodeV[n]++; stubV[n]++; }
    },
    search(w, o) {
      const sN = node(w.a.s), tN = node(w.b.s);
      if (sN < 0 || tN < 0) return undefined;
      run++;
      heap.clear();
      const tx = w.b.s.x, ty = w.b.s.y;
      const need = w.b.dir ^ 1; // heading when arriving at the target stub end (towards the port)
      // Own stub ends are pre-marked as used; don't count them against this wire.
      const own = (n: number, horiz: boolean) => {
        let k = 0;
        if (n === sN && (w.a.dir < 2) === horiz) k++;
        if (n === tN && (w.b.dir < 2) === horiz) k++;
        return k;
      };
      const h = (n: number) => Math.abs(xs[n % NX] - tx) + Math.abs(ys[(n / NX) | 0] - ty);
      const s0 = sN * 4 + w.a.dir;
      g[s0] = 0; from[s0] = -1; stamp[s0] = run;
      heap.push(h(sN), s0);
      let best = Infinity, bestS = -1;
      while (heap.size) {
        const [f, s] = heap.pop();
        if (f >= best) break;
        if (closed[s] === run) continue;
        closed[s] = run;
        const n = s >> 2, d = s & 3, gs = g[s];
        if (n === tN) {
          const turn = d === need ? 0 : d === (need ^ 1) ? 2 * o.bendPenalty : o.bendPenalty;
          if (gs + turn < best) { best = gs + turn; bestS = s; }
          continue;
        }
        const i = n % NX, j = (n / NX) | 0;
        for (let d2 = 0; d2 < 4; d2++) {
          if (d2 === (d ^ 1)) continue;
          const i2 = i + DX[d2], j2 = j + DY[d2];
          if (i2 < 0 || j2 < 0 || i2 >= NX || j2 >= NY) continue;
          const n2 = j2 * NX + i2;
          let len: number, rate: number, used: number;
          if (d2 < 2) {
            const k = j * (NX - 1) + Math.min(i, i2);
            len = Math.abs(xs[i2] - xs[i]); rate = hRate[k]; used = hUse[k];
          } else {
            const k = i * (NY - 1) + Math.min(j, j2);
            len = Math.abs(ys[j2] - ys[j]); rate = vRate[k]; used = vUse[k];
          }
          let c = len * (1 + rate + (used ? o.sharePenalty : 0));
          if (d2 !== d) c += o.bendPenalty;
          const cross = d2 < 2 ? nodeV[n2] - own(n2, false) : nodeH[n2] - own(n2, true);
          if (cross > 0) c += o.crossingPenalty;
          const along = d2 < 2 ? stubH[n2] - own(n2, true) : stubV[n2] - own(n2, false);
          if (along > 0) c += o.obstaclePenalty * 10;
          const s2 = n2 * 4 + d2, g2 = gs + c;
          if (stamp[s2] === run && g2 >= g[s2]) continue;
          g[s2] = g2; from[s2] = s; stamp[s2] = run;
          heap.push(g2 + h(n2), s2);
        }
      }
      if (bestS < 0) return undefined;
      const out: Pt[] = [];
      for (let s = bestS; s >= 0; s = from[s]) {
        const n = s >> 2;
        out.push({ x: xs[n % NX], y: ys[(n / NX) | 0] });
      }
      return out.reverse();
    },
  };
}

/** Binary min-heap of (key, value); ties broken by insertion order (deterministic). */
class MinHeap {
  private k: number[] = []; private v: number[] = []; private q: number[] = []; private seq = 0;
  get size() { return this.k.length; }
  clear() { this.k.length = 0; this.v.length = 0; this.q.length = 0; this.seq = 0; }
  private less(a: number, b: number) { return this.k[a] < this.k[b] || (this.k[a] === this.k[b] && this.q[a] < this.q[b]); }
  private swap(a: number, b: number) {
    const { k, v, q } = this;
    [k[a], k[b]] = [k[b], k[a]]; [v[a], v[b]] = [v[b], v[a]]; [q[a], q[b]] = [q[b], q[a]];
  }
  push(key: number, val: number) {
    this.k.push(key); this.v.push(val); this.q.push(this.seq++);
    let i = this.k.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (!this.less(i, p)) break; this.swap(i, p); i = p; }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.k[0], this.v[0]];
    const last = this.k.length - 1;
    this.swap(0, last);
    this.k.pop(); this.v.pop(); this.q.pop();
    let i = 0;
    const n = this.k.length;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < n && this.less(l, m)) m = l;
      if (r < n && this.less(r, m)) m = r;
      if (m === i) break;
      this.swap(i, m); i = m;
    }
    return top;
  }
}

// ── polylines ─────────────────────────────────────────────────────────────

/** Drop zero-length segments and collinear middle points. */
export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < EPS && Math.abs(last.y - p.y) < EPS) continue;
    out.push({ x: p.x, y: p.y });
    while (out.length >= 3) {
      const a = out[out.length - 3], b = out[out.length - 2], c = out[out.length - 1];
      const col = (Math.abs(a.x - b.x) < EPS && Math.abs(b.x - c.x) < EPS) || (Math.abs(a.y - b.y) < EPS && Math.abs(b.y - c.y) < EPS);
      if (!col) break;
      out.splice(out.length - 2, 1);
    }
  }
  return out;
}

// ── nudging ───────────────────────────────────────────────────────────────

interface Seg { w: number; i: number; c: number; lo: number; hi: number; fixed: boolean; room: [number, number] }

const OV = 0.05;
const spansOverlap = (s: Seg, t: Seg) => Math.min(s.hi, t.hi) - Math.max(s.lo, t.lo) > OV;

/**
 * Channel nudging (horizontal segments when `horiz`, else vertical). Segments of different wires whose spans
 * overlap and whose free ranges (`room`) overlap compete for the same channel: they are ordered by where their
 * wires come from and go to (sideOrder) and spread `trackSpacing` apart, centred in the channel. Segments attached
 * to a port (first / last) stay on the port's line. Mutates the polylines in place.
 */
function nudge(list: { id: string; pts: Pt[] }[], horiz: boolean, obst: Rect[], o: RouteOptions) {
  const C = (p: Pt) => (horiz ? p.y : p.x), A = (p: Pt) => (horiz ? p.x : p.y);
  const segs: Seg[] = [];
  list.forEach((w, wi) => {
    const n = w.pts.length;
    for (let i = 0; i + 1 < n; i++) {
      const p = w.pts[i], q = w.pts[i + 1];
      if (Math.abs(C(p) - C(q)) > EPS || Math.abs(A(p) - A(q)) < EPS) continue;
      const s: Seg = { w: wi, i, c: C(p), lo: Math.min(A(p), A(q)), hi: Math.max(A(p), A(q)), fixed: i === 0 || i === n - 2, room: [0, 0] };
      s.room = s.fixed ? [s.c, s.c] : room(s, w.pts, horiz, obst, o);
      segs.push(s);
    }
  });
  segs.sort((s, t) => s.lo - t.lo || s.c - t.c || s.w - t.w || s.i - t.i);
  // clusters: union-find over interacting pairs
  const parent = segs.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  for (let a = 0; a < segs.length; a++) {
    const s = segs[a];
    for (let b = a + 1; b < segs.length && segs[b].lo < s.hi - OV; b++) {
      const t = segs[b];
      if (s.w === t.w || !spansOverlap(s, t)) continue;
      if (Math.max(s.room[0], t.room[0]) > Math.min(s.room[1], t.room[1]) + EPS) continue;
      parent[find(a)] = find(b);
    }
  }
  const groups = new Map<number, Seg[]>();
  segs.forEach((s, k) => { const r = find(k); const g = groups.get(r); if (g) g.push(s); else groups.set(r, [s]); });
  for (const g of groups.values()) if (g.length > 1 && g.some((s) => !s.fixed)) spread(g, list, horiz, o);
}

function spread(cluster: Seg[], list: { id: string; pts: Pt[] }[], horiz: boolean, o: RouteOptions) {
  // Order across the channel (ascending coordinate): start from the current order, then insert each segment
  // before the first one it must precede (pairwise rule, only between segments whose spans overlap).
  const start = [...cluster].sort((s, t) => s.c - t.c || cmpStr(list[s.w].id, list[t.w].id) || s.lo - t.lo);
  const order: Seg[] = [];
  for (const s of start) {
    let at = order.length;
    for (let q = 0; q < order.length; q++) {
      if (!spansOverlap(s, order[q])) continue;
      const r = sideOrder(list, s, order[q], horiz);
      if (r < 0 || (r === 0 && s.c < order[q].c - EPS)) { at = q; break; }
    }
    order.splice(at, 0, s);
  }
  const n = order.length;
  const lo = order.map((s) => s.room[0]), hi = order.map((s) => s.room[1]);
  const L = Math.max(...lo), H = Math.min(...hi);
  const centre = L <= H && Number.isFinite(L) && Number.isFinite(H) ? (L + H) / 2 : order.reduce((a, s) => a + s.c, 0) / n;
  const place = (sp: number) => {
    const p = order.map((_, k) => centre + (k - (n - 1) / 2) * sp);
    for (let it = 0; it < 6; it++) {
      for (let k = 0; k < n; k++) {
        for (let j = 0; j < k; j++) if (spansOverlap(order[j], order[k])) p[k] = Math.max(p[k], p[j] + sp);
        p[k] = Math.min(Math.max(p[k], lo[k]), hi[k]);
      }
      for (let k = n - 1; k >= 0; k--) {
        for (let j = k + 1; j < n; j++) if (spansOverlap(order[j], order[k])) p[k] = Math.min(p[k], p[j] - sp);
        p[k] = Math.min(Math.max(p[k], lo[k]), hi[k]);
      }
    }
    let ok = true;
    for (let k = 0; k < n && ok; k++) for (let j = 0; j < k; j++) {
      if (spansOverlap(order[j], order[k]) && p[k] - p[j] < sp - 1e-3) { ok = false; break; }
    }
    return { p, ok };
  };
  let res = place(o.trackSpacing);
  for (let sp = o.trackSpacing * 0.8; !res.ok && sp >= o.minTrackSpacing - EPS; sp = sp > o.minTrackSpacing ? Math.max(o.minTrackSpacing, sp * 0.8) : -1) {
    res = place(sp);
    if (sp === o.minTrackSpacing) break;
  }
  order.forEach((s, k) => {
    if (s.fixed) return;
    const pts = list[s.w].pts;
    for (const q of [pts[s.i], pts[s.i + 1]]) { if (horiz) q.y = res.p[k]; else q.x = res.p[k]; }
  });
}

/**
 * Range the segment's line may move to: clear of foreign boxes (minClearance) along its span, and not past the
 * far ends of its neighbouring segments (which would fold the wire back); a neighbour that is a port stub keeps
 * at least 6 units.
 */
function room(s: Seg, pts: Pt[], horiz: boolean, obst: Rect[], o: RouteOptions): [number, number] {
  let lo = -Infinity, hi = Infinity;
  const m = o.minClearance;
  for (const r of obst) {
    const [a0, a1, c0, c1] = horiz ? [r.x0, r.x1, r.y0, r.y1] : [r.y0, r.y1, r.x0, r.x1];
    if (a1 + m <= s.lo + EPS || a0 - m >= s.hi - EPS) continue;
    if (c1 + m <= s.c + EPS) lo = Math.max(lo, c1 + m);
    else if (c0 - m >= s.c - EPS) hi = Math.min(hi, c0 - m);
    else return [s.c, s.c]; // already inside a box's clearance: leave it
  }
  const C = (p: Pt) => (horiz ? p.y : p.x);
  const n = pts.length;
  for (const [k, isEnd] of [[s.i - 1, s.i - 1 === 0], [s.i + 2, s.i + 2 === n - 1]] as const) {
    if (k < 0 || k >= n) continue;
    const e = C(pts[k]), gap = isEnd ? 6 : 2;
    if (e < s.c) lo = Math.max(lo, e + gap); else hi = Math.min(hi, e - gap);
  }
  if (lo > s.c) lo = s.c;
  if (hi < s.c) hi = s.c;
  return [lo, hi];
}

/**
 * Which of two overlapping collinear segments goes on the lower-coordinate side (< 0: `s` first).
 * Both wires are followed beyond the shared stretch until they part; the one that leaves towards the left of the
 * direction of travel must lie on the left. Ends decided in this order: the forward end, then the backward end.
 */
function sideOrder(list: { id: string; pts: Pt[] }[], s: Seg, t: Seg, horiz: boolean): number {
  const orient = (sg: Seg) => {
    const pts = list[sg.w].pts;
    const a = horiz ? pts[sg.i].x : pts[sg.i].y, b = horiz ? pts[sg.i + 1].x : pts[sg.i + 1].y;
    return a <= b ? { pts, i: sg.i } : { pts: [...pts].reverse(), i: pts.length - 2 - sg.i };
  };
  const P = orient(s), Q = orient(t);
  const fwd = parting(P.pts, P.i + 1, Q.pts, Q.i + 1, 1);
  const bwd = -parting(P.pts, P.i, Q.pts, Q.i, -1);
  const left = fwd || bwd; // +1: s on the left of travel (travel = +x or +y along the line)
  if (!left) return 0;
  // Travel +x: left = smaller y. Travel +y: left = larger x.
  return horiz ? -left : left;
}

/**
 * Walk two paths from points P[pa], Q[pb] (on a common line) in step direction `step` (+1 forward, −1 backward)
 * until they part. +1 when P is on the left of the walking direction, −1 when Q is, 0 when undecided.
 */
function parting(P: Pt[], pa: number, Q: Pt[], pb: number, step: 1 | -1): number {
  const ok = (arr: Pt[], k: number) => k >= 0 && k < arr.length;
  // direction of travel along the shared line
  const prevP = P[pa - step];
  let dir = unit(prevP, P[pa]);
  for (let guard = 0; guard < 64; guard++) {
    const tP = P[pa].x * dir.x + P[pa].y * dir.y, tQ = Q[pb].x * dir.x + Q[pb].y * dir.y;
    const L = { x: dir.y, y: -dir.x };
    const sideOf = (arr: Pt[], k: number) => {
      const d = unit(arr[k], arr[k + step]);
      return Math.sign(d.x * L.x + d.y * L.y);
    };
    if (tP < tQ - EPS) { // P turns first
      if (!ok(P, pa + step)) return 0;
      return sideOf(P, pa) > 0 ? 1 : -1;
    }
    if (tQ < tP - EPS) {
      if (!ok(Q, pb + step)) return 0;
      return sideOf(Q, pb) > 0 ? -1 : 1;
    }
    if (!ok(P, pa + step) || !ok(Q, pb + step)) return 0;
    const sp = sideOf(P, pa), sq = sideOf(Q, pb);
    if (sp !== sq) return sp > sq ? 1 : -1;
    dir = unit(P[pa], P[pa + step]);
    pa += step; pb += step;
  }
  return 0;
}

function unit(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
}

// ── checks and drawing helpers ───────────────────────────────────────────

/** Pairs of different wires with collinear segments that overlap by more than `tol` (0.1 rounding resolution). */
export function collinearOverlaps(routes: Map<string, Pt[]>, tol = 0.05): { a: string; b: string; at: Pt }[] {
  const segs: { id: string; h: boolean; c: number; lo: number; hi: number }[] = [];
  for (const [id, pts] of [...routes].sort((p, q) => cmpStr(p[0], q[0]))) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1];
      if (Math.abs(p.y - q.y) < EPS && Math.abs(p.x - q.x) > EPS) segs.push({ id, h: true, c: p.y, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) });
      else if (Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) > EPS) segs.push({ id, h: false, c: p.x, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) });
    }
  }
  const out: { a: string; b: string; at: Pt }[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.id === t.id || s.h !== t.h || Math.abs(s.c - t.c) > tol / 2) continue;
    const lo = Math.max(s.lo, t.lo), hi = Math.min(s.hi, t.hi);
    if (hi - lo <= tol) continue;
    const key = `${s.id}\u0000${t.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const m = (lo + hi) / 2;
    out.push({ a: s.id, b: t.id, at: s.h ? { x: m, y: s.c } : { x: s.c, y: m } });
  }
  return out;
}

const fmt = (v: number) => { const x = Math.round(v * 100) / 100; return String(Object.is(x, -0) ? 0 : x); };

/**
 * SVG path of an orthogonal polyline with rounded corners of radius `radius`, clamped at each corner to half
 * the shorter of its two segments.
 */
export function roundedPath(points: Pt[], radius: number): string {
  const pts = simplify(points);
  if (!pts.length) return '';
  let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y), l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.max(0, Math.min(radius, l1 / 2, l2 / 2));
    const u = unit(a, b), v = unit(b, c);
    d += ` L${fmt(b.x - u.x * r)} ${fmt(b.y - u.y * r)} Q${fmt(b.x)} ${fmt(b.y)} ${fmt(b.x + v.x * r)} ${fmt(b.y + v.y * r)}`;
  }
  const z = pts[pts.length - 1];
  if (pts.length > 1) d += ` L${fmt(z.x)} ${fmt(z.y)}`;
  return d;
}

/** Midpoint of the longest segment (first one on ties): where the delete button and wire labels go. */
export function longestSegmentMid(points: Pt[]): Pt {
  let best = -1, m: Pt = points[0] ?? { x: 0, y: 0 };
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1], l = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (l > best + EPS) { best = l; m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  }
  return m;
}
