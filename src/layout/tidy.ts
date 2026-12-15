/**
 * "Tidy layout": a pure function Setup → Setup that changes only component positions and stage heights.
 *
 * Model of the result (after a hand-drawn lab-notebook wiring sketch): one vertical
 * column per signal line, rows on a common grid inside each stage band, two-port chains drawn as straight
 * vertical wires, and the branch network (circulators, couplers, switches, samples) hung below / between the
 * columns it connects, the way a physicist draws it. Heuristic (Sugiyama-style), not an optimum.
 *
 * Steps (layoutOnce):
 *   1. classify: parked (no line, no wire) · stubs (one-port, one-wire, no line, on a top or side port of a
 *      host in the same stage, e.g. a 50 Ω load on a coupler's iso port) · regular (everything else)
 *   2. rows per stage: longest-path layering of the "is below" relation that the port sides of each wire imply
 *      (bottom port → top port: the second element is lower, a bottom port into a side port: lower too, …),
 *      plus the current top-to-bottom order within a line; rows are shared by all columns of a stage. In the first
 *      (RT) stage the line heads (terminals, DC connectors) share one row, and RT equipment that only feeds others
 *      (instruments) moves down to the row right above what it feeds
 *   3. units: rigid groups that move left/right as one. One per line (its column), extended by non-line
 *      elements hung straight under one of its elements (port aligned to port: the wire is exactly vertical),
 *      provided that does not put a side-port feeder on the wrong side, and by a chain of non-line elements stacked
 *      above the line's head (RT equipment: instrument → mixer → amplifier → terminal) while each feeds only the
 *      element below it. Every other element starts a free unit (e.g. an instrument feeding several lines, a sample
 *      fed by two switches); several outputs of one element into one row form one free unit
 *      ordered like the host's ports (fan-out without crossings)
 *   4. stubs: beside their host, on the host port's side. On a top port: in the row above the host (or in a new
 *      row there), clear of the wires into the host's other top ports. On a side port (e.g. a load on a coupler's
 *      iso port, left): in the host's row, or in the row above it (or a new row there) where the host's row is
 *      needed by the wires into the host's other ports on that side (the coupler's cpl port). The slot with the
 *      fewest collisions and crossings wins (tried per stub; ties go to the first slot listed)
 *   5. x: per unit and global row, the occupied interval (boxes, element labels with per-element width, port
 *      names, line names, the unit's own vertical wires and the vertical runs of wires leaving it); units are
 *      packed left → right (lines in line order, at least colPitch apart; free units inserted at the
 *      barycentre of the ports they are wired to, never left of it) so that no two intervals in a row overlap
 *      and side-port feeders end up on the side of the port they enter
 *   6. line order: neighbouring lines are swapped while that strictly reduces wire crossings
 *   7. parking: unconnected elements stacked at the right edge of their stage, ordered by id
 *   8. y: row heights from boxes and label heights, gaps between rows widened for the horizontal wire runs the
 *      router has to fit there (trackSpacing each), stage heights from the rows
 * Deterministic; tidySetup iterates the pass until it is a fixed point (idempotent).
 */
import { portsOf, stageTop } from '../model/resolve';
import type { Connection, Instance, PortDef, Setup, Stage } from '../model/types';
import { NODE_H, nodeHeight, nodeWidth, portPosition, smoothstepRoute, terminationRects, wiresThroughNodes, type Pt } from './geometry';
import { editorLabelHeight, editorLabelRoom, outsidePortLabelRects, rightPortTextWidth } from './labelBoxes';
import { wireConflicts } from './layoutMetrics';

/** A number, or a function of the element (per-element value). */
export type PerElement = number | ((inst: Instance, setup: Setup) => number);

export interface TidyOptions {
  /** Minimum distance between neighbouring line column axes (px). */
  colPitch: number;
  /** Distance between row tops inside a stage for NODE_H-high boxes whose labels are not taller than the box (px). */
  rowPitch: number;
  /** Stage top → top of the first row of boxes (px). */
  padTop: number;
  /** Bottom of the last row of boxes → stage bottom (px). */
  padBottom: number;
  /** Height of a stage with no elements, and lower bound for all stages (px); may depend on the stage (label size). */
  minStageHeight: number | ((stage: Stage) => number);
  /** y, stage heights, column origins and centred boxes snap to this grid (px; the editor snaps to 5).
   *  An x set by aligning a port to a neighbour's port is kept exact instead, so the wire stays straight. */
  grid: number;
  /** Room reserved right of each box for its text label, including the gap to the box (px). */
  labelWidth: PerElement;
  /** Height of each element's text label, centred on the box (px); taller labels push neighbouring rows apart. */
  labelHeight: PerElement;
  /** Left edge of the drawing (px). */
  originX: number;
  /** Minimum gap between a stub's box and the wires next to it (px). */
  stubGap: number;
  /** Minimum gap between a box and a wire it is not attached to (px); used to rate stub slots. */
  wireClearance: number;
  /** Minimum horizontal gap between things in one row: boxes, labels, wires (px). */
  gap: number;
  /** Minimum horizontal distance between a wire's vertical run and the side port it turns into (px). */
  sideGap: number;
  /** Spacing of parallel wire runs the router needs; rows are pushed apart to fit the horizontal runs (px). */
  trackSpacing: number;
  /** Width of a line name written centred above a line terminal (0: none, as in the editor). */
  lineNameWidth: PerElement;
  /** Room above a line terminal's box for that name (px). */
  lineNameHeight: number;
  /** Swap neighbouring line columns where that strictly reduces wire crossings (off by default: the user wants
   *  the lines to stay in their order on the canvas). */
  reorderLines: boolean;
}

/** Editor preset: readable on screen (the look of the earlier tidy layout). */
export const TIDY_DEFAULTS: TidyOptions = {
  colPitch: 185,
  rowPitch: 90,
  padTop: 35,
  padBottom: 25,
  minStageHeight: 70,
  grid: 5,
  labelWidth: editorLabelRoom,
  labelHeight: editorLabelHeight,
  originX: 60,
  stubGap: 6,
  wireClearance: 4,
  gap: 12,
  sideGap: 24,
  trackSpacing: 8,
  lineNameWidth: 0,
  lineNameHeight: 0,
  reorderLines: false,
};

/**
 * Compact preset for publication figures (canvas units). The SVG/PDF exporter overrides the label sizes,
 * line names and stage heights with values measured at the figure's text size (see render/exportSvg.tsx).
 * Row pitch ≈ 1.4 × box height for one-line labels.
 */
export const TIDY_COMPACT: TidyOptions = {
  ...TIDY_DEFAULTS,
  colPitch: 60,
  rowPitch: 62,
  padTop: 12,
  padBottom: 10,
  minStageHeight: 60,
  originX: 0,
  stubGap: 4,
  gap: 6,
  sideGap: 16,
  trackSpacing: 5,
};

/** Tidy the layout. Never mutates `setup`. Idempotent: tidySetup(tidySetup(s)) deep-equals tidySetup(s). */
export function tidySetup(setup: Setup, opts?: Partial<TidyOptions>): Setup {
  const o: TidyOptions = { ...TIDY_DEFAULTS, ...opts };
  // A single pass is usually already a fixed point; iterating makes idempotence hold where a decision
  // (line order, order within a line) depends on positions the first pass changed.
  const S = prepare(setup, o);
  let cur = tidyPass(setup, o, S);
  for (let i = 0; i < 5; i++) {
    const next = tidyPass(cur, o, S);
    if (sameLayout(cur, next)) break;
    cur = next;
  }
  return cur;
}

// ── internals ──────────────────────────────────────────────────────────

type Side = PortDef['side'];
/** A connection that can be drawn as one vertical segment: `upper`'s bottom port → `lower`'s top port. */
interface VLink { id: string; upper: string; upperPort: string; lower: string; lowerPort: string }
/** A one-port, one-wire element without a line, placed beside its host. */
interface Stub { host: string; hostPort: string; port: string; kind: 'top' | 'left' | 'right' }
interface Unit {
  key: string;
  line?: string;
  /** Line order index (line units only). */
  rank?: number;
  members: string[];
  /** Box left edge of each member and hosted stub, relative to the unit origin. */
  rel: Map<string, number>;
  /** Occupied interval per global row, relative to the unit origin. */
  ext: Map<number, [number, number]>;
}
interface Plan { stubAttempt: Map<string, number>; lineOrder?: string[]; rowBump?: Map<string, number> }
interface Layout { result: Setup; stubs: Map<string, Stub>; lineOrder: string[]; linked: Set<string> }

function sameLayout(a: Setup, b: Setup): boolean {
  return a.stages.every((s, i) => s.height === b.stages[i].height) &&
    a.components.every((c, i) => c.position.x === b.components[i].position.x && c.position.y === b.components[i].position.y);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const per = (v: PerElement, inst: Instance, setup: Setup) => (typeof v === 'function' ? v(inst, setup) : v);
const round1 = (v: number) => Math.round(v * 10) / 10;
/**
 * Stub slots. On a top port: 0 row above the host, port side · 1 row above, other side · 2/3 a new row above the
 * host, same sides. On a side port (always on that side): 0 the host's row · 1 the row above · 2 a new row above.
 */
const stubAttempts = (s: Stub) => (s.kind === 'top' ? 4 : 3);

/**
 * One pass: choose the line order (fewest crossings), then each stub's slot (fewest collisions, then crossings),
 * then lay out.
 */
function tidyPass(setup: Setup, o: TidyOptions, S: Static): Setup {
  const plan: Plan = { stubAttempt: new Map(), rowBump: new Map() };
  let base = layoutOnce(setup, o, plan, S);
  // A wire running from a vertical leg into a side port crosses everything between in the target's row: while it
  // runs through a box (as a plain smoothstep path), move the target one row down (at most 3 times each).
  for (let i = 0; i < 8; i++) {
    const bump = sideEntryHits(base.result, o, S).filter((id) => (plan.rowBump!.get(id) ?? 0) < 3);
    if (!bump.length) break;
    for (const id of bump) plan.rowBump!.set(id, (plan.rowBump!.get(id) ?? 0) + 1);
    base = layoutOnce(setup, o, plan, S);
  }
  if (o.reorderLines && base.lineOrder.length > 1) {
    let best = crossingsOf(base.result);
    let order = base.lineOrder;
    for (let sweep = 0, improved = true; improved && sweep < order.length; sweep++) {
      improved = false;
      for (let i = 0; i + 1 < order.length; i++) {
        if (!base.linked.has(order[i]) && !base.linked.has(order[i + 1])) continue;
        const cand = [...order];
        [cand[i], cand[i + 1]] = [cand[i + 1], cand[i]];
        const lay = layoutOnce(setup, o, { ...plan, lineOrder: cand }, S);
        const n = crossingsOf(lay.result);
        if (n < best) { best = n; order = cand; base = lay; improved = true; }
      }
    }
    plan.lineOrder = order;
  }
  const stubIds = [...base.stubs.keys()].sort(cmp);
  for (const id of stubIds) {
    let bestA = 0, bestScore = Infinity;
    for (let a = 0; a < stubAttempts(base.stubs.get(id)!); a++) {
      plan.stubAttempt.set(id, a);
      const score = stubScore(layoutOnce(setup, o, plan, S).result, id, o);
      if (score < bestScore - 1e-9) { bestScore = score; bestA = a; }
    }
    plan.stubAttempt.set(id, bestA);
  }
  return layoutOnce(setup, o, plan, S).result;
}

/** Elements whose side port is entered by a wire (from a top/bottom port) that runs through another element's box. */
function sideEntryHits(s: Setup, o: TidyOptions, S: Static): string[] {
  const byWire = new Map(S.wires.map((w) => [w.id, w]));
  const out = new Set<string>();
  for (const h of wiresThroughNodes(s, o.wireClearance, smoothstepRoute)) {
    const w = byWire.get(h.wire);
    if (!w || S.stubs.has(h.node)) continue;
    const sa = S.port(w.from.component, w.from.port).side, sb = S.port(w.to.component, w.to.port).side;
    const side = (x: string) => x === 'left' || x === 'right';
    if (side(sb) && !side(sa)) out.add(w.to.component);
    else if (side(sa) && !side(sb)) out.add(w.from.component);
  }
  return [...out].sort(cmp);
}

/** Wire paths used to rate layout decisions: React Flow's smoothstep (tidy wants straight wires, not merely routed ones). */
function routesOf(s: Setup): Map<string, Pt[]> {
  const m = new Map<string, Pt[]>();
  for (const w of s.connections) { const r = smoothstepRoute(w, s); if (r) m.set(w.id, r); }
  return m;
}

function crossingsOf(s: Setup): number {
  const { crossings, collinear } = wireConflicts(routesOf(s));
  return crossings + 0.5 * collinear;
}

/** Badness of a stub slot: wires through boxes involving the stub, then crossings of its wire, then figure width. */
function stubScore(s: Setup, id: string, o: TidyOptions): number {
  const w = s.connections.find((c) => c.from.component === id || c.to.component === id);
  let hits = 0;
  for (const h of wiresThroughNodes(s, o.wireClearance, smoothstepRoute)) {
    if (h.node === id || h.wire === w?.id) hits++;
  }
  const routes = routesOf(s);
  let cross = 0;
  if (w && routes.has(w.id)) {
    for (const k of routes.keys()) if (k !== w.id) cross += wireConflicts(routes, [w.id, k]).crossings;
  }
  const xs = s.components.map((c) => c.position.x);
  const width = Math.max(...xs) - Math.min(...xs);
  return hits * 1e6 + cross * 1e4 + width + s.stages.reduce((h, st) => h + st.height, 0);
}

/** "Is below" relation implied by the port sides of a wire between a and b: 1 b lower, -1 a lower, 0 none. */
function belowSign(sa: Side, sb: Side): number {
  const side = (s: Side) => s === 'left' || s === 'right';
  if (sa === 'bottom' && (sb === 'top' || side(sb))) return 1;
  if (sb === 'bottom' && (sa === 'top' || side(sa))) return -1;
  if (sa === 'top' && side(sb)) return -1;
  if (sb === 'top' && side(sa)) return 1;
  return 0;
}

/** Everything about the elements that does not depend on their positions (computed once per tidySetup). */
interface Static {
  width: Map<string, number>; height: Map<string, number>;
  port: (id: string, p: string) => { x: number; side: Side };
  room: Map<string, number>; labelH: Map<string, number>; rText: Map<string, number>;
  portLbl: Map<string, [number, number] | undefined>; nameW: Map<string, number>;
  wires: Connection[]; wiresOf: Map<string, Connection[]>; vlinks: VLink[];
  parkedIds: string[]; stubs: Map<string, Stub>; regularIds: Set<string>;
}

const ends = (w: Connection, id: string) => (w.from.component === id ? [w.from, w.to] : [w.to, w.from]);

function prepare(setup: Setup, o: TidyOptions): Static {
  const stageIdx = new Map(setup.stages.map((s, i) => [s.id, i]));
  const comps = setup.components.filter((c) => stageIdx.has(c.stage));
  const byId = new Map(comps.map((c) => [c.id, c]));
  const width = new Map(comps.map((c) => [c.id, nodeWidth(c, setup)]));
  const height = new Map(comps.map((c) => [c.id, nodeHeight(c, setup)]));
  const portCache = new Map<string, { x: number; side: Side }>();
  const port = (id: string, p: string) => {
    const k = `${id}\u0000${p}`;
    let v = portCache.get(k);
    if (!v) {
      const c = byId.get(id)!;
      const pp = portPosition({ ...c, position: { x: 0, y: 0 } }, p, setup);
      v = pp ? { x: pp.x, side: pp.side } : { x: width.get(id)! / 2, side: 'top' };
      portCache.set(k, v);
    }
    return v;
  };
  const room = new Map(comps.map((c) => [c.id, Math.max(0, per(o.labelWidth, c, setup))]));
  const labelH = new Map(comps.map((c) => [c.id, Math.max(0, per(o.labelHeight, c, setup))]));
  const rText = new Map(comps.map((c) => [c.id, rightPortTextWidth(c, setup)]));
  const portLbl = new Map(comps.map((c) => {
    // Horizontal extent of the port names written outside, and of the 50 Ω termination glyphs on ports.
    const at0 = { ...c, position: { x: 0, y: 0 } };
    const rs = [...outsidePortLabelRects(at0, setup), ...terminationRects(at0, setup)];
    return [c.id, rs.length ? [Math.min(...rs.map((r) => r.x0)), Math.max(...rs.map((r) => r.x1))] as [number, number] : undefined];
  }));
  const nameW = new Map(comps.map((c) => [c.id, c.type === 'terminal' && c.label ? Math.max(0, per(o.lineNameWidth, c, setup)) : 0]));

  // Wires whose two ends exist (orphans are ignored).
  const portIds = new Map(comps.map((c) => [c.id, new Set(portsOf(c, setup).map((p) => p.id))]));
  const wires: Connection[] = setup.connections
    .filter((w) => byId.has(w.from.component) && byId.has(w.to.component) && w.from.component !== w.to.component &&
      portIds.get(w.from.component)!.has(w.from.port) && portIds.get(w.to.component)!.has(w.to.port))
    .sort((a, b) => cmp(a.id, b.id));
  const wiresOf = new Map<string, Connection[]>();
  for (const w of wires) for (const id of [w.from.component, w.to.component]) wiresOf.set(id, [...(wiresOf.get(id) ?? []), w]);
  const vlinks: VLink[] = [];
  for (const w of wires) {
    const sa = port(w.from.component, w.from.port).side, sb = port(w.to.component, w.to.port).side;
    if (sa === 'bottom' && sb === 'top') vlinks.push({ id: w.id, upper: w.from.component, upperPort: w.from.port, lower: w.to.component, lowerPort: w.to.port });
    else if (sa === 'top' && sb === 'bottom') vlinks.push({ id: w.id, upper: w.to.component, upperPort: w.to.port, lower: w.from.component, lowerPort: w.from.port });
  }

  // parked (no line, no wire) · stubs · regular
  const parkedIds = comps.filter((c) => !c.line && !(wiresOf.get(c.id)?.length)).map((c) => c.id).sort(cmp);
  const parkedSet = new Set(parkedIds);
  const stubs = new Map<string, Stub>();
  for (const c of comps) {
    const ws = wiresOf.get(c.id) ?? [];
    if (c.line || portIds.get(c.id)!.size !== 1 || ws.length !== 1) continue;
    const [mine, theirs] = ends(ws[0], c.id);
    const host = byId.get(theirs.component)!;
    if (host.stage !== c.stage) continue;
    const hs = port(host.id, theirs.port).side, ms = port(c.id, mine.port).side;
    if (hs === 'top' && ms !== 'bottom') stubs.set(c.id, { host: host.id, hostPort: theirs.port, port: mine.port, kind: 'top' });
    else if (hs === 'left' || hs === 'right') stubs.set(c.id, { host: host.id, hostPort: theirs.port, port: mine.port, kind: hs });
  }
  // A stub hung on another stub (two loads wired together) is laid out as an ordinary element.
  for (const [id, s] of [...stubs]) if (stubs.has(s.host)) stubs.delete(id);
  const regularIds = new Set(comps.filter((c) => !parkedSet.has(c.id) && !stubs.has(c.id)).map((c) => c.id));
  return { width, height, port, room, labelH, rText, portLbl, nameW, wires, wiresOf, vlinks, parkedIds, stubs, regularIds };
}

function layoutOnce(setup: Setup, o: TidyOptions, plan: Plan, S: Static): Layout {
  const snap = (v: number) => Math.round(v / o.grid) * o.grid;
  const snapUp = (v: number) => Math.ceil(v / o.grid - 1e-9) * o.grid;
  const snapDown = (v: number) => Math.floor(v / o.grid + 1e-9) * o.grid;
  const fine = (v: number) => Math.round(v * 1000) / 1000;
  const stageIdx = new Map(setup.stages.map((s, i) => [s.id, i]));
  // Elements whose stage is unknown are left where they are.
  const comps = setup.components.filter((c) => stageIdx.has(c.stage));
  const byId = new Map(comps.map((c) => [c.id, c]));
  const { width, height, port, room, labelH, rText, portLbl, nameW, wires, wiresOf, vlinks, stubs } = S;
  const W = (id: string) => width.get(id)!;
  const Hh = (id: string) => height.get(id)!;
  const cx = (c: Instance) => c.position.x + W(c.id) / 2;
  const cy = (c: Instance) => c.position.y + Hh(c.id) / 2;
  const parked = S.parkedIds.map((id) => byId.get(id)!);
  const regular = comps.filter((c) => S.regularIds.has(c.id));
  const isRegular = S.regularIds;

  // ── 2. rows per stage ────────────────────────────────────────────────
  const rowOf = new Map<string, number>();
  const rowCount = new Map<string, number>();
  /** Index of the first stage each line has an element in (where the line's head is). */
  const firstStage = new Map<string, number>();
  for (const c of regular) {
    if (c.line) firstStage.set(c.line, Math.min(firstStage.get(c.line) ?? Infinity, stageIdx.get(c.stage)!));
  }
  for (const st of setup.stages) {
    const ms = regular.filter((c) => c.stage === st.id);
    const inStage = new Set(ms.map((c) => c.id));
    const succ = new Map<string, string[]>(ms.map((c) => [c.id, []]));
    const reaches = (from: string, to: string) => {
      const seen = new Set<string>([from]);
      const stack = [from];
      while (stack.length) {
        const v = stack.pop()!;
        if (v === to) return true;
        for (const n of succ.get(v)!) if (!seen.has(n)) { seen.add(n); stack.push(n); }
      }
      return false;
    };
    const edges: [string, string][] = [];
    const addEdge = (u: string, v: string) => {
      if (u === v || succ.get(u)!.includes(v) || reaches(v, u)) return;
      succ.get(u)!.push(v); edges.push([u, v]);
    };
    const constrained = new Set<string>();
    for (const w of wires) {
      const a = w.from.component, b = w.to.component;
      if (!inStage.has(a) || !inStage.has(b)) continue;
      const sgn = belowSign(port(a, w.from.port).side, port(b, w.to.port).side);
      if (sgn > 0) addEdge(a, b); else if (sgn < 0) addEdge(b, a);
      if (sgn) { constrained.add(a); constrained.add(b); }
    }
    const lines = new Map<string, Instance[]>();
    for (const c of ms) if (c.line) lines.set(c.line, [...(lines.get(c.line) ?? []), c]);
    const byY = (a: Instance, b: Instance) => cy(a) - cy(b) || cmp(a.id, b.id);
    for (const l of lines.values()) {
      l.sort(byY);
      for (let i = 1; i < l.length; i++) addEdge(l[i - 1].id, l[i].id);
    }
    const row = new Map(ms.map((c) => [c.id, 0]));
    const relax = () => {
      for (let it = 0, changed = true; changed && it < 4 * ms.length + 4; it++) {
        changed = false;
        for (const [u, v] of edges) if (row.get(v)! < row.get(u)! + 1) { row.set(v, row.get(u)! + 1); changed = true; }
        for (const l of lines.values()) {
          const s = [...l].sort((a, b) => row.get(a.id)! - row.get(b.id)! || byY(a, b));
          for (let i = 1; i < s.length; i++) {
            if (row.get(s[i].id)! <= row.get(s[i - 1].id)!) { row.set(s[i].id, row.get(s[i - 1].id)! + 1); changed = true; }
          }
        }
      }
    };
    relax();
    // elements moved down because a wire into their side port would otherwise run through a box (see tidyPass)
    const bumped = ms.filter((c) => plan.rowBump?.get(c.id));
    if (bumped.length) { for (const c of bumped) row.set(c.id, row.get(c.id)! + plan.rowBump!.get(c.id)!); relax(); }
    // RT equipment above the lines (first stage only): the heads of the lines that start here (their RT terminals,
    // DC connectors) share one row, below everything that feeds them; an element off the lines that only feeds
    // others (an instrument) sits in the row right above the highest element it feeds, not at the stage top.
    const rtStage = stageIdx.get(st.id) === 0;
    const heads = !rtStage ? [] : [...lines.entries()].filter(([l]) => firstStage.get(l) === 0)
      .map(([, l]) => l.reduce((a, b) => (row.get(b.id)! < row.get(a.id)! ? b : a)).id);
    const preds = new Set(edges.map(([, v]) => v));
    const sources = !rtStage ? [] : ms.filter((c) => !c.line && !preds.has(c.id) && succ.get(c.id)!.length).map((c) => c.id).sort(cmp);
    for (let it = 0; it < 8 && (heads.length > 1 || sources.length); it++) {
      let changed = false;
      const top = Math.max(-1, ...heads.map((id) => row.get(id)!));
      for (const id of heads) if (row.get(id)! < top) { row.set(id, top); changed = true; }
      if (changed) relax();
      for (const id of sources) {
        const r = Math.min(...succ.get(id)!.map((v) => row.get(v)!)) - 1;
        if (r > row.get(id)!) { row.set(id, r); changed = true; }
      }
      if (!changed) break;
    }
    // An element linked only side-to-side (e.g. a pump source into a paramp's side port) shares its partner's row.
    for (const c of ms) {
      if (c.line || constrained.has(c.id)) continue;
      const partner = (wiresOf.get(c.id) ?? []).map((w) => ends(w, c.id)[1].component).filter((p) => inStage.has(p)).sort(cmp)[0];
      if (partner !== undefined) row.set(c.id, row.get(partner)!);
    }
    const used = [...new Set(row.values())].sort((a, b) => a - b);
    const compact = new Map(used.map((r, i) => [r, i]));
    for (const [id, r] of row) rowOf.set(id, compact.get(r)!);
    let n = used.length;
    // Stubs (slots: see stubAttempts): the host's row (side stubs only), the row above the host, or a new row
    // inserted right above it (everything from the host's row down moves one row; stubs placed before move with
    // their hosts).
    const here = [...stubs.keys()].filter((id) => byId.get(id)!.stage === st.id).sort(cmp);
    const placed: string[] = [];
    for (const id of here) {
      const s = stubs.get(id)!, rh = rowOf.get(s.host)!;
      const a = plan.stubAttempt.get(id) ?? 0;
      const slot = s.kind === 'top' ? (a < 2 ? 'above' : 'new') : a === 0 ? 'host' : a === 1 ? 'above' : 'new';
      if (slot === 'host') rowOf.set(id, rh);
      else if (rh >= 1 && slot === 'above') rowOf.set(id, rh - 1);
      else {
        const moves = (m: string) => rowOf.get(stubs.has(m) ? stubs.get(m)!.host : m)! >= rh;
        for (const m of [...ms.map((c) => c.id), ...placed].filter(moves)) rowOf.set(m, rowOf.get(m)! + 1);
        rowOf.set(id, rh);
        n++;
      }
      placed.push(id);
    }
    rowCount.set(st.id, n);
  }
  const ROWS_PER_STAGE = 1000;
  const gr = (id: string) => stageIdx.get(byId.get(id)!.stage)! * ROWS_PER_STAGE + rowOf.get(id)!;

  // ── 3. units ─────────────────────────────────────────────────────────
  const units: Unit[] = [];
  const unitOf = new Map<string, Unit>();
  const newUnit = (key: string, line?: string): Unit => {
    const u: Unit = { key, line, members: [], rel: new Map(), ext: new Map() };
    units.push(u);
    return u;
  };
  const join = (u: Unit, id: string, rel: number) => { u.members.push(id); u.rel.set(id, rel); unitOf.set(id, u); };
  const byGr = (a: string, b: string) => gr(a) - gr(b) || cmp(a, b);
  const centred = (id: string) => snap(NODE_H / 2 - W(id) / 2);

  // 3a. line units, in line order (given, else current left → right).
  const lineMembers = new Map<string, Instance[]>();
  for (const c of regular) if (c.line) lineMembers.set(c.line, [...(lineMembers.get(c.line) ?? []), c]);
  const meanX = (l: string) => lineMembers.get(l)!.reduce((s, c) => s + cx(c), 0) / lineMembers.get(l)!.length;
  const natural = [...lineMembers.keys()].sort((a, b) => meanX(a) - meanX(b) || cmp(a, b));
  const lineOrder = plan.lineOrder
    ? [...plan.lineOrder.filter((l) => lineMembers.has(l)), ...natural.filter((l) => !plan.lineOrder!.includes(l))]
    : natural;
  lineOrder.forEach((line, rank) => {
    const u = newUnit(`L:${line}`, line);
    u.rank = rank;
    const ms = lineMembers.get(line)!.map((c) => c.id).sort(byGr);
    for (const id of ms) {
      // aligned under the nearest member above that it is wired to; else its port above the member below; else centred
      const above = vlinks.filter((l) => l.lower === id && u.rel.has(l.upper)).sort((p, q) => gr(q.upper) - gr(p.upper) || cmp(p.id, q.id))[0];
      const below = vlinks.filter((l) => l.upper === id && ms.includes(l.lower) && gr(l.lower) > gr(id)).sort((p, q) => gr(p.lower) - gr(q.lower) || cmp(p.id, q.id))[0];
      let x: number;
      if (above) x = fine(u.rel.get(above.upper)! + port(above.upper, above.upperPort).x - port(id, above.lowerPort).x);
      else if (below) x = fine(NODE_H / 2 - port(id, below.upperPort).x);
      else x = centred(id);
      join(u, id, x);
    }
  });

  // 3b. other elements, top to bottom: hung under / above one unit, a fan-out group, or a free unit of their own.
  const rowsOf = (u: Unit) => new Set(u.members.map(gr));
  /** Side-port feeders must be on the side of the port they enter (known for line units only). */
  const sideOK = (id: string, u: Unit) => {
    for (const w of wiresOf.get(id) ?? []) {
      const [mine, other] = ends(w, id);
      const s = port(id, mine.port).side;
      if (s !== 'left' && s !== 'right') continue;
      const v = unitOf.get(other.component);
      if (!v) continue;
      if (v === u) return false;
      if (v.rank === undefined || u.rank === undefined) continue;
      if (s === 'left' ? v.rank > u.rank : v.rank < u.rank) return false;
    }
    return true;
  };
  const others = regular.filter((c) => !c.line).map((c) => c.id).sort((a, b) => gr(a) - gr(b) || cx(byId.get(a)!) - cx(byId.get(b)!) || cmp(a, b));
  const upsOf = (id: string) => vlinks.filter((l) => l.lower === id && unitOf.has(l.upper) && gr(l.upper) < gr(id));
  // 3b'. chains above the head of a line (RT equipment: instrument → mixer → amplifier → terminal): stacked straight
  // above the column, port to port, as long as each element feeds only the one below it. An element that feeds
  // several (an instrument on two lines) ends the chain and is placed as a free unit below.
  for (const u of units.filter((x) => x.line !== undefined)) {
    let cur = u.members[0];
    if (firstStage.get(u.line!) !== stageIdx.get(byId.get(cur)!.stage)) continue;
    for (;;) {
      const ups = vlinks.filter((l) => l.lower === cur && isRegular.has(l.upper) && !unitOf.has(l.upper) &&
        !byId.get(l.upper)!.line && gr(l.upper) < gr(cur));
      const parents = [...new Set(ups.map((l) => l.upper))];
      if (parents.length !== 1) break;
      const p = parents[0];
      const kids = new Set(vlinks.filter((l) => l.upper === p).map((l) => l.lower));
      if (kids.size !== 1 || rowsOf(u).has(gr(p)) || !sideOK(p, u)) break;
      const l = ups.sort((a, b) => port(cur, a.lowerPort).x - port(cur, b.lowerPort).x || cmp(a.id, b.id))[0];
      join(u, p, fine(u.rel.get(cur)! + port(cur, l.lowerPort).x - port(p, l.upperPort).x));
      cur = p;
    }
  }
  for (const id of others) {
    if (unitOf.has(id)) continue;
    const ups = upsOf(id);
    const parents = [...new Set(ups.map((l) => l.upper))];
    if (parents.length === 1) {
      const p = parents[0];
      const sibs = others.filter((e) => !unitOf.has(e) && gr(e) === gr(id) && upsOf(e).length && upsOf(e).every((l) => l.upper === p));
      if (sibs.length >= 2) {
        // fan-out: one free unit, members in the order of the host's ports, side by side
        const firstPort = (e: string) => Math.min(...upsOf(e).map((l) => port(p, l.upperPort).x));
        sibs.sort((a, b) => firstPort(a) - firstPort(b) || cmp(a, b));
        const u = newUnit(`F:${sibs[0]}`);
        let x = 0;
        for (const e of sibs) {
          const left = Math.min(0, portLbl.get(e)?.[0] ?? 0);
          x = fine(x - left);
          join(u, e, x);
          x = x + W(e) + Math.max(rText.get(e)! + room.get(e)!, portLbl.get(e)?.[1] ? portLbl.get(e)![1] - W(e) : 0) + o.gap;
        }
        continue;
      }
      const pu = unitOf.get(p)!;
      if (!rowsOf(pu).has(gr(id)) && sideOK(id, pu)) {
        const l = ups.sort((a, b) => port(p, a.upperPort).x - port(p, b.upperPort).x || cmp(a.id, b.id))[0];
        join(pu, id, fine(pu.rel.get(p)! + port(p, l.upperPort).x - port(id, l.lowerPort).x));
        continue;
      }
    } else if (!parents.length) {
      // nothing above: hang it above the single element it feeds from its bottom port, if that slot is free
      const downs = vlinks.filter((l) => l.upper === id && unitOf.has(l.lower) && gr(l.lower) > gr(id));
      const kids = [...new Set(downs.map((l) => l.lower))];
      if (kids.length === 1) {
        const k = kids[0], ku = unitOf.get(k)!;
        if (!rowsOf(ku).has(gr(id)) && sideOK(id, ku)) {
          const l = downs.sort((a, b) => cmp(a.id, b.id))[0];
          join(ku, id, fine(ku.rel.get(k)! + port(k, l.lowerPort).x - port(id, l.upperPort).x));
          continue;
        }
      }
    }
    join(newUnit(`F:${id}`), id, centred(id));
  }

  // ── 4. stubs beside their hosts ──────────────────────────────────────
  const stubLeft = (id: string) => {
    const s = stubs.get(id)!;
    if (s.kind !== 'top') return s.kind === 'left';
    const portSide = port(s.host, s.hostPort).x <= W(s.host) / 2;
    return (plan.stubAttempt.get(id) ?? 0) % 2 ? !portSide : portSide;
  };
  /** Interval of a member in its row (box, outside port names, label), relative to the unit origin. */
  const span = (u: Unit, id: string): [number, number] => {
    const x = u.rel.get(id)!, pl = portLbl.get(id);
    let l = x, r = x + W(id) + rText.get(id)! + room.get(id)!;
    if (pl) { l = Math.min(l, x + pl[0]); r = Math.max(r, x + pl[1]); }
    const nw = nameW.get(id)!;
    if (nw) { l = Math.min(l, x + W(id) / 2 - nw / 2); r = Math.max(r, x + W(id) / 2 + nw / 2); }
    return [l, r];
  };
  const addExt = (u: Unit, row: number, l: number, r: number) => {
    const e = u.ext.get(row);
    u.ext.set(row, e ? [Math.min(e[0], l), Math.max(e[1], r)] : [l, r]);
  };
  const allRows = [...new Set([...regular, ...comps.filter((c) => stubs.has(c.id))].map((c) => gr(c.id)))].sort((a, b) => a - b);
  const between = (a: number, b: number) => allRows.filter((r) => r > a && r < b);
  const half = o.trackSpacing / 2;
  for (const u of units) {
    u.members.sort(byGr);
    // members and the unit's own vertical wires
    for (const id of u.members) { const [l, r] = span(u, id); addExt(u, gr(id), l, r); }
    for (let i = 1; i < u.members.length; i++) {
      const a = u.members[i - 1], b = u.members[i];
      const l = vlinks.find((v) => v.upper === a && v.lower === b);
      const wx = l ? u.rel.get(a)! + port(a, l.upperPort).x : u.rel.get(a)! + W(a) / 2;
      for (const r of between(gr(a), gr(b))) addExt(u, r, wx - half, wx + half);
    }
    // vertical runs of wires leaving a member's bottom port for an element of another unit further down
    for (const id of u.members) {
      for (const w of wiresOf.get(id) ?? []) {
        const [mine, other] = ends(w, id);
        if (port(id, mine.port).side !== 'bottom' || !isRegular.has(other.component) || unitOf.get(other.component) === u) continue;
        const g = gr(other.component);
        if (g <= gr(id)) continue;
        const x = u.rel.get(id)! + port(id, mine.port).x;
        const os = port(other.component, other.port).side;
        for (const r of [...between(gr(id), g), ...(os === 'left' || os === 'right' ? [g] : [])]) addExt(u, r, x - half, x + half);
      }
    }
  }
  // stubs: positions relative to the host's unit, then their intervals
  for (const [id, s] of [...stubs].sort((a, b) => cmp(a[0], b[0]))) {
    const u = unitOf.get(s.host)!;
    const hx = u.rel.get(s.host)!;
    const hostPortX = hx + port(s.host, s.hostPort).x;
    const row = gr(id);
    let x: number;
    if (s.kind === 'top') {
      // clear of the wires into the host's other top ports, of the host port's own vertical and of the unit's
      // content in the stub's row (boxes, labels, wires)
      const tops = (wiresOf.get(s.host) ?? []).map((w) => ends(w, s.host)[0]).filter((e) => e.port !== s.hostPort && port(s.host, e.port).side === 'top')
        .map((e) => hx + port(s.host, e.port).x);
      const e = u.ext.get(row);
      if (stubLeft(id)) x = snapDown(Math.min(hostPortX, ...tops, e ? e[0] - o.gap + o.stubGap : Infinity) - o.stubGap - W(id));
      else x = snapUp(Math.max(hostPortX, ...tops, e ? e[1] + o.gap - o.stubGap : -Infinity) + o.stubGap);
    } else {
      // beside the host's side; in another row than the host's also clear of the unit's content there, with the
      // row's interval reaching to the host's side (the stub's wire runs up beside the host)
      const other = row !== gr(s.host), e = other ? u.ext.get(row) : undefined;
      if (s.kind === 'left') {
        x = snapDown(Math.min(hx + Math.min(0, portLbl.get(s.host)?.[0] ?? 0) - o.sideGap, e ? e[0] - o.gap : Infinity)
          - W(id) - rText.get(id)! - room.get(id)!);
        if (other) addExt(u, row, x, hx);
      } else {
        const r0 = hx + W(s.host) + rText.get(s.host)! + room.get(s.host)!;
        x = snapUp(Math.max(r0 + o.gap, e ? e[1] + o.gap : -Infinity));
        if (other) addExt(u, row, r0, x);
      }
    }
    u.rel.set(id, x);
    unitOf.set(id, u);
    const [l, r] = span(u, id);
    addExt(u, row, l, r);
  }

  // ── 5. x: pack units left → right ────────────────────────────────────
  const lineUnits = units.filter((u) => u.line !== undefined);
  const freeUnits = units.filter((u) => u.line === undefined);
  const extL = (u: Unit) => Math.min(...[...u.ext.values()].map((e) => e[0]));
  // explicit side constraints: pos(b) ≥ pos(a) + d
  const sideCons: { a: Unit; b: Unit; d: number }[] = [];
  for (const w of wires) {
    for (const [mine, other] of [[w.from, w.to], [w.to, w.from]]) {
      const ms = port(mine.component, mine.port).side;
      if (ms !== 'left' && ms !== 'right') continue;
      const um = unitOf.get(mine.component), uo = unitOf.get(other.component);
      if (!um || !uo || um === uo) continue;
      const ox = uo.rel.get(other.component)! + port(other.component, other.port).x;
      const mx = um.rel.get(mine.component)!;
      if (ms === 'left') sideCons.push({ a: uo, b: um, d: ox + o.sideGap - mx });
      else sideCons.push({ a: um, b: uo, d: mx + W(mine.component) + o.sideGap - ox });
    }
  }
  /** Where a free unit wants to be, from the positions `pos` of the units it is wired to. */
  const desiredOf = (u: Unit, pos: Map<Unit, number>, rightEdge: number): number => {
    let num = 0, den = 0, lo = -Infinity, hi = Infinity;
    for (const id of u.members) {
      for (const w of wiresOf.get(id) ?? []) {
        const [mine, other] = ends(w, id);
        const v = unitOf.get(other.component);
        if (!v || v === u || !pos.has(v)) continue;
        const tx = pos.get(v)! + v.rel.get(other.component)! + port(other.component, other.port).x;
        const ms = port(id, mine.port).side, ts = port(other.component, other.port).side;
        const mx = u.rel.get(id)! + port(id, mine.port).x;
        if (ms === 'left') lo = Math.max(lo, tx + o.sideGap - u.rel.get(id)!);
        else if (ms === 'right') hi = Math.min(hi, tx - o.sideGap - u.rel.get(id)! - W(id));
        else {
          const wt = ms === 'top' && ts === 'bottom' ? 1 : ms === 'bottom' && ts === 'top' ? 0.5 : 0.25;
          num += wt * (tx - mx); den += wt;
        }
      }
    }
    let d = den ? num / den : lo > -Infinity ? lo : hi < Infinity ? hi : rightEdge - extL(u) + o.colPitch / 2;
    if (lo > hi) d = lo;
    else d = Math.min(Math.max(d, lo), hi);
    return d;
  };
  const place = (seq: Unit[], desired: Map<Unit, number>): Map<Unit, number> => {
    const pos = new Map<Unit, number>();
    const done: Unit[] = [];
    let prevLine: Unit | undefined;
    for (const u of seq) {
      let lb = -Infinity;
      for (const v of done) {
        for (const [row, [l]] of u.ext) {
          const e = v.ext.get(row);
          if (e) lb = Math.max(lb, pos.get(v)! + e[1] + o.gap - l);
        }
      }
      for (const c of sideCons) if (c.b === u && pos.has(c.a)) lb = Math.max(lb, pos.get(c.a)! + c.d);
      let x: number;
      if (u.line !== undefined) {
        if (prevLine) lb = Math.max(lb, pos.get(prevLine)! + o.colPitch);
        x = lb === -Infinity ? snap(o.originX - extL(u)) : snapUp(lb);
        prevLine = u;
      } else {
        const d = desired.get(u)!;
        x = lb > d ? snapUp(lb) : fine(d);
      }
      pos.set(u, x);
      done.push(u);
    }
    return pos;
  };
  const rightEdgeOf = (pos: Map<Unit, number>) => Math.max(o.originX, ...[...pos].map(([u, x]) => x + Math.max(...[...u.ext.values()].map((e) => e[1]))));
  let pos = place(lineUnits, new Map());
  for (let pass = 0; pass < 6 && freeUnits.length; pass++) {
    const desired = new Map<Unit, number>();
    const re = rightEdgeOf(pos);
    for (const u of freeUnits) desired.set(u, desiredOf(u, pos, re));
    const key = (u: Unit) => u.line !== undefined ? pos.get(u)! + NODE_H / 2
      : desired.get(u)! + (u.rel.get(u.members[0])! + W(u.members[0]) / 2);
    const seq = [...units].sort((a, b) => key(a) - key(b) || (a.line !== undefined ? 0 : 1) - (b.line !== undefined ? 0 : 1) || cmp(a.key, b.key));
    const next = place(seq, desired);
    const same = next.size === pos.size && [...next].every(([u, x]) => pos.get(u) === x);
    pos = next;
    if (same) break;
  }
  // left edge of the drawing at originX (a grid multiple, so snapped origins stay on the grid)
  const minLeft = Math.min(...[...pos].map(([u, x]) => x + extL(u)));
  const shift = units.length ? snap(o.originX - minLeft) : 0;
  for (const u of units) pos.set(u, pos.get(u)! + shift);

  // ── 7. parking at the right edge of each stage ───────────────────────
  const parkX = new Map<string, number>();
  for (const st of setup.stages) {
    const here = parked.filter((c) => c.stage === st.id);
    if (!here.length) continue;
    const s = stageIdx.get(st.id)!;
    let edge = -Infinity;
    for (const u of units) for (const [row, e] of u.ext) if (Math.floor(row / ROWS_PER_STAGE) === s) edge = Math.max(edge, pos.get(u)! + e[1]);
    if (edge === -Infinity) edge = rightEdgeOf(pos);
    const n = Math.max(1, rowCount.get(st.id) ?? 0);
    const colW = Math.max(...here.map((c) => W(c.id) + rText.get(c.id)! + room.get(c.id)!)) + o.gap;
    let x0 = snapUp(edge + 2 * o.gap);
    here.forEach((c, i) => {
      const left = Math.min(0, portLbl.get(c.id)?.[0] ?? 0);
      parkX.set(c.id, snapUp(x0 + Math.floor(i / n) * colW - left));
      rowOf.set(c.id, i % n);
    });
    rowCount.set(st.id, Math.max(rowCount.get(st.id) ?? 0, Math.min(n, here.length)));
  }
  const xOf = (id: string) => (parkX.has(id) ? parkX.get(id)! : pos.get(unitOf.get(id)!)! + unitOf.get(id)!.rel.get(id)!);

  // ── 8. y: rows, gaps for wire runs, stage heights ────────────────────
  const absPort = (id: string, p: string) => xOf(id) + port(id, p).x;
  const rowTop = new Map<string, number[]>();
  const stages: Stage[] = setup.stages.map((st) => {
    const n = rowCount.get(st.id) ?? 0;
    const inRow = Array.from({ length: n }, () => [] as string[]);
    for (const c of comps) if (c.stage === st.id && rowOf.has(c.id)) inRow[rowOf.get(c.id)!].push(c.id);
    const H = inRow.map((ids) => Math.max(NODE_H, ...ids.map(Hh)));
    const above = inRow.map((ids) => Math.max(0, ...ids.map((id) => Math.max(labelH.get(id)! / 2 - Hh(id) / 2, nameW.get(id)! ? o.lineNameHeight : 0))));
    const below = inRow.map((ids, r) => Math.max(0, ...ids.map((id) => Hh(id) / 2 + labelH.get(id)! / 2 - H[r])));
    // horizontal runs into each row: wires bottom → top port whose ends are not aligned
    const jogs = Array.from({ length: n }, () => 0);
    for (const l of vlinks) {
      const v = byId.get(l.lower)!;
      if (v.stage !== st.id || !rowOf.has(l.lower) || !rowOf.has(l.upper)) continue;
      if (Math.abs(absPort(l.upper, l.upperPort) - absPort(l.lower, l.lowerPort)) > 0.05) jogs[rowOf.get(l.lower)!]++;
    }
    const tops: number[] = [];
    let t = 0;
    for (let r = 0; r < n; r++) {
      const runs = jogs[r] ? (jogs[r] + 1) * o.trackSpacing : 0;
      if (r === 0) t = snapUp(Math.max(o.padTop, above[0], runs));
      else t = snapUp(t + H[r - 1] + below[r - 1] + Math.max(o.rowPitch - NODE_H, runs) + above[r]);
      tops.push(t);
    }
    rowTop.set(st.id, tops);
    const minH = typeof o.minStageHeight === 'function' ? o.minStageHeight(st) : o.minStageHeight;
    const fit = n ? snapUp(tops[n - 1] + H[n - 1] + Math.max(below[n - 1], o.padBottom)) : 0;
    return { ...st, height: Math.max(snapUp(minH), fit) };
  });
  const laidOut: Setup = { ...setup, stages };
  const yOf = (c: Instance) => snap(stageTop(c.stage, laidOut) + rowTop.get(c.stage)![rowOf.get(c.id)!]);

  const result: Setup = {
    ...laidOut,
    components: setup.components.map((c) =>
      byId.has(c.id) ? { ...c, position: { x: round1(xOf(c.id)), y: yOf(c) } } : c),
  };
  // lines wired to something outside their own column (candidates for reordering)
  const linked = new Set<string>();
  for (const w of wires) {
    const a = unitOf.get(w.from.component), b = unitOf.get(w.to.component);
    if (a && b && a !== b) for (const u of [a, b]) if (u.line !== undefined) linked.add(u.line);
  }
  return { result, stubs, lineOrder, linked };
}
