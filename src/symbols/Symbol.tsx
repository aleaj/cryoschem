/**
 * Schematic symbols as pure SVG <g> content, stroke/fill = currentColor only.
 * Kept free of HTML/CSS so the same symbols can be reused by the (planned) SVG/PDF exporter
 * (react-dom/server) and work in light, dark and print.
 *
 * Coordinate system: the node box is W × Hn units (layout/geometry.ts nodeSize; Hn = 44 unless a side
 * has more than three ports). Normal symbols are drawn in 44 × 44 and centred in the box; native symbols
 * (switch, device, dcbreakout, dcconnector, the RT instruments) are drawn at the box width (device and
 * instruments also at the box height).
 * Ports sit on the box edges: top y=0, bottom y=Hn, left x=0, right x=W, at offset × W (top/bottom)
 * or offset × Hn (left/right), default 0.5. Every lead ends exactly on its port.
 *
 * Visual language: outline stroke 1.5, inner detail 1.1, round joins/caps, standard body rectangle
 * x 9–35, y 8–36, rx 3, with a faint body fill (currentColor at 6 %).
 *
 * No `vector-effect: non-scaling-stroke`: symbols are no longer stretched non-uniformly, and a
 * non-scaling stroke would stay constant while the React Flow zoom scales the edges (strokes then
 * mismatch at any zoom ≠ 1); PDF/SVG converters also support vector-effect poorly.
 *
 * Flipped mounting mirrors the glyph top↔bottom (the node mirrors its port sides the same way),
 * so side leads (paramp pump, coupler arm, bias-tee DC) stay on their port and a flipped
 * circulator correctly shows the reversed circulation sense. Text marks (instrument names, see `mark`) are
 * mirrored back so they stay readable on a flipped element.
 */
import { cloneElement, Fragment, isValidElement, useMemo, type ReactElement, type ReactNode, type SVGAttributes } from 'react';
import { normalizeSymbolSvgCached } from './customSvg';

/** The part of a port definition a symbol needs to draw its leads (model/types.ts PortDef is compatible). */
export interface GlyphPort { side: 'top' | 'bottom' | 'left' | 'right'; offset?: number; kind?: string }

export const SYMBOL_SIZE = 44;
const H = SYMBOL_SIZE;

type P = SVGAttributes<SVGElement>;
const O: P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round' };
const D: P = { ...O, strokeWidth: 1.1 };
const BODY: P = { ...O, fill: 'currentColor', fillOpacity: 0.06 };
const DOT: P = { fill: 'currentColor', stroke: 'none' };

const f = (n: number) => Math.round(n * 100) / 100;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Standard body and vertical leads (port 1 top, port 2 bottom at x = 22). */
const box = <rect x={9} y={8} width={26} height={28} rx={3} {...BODY} />;
const leadTop = (y = 8, x = 22) => <line x1={x} y1={0} x2={x} y2={y} {...O} />;
const leadBot = (y = 36, x = 22) => <line x1={x} y1={y} x2={x} y2={H} {...O} />;
const leadsV = <>{leadTop()}{leadBot()}</>;

/** Multi-conductor DC bus lead: two close parallel lines centred on the port. */
const bus = (y1: number, y2: number, x = 22) => (
  <><line x1={x - 1.6} y1={y1} x2={x - 1.6} y2={y2} {...D} /><line x1={x + 1.6} y1={y1} x2={x + 1.6} y2={y2} {...D} /></>
);

/** Vertical resistor zig-zag from y0 to y1 at x, `n` full periods, half-amplitude a. */
function zigzag(x: number, y0: number, y1: number, n = 3, a = 5, move = true) {
  const k = n * 2, dy = (y1 - y0) / (k + 1);
  const pts = [`${x} ${y0}`];
  for (let i = 0; i < k; i++) pts.push(`${f(x + (i % 2 === 0 ? a : -a))} ${f(y0 + dy * (i + 1))}`);
  pts.push(`${x} ${y1}`);
  return `${move ? 'M' : 'L'}${pts.join(' L')}`;
}

/**
 * Curved arrow inside a circle, running counter-clockwise *as seen on screen* from angle a0 to a1
 * (degrees, mathematical convention: 0 = right, 90 = up, a1 > a0). Arrowhead is a filled triangle.
 */
function ccwArrow(cx: number, cy: number, r: number, a0: number, a1: number, head: number) {
  const p = (a: number) => [cx + r * Math.cos(rad(a)), cy - r * Math.sin(rad(a))];
  const aEnd = a1 - (head / r) * (180 / Math.PI) * 0.9;
  const [x0, y0] = p(a0), [xe, ye] = p(aEnd), [tx, ty] = p(a1);
  const t = [-Math.sin(rad(a1)), -Math.cos(rad(a1))]; // screen tangent, CCW direction
  const n = [Math.cos(rad(a1)), -Math.sin(rad(a1))]; // screen outward normal
  const bx = tx - head * t[0], by = ty - head * t[1], w = head * 0.55;
  const large = aEnd - a0 > 180 ? 1 : 0;
  return (
    <>
      <path d={`M${f(x0)} ${f(y0)} A${r} ${r} 0 ${large} 0 ${f(xe)} ${f(ye)}`} {...D} />
      <path d={`M${f(tx)} ${f(ty)} L${f(bx + w * n[0])} ${f(by + w * n[1])} L${f(bx - w * n[0])} ${f(by - w * n[1])} Z`}
        fill="currentColor" stroke="currentColor" strokeWidth={0.6} strokeLinejoin="round" />
    </>
  );
}

/** 45° hatch lines (lower-left → upper-right) clipped analytically to a rectangle. */
function hatch(x0: number, y0: number, x1: number, y1: number, step: number) {
  const segs: string[] = [];
  for (let c = x0 + y0 + step / 2; c < x1 + y1; c += step) {
    const xa = Math.max(x0, c - y1), xb = Math.min(x1, c - y0);
    if (xb - xa > 0.3) segs.push(`M${f(xa)} ${f(c - xa)} L${f(xb)} ${f(c - xb)}`);
  }
  return segs.join(' ');
}

/** Filled arrowhead pointing down with its tip at (x, y). */
const headDown = (x: number, y: number, s = 3.2) =>
  <path d={`M${x} ${y} L${f(x - s * 0.62)} ${f(y - s)} L${f(x + s * 0.62)} ${f(y - s)} Z`} fill="currentColor" stroke="currentColor" strokeWidth={0.6} strokeLinejoin="round" />;

/**
 * Solenoid seen from the side: a helix with its axis horizontal from x0 to x1 at height yc, radius R, `turns` turns,
 * turned slightly towards the viewer (`tilt` = horizontal half-width of a turn) so the turns read as loops. Front
 * half of each turn drawn as an outline, back half thin and faint. Starts and ends at the top (`bottom`: the bottom)
 * of the first / last turn (start, end). Sampled 16 points per turn, joined by Catmull-Rom cubic Béziers.
 */
function helix(x0: number, x1: number, yc: number, R: number, turns: number, tilt: number, bottom = false) {
  const pitch = (x1 - x0 - 2 * tilt) / turns, n = 16 * turns;
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * turns * 2 * Math.PI + (bottom ? Math.PI : 0);
    return { t, x: x0 + tilt + (pitch * (t - (bottom ? Math.PI : 0))) / (2 * Math.PI) + tilt * Math.sin(t), y: yc - R * Math.cos(t) };
  });
  let front = '', back = '';
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(n, i + 2)];
    const seg = `M${f(b.x)} ${f(b.y)} C${f(b.x + (c.x - a.x) / 6)} ${f(b.y + (c.y - a.y) / 6)} ${f(c.x - (d.x - b.x) / 6)} ${f(c.y - (d.y - b.y) / 6)} ${f(c.x)} ${f(c.y)}`;
    if (Math.sin((b.t + c.t) / 2) >= 0) front += seg; else back += seg;
  }
  return { front, back, start: pts[0], end: pts[n] };
}

/** Helix drawing (see helix): back strands thin and faint, front strands as outline. */
const helixPaths = (h: ReturnType<typeof helix>, strokeWidth = 1.5) => (
  <>
    <path d={h.back} {...D} strokeWidth={0.8} strokeOpacity={0.5} />
    <path d={h.front} {...O} strokeWidth={strokeWidth} />
  </>
);

/** The DC coil: 4 turns between x 8 and 36, axis at y 26 (dccoil symbol). */
const COIL = helix(8, 36, 26, 7.5, 4, 3.2);

/** Switch throws / device pads: from the port count when given, else recovered from the drawn width (App.tsx nodeWidth). */
const switchThrows = (W: number, ports?: number) => ports ? Math.max(1, ports - 1) : Math.max(2, Math.floor(W / 12 + 1e-6) - 1);
const devicePorts = (W: number, ports?: number) => ports ? Math.max(1, ports) : Math.max(2, Math.floor(W / 14 + 1e-6) - 1);

/**
 * Coil on a device (param `coil`): a solenoid across the chip between its two DC terminals (the 'dc-pin' ports, one
 * on the left and one on the right side). Each end is wired from its bond pad, past the terminal's name (written
 * inside the chip next to the pad), to the first / last turn: below the names, with the coil just under the
 * terminals' height, unless that does not fit above the bottom edge / pads, or the chip has bottom pads and no top
 * pads (then above the names, the coil higher).
 */
function deviceCoil(W: number, Hn: number, ps: GlyphPort[]) {
  const term = (side: GlyphPort['side']) => ps.filter((p) => p.side === side && p.kind === 'dc-pin');
  const l = term('left'), r = term('right');
  if (l.length !== 1 || r.length !== 1) return null;
  const yl = f((l[0].offset ?? 0.5) * Hn), yr = f((r[0].offset ?? 0.5) * Hn);
  const x0 = 30, x1 = W - 30, R = 4.6;
  if (x1 - x0 < 12) return null;
  const hasT = ps.some((p) => p.side === 'top'), hasB = ps.some((p) => p.side === 'bottom');
  const low = Math.max(yl, yr) + 6.5, floor = Hn - (hasB ? 17.9 : 4) - 2;
  const up = (hasB && !hasT) || low > floor;
  // leads run 6.5 from the terminal (clear of its name) and join the coil end tangentially
  const cy = up ? Math.min(yl, yr) - 6.5 + R : Math.max(yl, yr) + 6.5 - R;
  const h = helix(x0, x1, cy, R, Math.max(3, Math.round((x1 - x0) / 6)), 2, !up);
  const lead = (xPad: number, yPad: number, end: { x: number; y: number }) =>
    `M${f(xPad)} ${f(yPad + (up ? -2.6 : 2.6))} V${f(end.y)} H${f(end.x)}`;
  return (
    <g>
      {helixPaths(h, 1.3)}
      <path d={lead(15.7, yl, h.start)} {...D} strokeWidth={0.9} />
      <path d={lead(W - 15.7, yr, h.end)} {...D} strokeWidth={0.9} />
    </g>
  );
}

/** Isolator junction: circulator glyph with input top, output bottom and the third port loaded (right). */
function junction(cy: number) {
  const cx = 22, r = 5.4;
  return (
    <>
      <circle cx={cx} cy={cy} r={r} {...O} strokeWidth={1.2} />
      {ccwArrow(cx, cy, 2.9, 120, 390, 1.5)}
      <line x1={cx + r} y1={cy} x2={30.5} y2={cy} {...D} />
      <line x1={30.5} y1={cy - 2.2} x2={30.5} y2={cy + 2.2} {...O} />
    </>
  );
}

/** Positions along the box edge of the ports on one side (from `ports` when given). */
const along = (ports: GlyphPort[], side: GlyphPort['side'], len: number) =>
  ports.filter((p) => p.side === side).map((p) => f((p.offset ?? 0.5) * len));

/** Evenly spaced positions of n ports along an edge of length len (the port lists in componentTypes.ts). */
const even = (n: number, len: number) => Array.from({ length: n }, (_, i) => f(((i + 1) * len) / (n + 1)));

/** Pin-port positions of a DC breakout / connector: from `ports`, else from the port count (all but the bus port). */
const pairXs = (W: number, side: 'top' | 'bottom', pc: number | undefined, ports: GlyphPort[] | undefined) =>
  ports ? along(ports, side, W) : pc && pc > 1 && W > H ? even(pc - 1, W) : [];

/** Drawing function: box width W, total port count pc, box height Hn, port list (type sides, before flip), flip, flipH. */
type Draw = (W: number, pc: number | undefined, Hn: number, ports: GlyphPort[] | undefined, flip: boolean, flipH: boolean) => ReactElement;

/** Transform that mirrors a W × Hn box top↔bottom (flip) and/or left↔right (flipH) in place; '' for none. */
const mirrorTransform = (W: number, Hn: number, flip: boolean, flipH: boolean) =>
  flip || flipH ? `translate(${flipH ? f(W) : 0} ${flip ? f(Hn) : 0}) scale(${flipH ? -1 : 1} ${flip ? -1 : 1})` : '';

/**
 * A short text mark centred at (x, y). When the element is drawn mirrored (the whole glyph is mirrored top↔bottom
 * and/or left↔right), the text is mirrored back about the box centre so it still reads normally (its position is
 * then mirrored too).
 */
const mark = (text: string, x: number, y: number, W: number, Hn: number, flip: boolean, flipH: boolean, size = 9) => {
  const t = (
    <text x={f(x)} y={f(y + 0.35 * size)} fontSize={size} fontWeight={600} textAnchor="middle" fill="currentColor" stroke="none">{text}</text>
  );
  const tf = mirrorTransform(W, Hn, flip, flipH);
  return tf ? <g transform={tf}>{t}</g> : t;
};

/** Ports of an instrument when the caller gives none (palette icon): up to 4 evenly spaced on the bottom. */
const fallbackPorts = (pc: number | undefined): GlyphPort[] =>
  even(Math.max(1, Math.min(4, pc ?? 2)), 1).map((o) => ({ side: 'bottom' as const, offset: o }));

/**
 * Instrument front panel drawn at the box size: a panel rectangle, and per port a lead from the box edge to the
 * panel with a connector ring just inside it (a thin lead and no ring for DC pin terminals when `pin`).
 * Returns the panel rectangle so the caller can put a mark inside.
 */
function panel(W: number, Hn: number, ps: GlyphPort[], pin = false) {
  const has = (s: GlyphPort['side']) => ps.some((p) => p.side === s);
  const inT = has('top') ? 9 : 3, inB = has('bottom') ? 9 : 3, inL = has('left') ? 9 : 2, inR = has('right') ? 9 : 2;
  const x0 = inL, y0 = inT, x1 = W - inR, y1 = Hn - inB;
  const ring = (x: number, y: number) => <circle cx={f(x)} cy={f(y)} r={1.6} {...D} />;
  const lead = (k: string, x: number, y: number, xe: number, ye: number) => (
    <g key={k}>
      <line x1={f(x)} y1={f(y)} x2={f(xe)} y2={f(ye)} {...(pin ? D : O)} />
      {pin ? null : ring(x === xe ? x : xe + (x < xe ? 3.2 : -3.2), y === ye ? y : ye + (y < ye ? 3.2 : -3.2))}
    </g>
  );
  const g = (
    <>
      <rect x={x0} y={y0} width={f(x1 - x0)} height={f(y1 - y0)} rx={2.5} {...BODY} />
      {along(ps, 'top', W).map((x, i) => lead(`t${i}`, x, 0, x, y0))}
      {along(ps, 'bottom', W).map((x, i) => lead(`b${i}`, x, Hn, x, y1))}
      {along(ps, 'left', Hn).map((y, i) => lead(`l${i}`, 0, y, x0, y))}
      {along(ps, 'right', Hn).map((y, i) => lead(`r${i}`, W, y, x1, y))}
    </>
  );
  return { g, x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

/** Instrument with a text mark on its panel (VNA, OPX+, Octave, digitiser). */
const instrument = (text: string): Draw => (W, pc, Hn, ports, flip, flipH) => {
  const p = panel(W, Hn, ports ?? fallbackPorts(pc));
  return <>{p.g}{mark(text, p.cx, p.cy, W, Hn, flip, flipH, Math.min(9, (p.x1 - p.x0) / (0.62 * text.length + 0.6)))}</>;
};

/**
 * DC source: the standard source circle; one channel (two terminals at the bottom): a thin lead from the circle to
 * each terminal; several channels: a small circle on a panel with a thin lead per terminal.
 */
const dcSource = (inner: (cx: number, cy: number, r: number) => ReactNode): Draw => (W, pc, Hn, ports) => {
  const ps = ports ?? fallbackPorts(pc);
  if (ps.length <= 2 && W <= H && ps.every((p) => p.side === 'bottom')) {
    const xs = ps.length ? along(ps, 'bottom', W) : [22];
    return (
      <>
        <circle cx={22} cy={18} r={11} {...BODY} />
        {inner(22, 18, 11)}
        {xs.map((x) => <line key={x} x1={x} y1={f(18 + Math.sqrt(Math.max(0, 121 - (x - 22) ** 2)))} x2={x} y2={H} {...D} />)}
      </>
    );
  }
  const p = panel(W, Hn, ps, true);
  const r = Math.min(8, (p.y1 - p.y0) / 2 - 2.5);
  return <>{p.g}<circle cx={f(p.cx)} cy={f(p.cy)} r={f(r)} {...O} strokeWidth={1.2} />{inner(p.cx, p.cy, r)}</>;
};

/** Ideal mixer: circle with a cross. */
const mixer = (cx: number, cy: number, r: number, body = true) => {
  const k = r * 0.62;
  return (
    <>
      <circle cx={cx} cy={cy} r={r} {...(body ? BODY : O)} />
      <path d={`M${f(cx - k)} ${f(cy - k)} L${f(cx + k)} ${f(cy + k)} M${f(cx + k)} ${f(cy - k)} L${f(cx - k)} ${f(cy + k)}`} {...D} />
    </>
  );
};

const SYMBOLS: Record<string, Draw> = {
  // Coax connector seen face-on (outer shell, dielectric, centre pin), lead down to the line and a short lead up
  // to the 'rt' port (cable from room-temperature equipment above).
  terminal: () => (
    <>
      <line x1={22} y1={0} x2={22} y2={8} {...O} />
      <circle cx={22} cy={17} r={9} {...BODY} />
      <circle cx={22} cy={17} r={4.8} {...D} />
      <circle cx={22} cy={17} r={1.9} {...DOT} />
      <line x1={22} y1={26} x2={22} y2={H} {...O} />
    </>
  ),
  attenuator: () => (
    <>
      {leadsV}{box}
      <path d={`M22 8 V11.5 ${zigzag(22, 11.5, 32.5, 3, 5, false)} V36`} {...D} />
    </>
  ),
  // |S21| sketch above a frequency axis: flat pass band, roll-off above cut-off.
  lowpass: () => (
    <>
      {leadsV}{box}
      <line x1={13} y1={31} x2={31} y2={31} {...D} strokeOpacity={0.45} />
      <path d="M13 15 H20.5 C24.5 15 25 28.5 31 28.5" {...D} strokeWidth={1.3} />
    </>
  ),
  bandpass: () => (
    <>
      {leadsV}{box}
      <line x1={13} y1={31} x2={31} y2={31} {...D} strokeOpacity={0.45} />
      <path d="M13 28.5 C17.5 28.5 17.5 15 20.5 15 H23.5 C26.5 15 26.5 28.5 31 28.5" {...D} strokeWidth={1.3} />
    </>
  ),
  // Absorber hatching inside the body, centre conductor straight through.
  eccosorb: () => (
    <>
      {leadsV}{box}
      <path d={hatch(10.5, 9.5, 33.5, 34.5, 4.2)} {...D} strokeWidth={0.8} strokeOpacity={0.55} />
      <line x1={22} y1={8} x2={22} y2={36} {...O} />
    </>
  ),
  // Ports 1 = left, 2 = bottom, 3 = top; circulation 1 → 2 → 3 is counter-clockwise on screen.
  circulator: () => (
    <>
      <line x1={0} y1={22} x2={11} y2={22} {...O} />
      <line x1={22} y1={0} x2={22} y2={11} {...O} />
      <line x1={22} y1={33} x2={22} y2={H} {...O} />
      <circle cx={22} cy={22} r={11} {...BODY} />
      {ccwArrow(22, 22, 6.2, 120, 390, 2.6)}
    </>
  ),
  // Flow port 1 (top) → port 2 (bottom).
  isolator: () => (
    <>
      {leadsV}{box}
      <line x1={22} y1={13} x2={22} y2={28} {...O} />
      {headDown(22, 31.5, 4.2)}
    </>
  ),
  // Two cascaded junctions, each top → bottom with the reverse wave dumped into a load (right).
  isolator2: () => (
    <>
      {leadsV}{box}
      <line x1={22} y1={8} x2={22} y2={9.6} {...D} />
      {junction(15)}
      <line x1={22} y1={20.4} x2={22} y2={23.6} {...D} />
      {junction(29)}
      <line x1={22} y1={34.4} x2={22} y2={36} {...D} />
    </>
  ),
  amplifier: () => (
    <>
      {leadTop()}{leadBot()}
      <path d="M9 8 H35 L22 36 Z" {...BODY} />
    </>
  ),
  // HEMT-style triangle plus pump lead (left) and a Josephson-junction mark (boxed ×).
  paramp: () => (
    <>
      {leadTop()}{leadBot()}
      <line x1={0} y1={22} x2={15.5} y2={22} {...O} />
      <path d="M9 8 H35 L22 36 Z" {...BODY} />
      <rect x={19.2} y={12.6} width={5.6} height={5.6} {...D} />
      <path d="M19.2 12.6 L24.8 18.2 M24.8 12.6 L19.2 18.2" {...D} />
    </>
  ),
  // SPnT drawn at the node's real width: common at top centre, one contact per throw.
  switch: (W, pc) => {
    const n = switchThrows(W, pc), c = W / 2, x1 = W / (n + 1);
    const ang = Math.atan2(27 - 14, x1 - c);
    return (
      <>
        {leadTop(8, c)}
        <rect x={2} y={8} width={W - 4} height={28} rx={3} {...BODY} />
        <line x1={c} y1={8} x2={c} y2={14} {...D} />
        <circle cx={c} cy={14} r={1.7} {...DOT} />
        <line x1={c} y1={14} x2={f(x1 - 1.6 * Math.cos(ang))} y2={f(27 - 1.6 * Math.sin(ang))} {...O} />
        {Array.from({ length: n }, (_, i) => {
          const x = f(((i + 1) * W) / (n + 1));
          return (
            <g key={i}>
              <circle cx={x} cy={27} r={1.6} {...D} />
              <line x1={x} y1={28.6} x2={x} y2={H} {...O} />
            </g>
          );
        })}
      </>
    );
  },
  // Mirror-symmetric top ↔ bottom. Main line in (bottom, 0.7) → out (top, 0.7) straight through the body; the
  // coupled line (iso top 0.3, cpl bottom 0.3) steps towards it and runs alongside over the middle of the body (the
  // coupled section), the gap between the two lines being the coupling.
  // Main line straight through (in bottom → out top, x = 0.7); the coupled line is a U beside it: its ends leave on
  // the left (iso at y 0.3 next to out, cpl at y 0.7 next to in), its bottom runs parallel to the main line.
  coupler: () => {
    const xm = f(0.7 * H), yi = f(0.3 * H), yc = f(0.7 * H), xu = f(xm - 5.5), r = 4.5;
    return (
      <>
        <rect x={6} y={5} width={32} height={34} rx={4} {...BODY} />
        <line x1={xm} y1={0} x2={xm} y2={H} {...O} />
        <path d={`M0 ${yi} H${f(xu - r)} Q${xu} ${yi} ${xu} ${f(yi + r)} V${f(yc - r)} Q${xu} ${yc} ${f(xu - r)} ${yc} H0`} {...O} />
      </>
    );
  },
  dcblock: () => (
    <>
      <line x1={22} y1={0} x2={22} y2={19.5} {...O} />
      <line x1={22} y1={24.5} x2={22} y2={H} {...O} />
      <line x1={13} y1={19.5} x2={31} y2={19.5} {...O} strokeWidth={1.8} />
      <line x1={13} y1={24.5} x2={31} y2={24.5} {...O} strokeWidth={1.8} />
    </>
  ),
  // rf (top) → series capacitor → node → rfdc (bottom); inductor from the node to dc (left).
  biastee: () => (
    <>
      {leadsV}{box}
      <line x1={22} y1={8} x2={22} y2={12} {...D} />
      <line x1={17.5} y1={12} x2={26.5} y2={12} {...O} />
      <line x1={17.5} y1={15.5} x2={26.5} y2={15.5} {...O} />
      <line x1={22} y1={15.5} x2={22} y2={36} {...D} />
      <circle cx={22} cy={22} r={1.3} {...DOT} />
      <line x1={0} y1={22} x2={9} y2={22} {...O} />
      <path d="M22 22 H19.6 a1.35 1.35 0 0 0 -2.7 0 a1.35 1.35 0 0 0 -2.7 0 a1.35 1.35 0 0 0 -2.7 0 H9" {...D} />
    </>
  ),
  // Terminator cap: a short lead into a filled block.
  termination: () => (
    <>
      <line x1={22} y1={0} x2={22} y2={13} {...O} />
      <rect x={15.5} y={13} width={13} height={22} rx={3.5} fill="currentColor" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" />
    </>
  ),
  // Chip drawn at the node's real size: a lead and a bond pad per port, on every side that has ports.
  // Without a port list (legacy callers): pads on the top side only, one per port.
  device: (W, pc, Hn, ports) => {
    const ps: GlyphPort[] = ports ?? even(devicePorts(W, pc), 1).map((o) => ({ side: 'top' as const, offset: o }));
    const has = (s: GlyphPort['side']) => ps.some((p) => p.side === s);
    const inT = has('top') ? 10 : 4, inB = has('bottom') ? 10 : 4, inL = has('left') ? 10 : 3, inR = has('right') ? 10 : 3;
    const pad = { rx: 0.6, ...D, fill: 'currentColor', fillOpacity: 0.3 };
    return (
      <>
        <rect x={inL} y={inT} width={W - inL - inR} height={Hn - inT - inB} rx={2} {...BODY} />
        <circle cx={inL + 4.5} cy={Hn - inB - 4.5} r={1.1} {...DOT} fillOpacity={0.6} />
        {along(ps, 'top', W).map((x, i) => (
          <g key={`t${i}`}>
            <line x1={x} y1={0} x2={x} y2={13.5} {...O} />
            <rect x={f(x - 2.6)} y={13.5} width={5.2} height={4.4} {...pad} />
          </g>
        ))}
        {along(ps, 'bottom', W).map((x, i) => (
          <g key={`b${i}`}>
            <line x1={x} y1={Hn} x2={x} y2={Hn - 13.5} {...O} />
            <rect x={f(x - 2.6)} y={Hn - 17.9} width={5.2} height={4.4} {...pad} />
          </g>
        ))}
        {along(ps, 'left', Hn).map((y, i) => (
          <g key={`l${i}`}>
            <line x1={0} y1={y} x2={13.5} y2={y} {...O} />
            <rect x={13.5} y={f(y - 2.6)} width={4.4} height={5.2} {...pad} />
          </g>
        ))}
        {along(ps, 'right', Hn).map((y, i) => (
          <g key={`r${i}`}>
            <line x1={W} y1={y} x2={W - 13.5} y2={y} {...O} />
            <rect x={f(W - 17.9)} y={f(y - 2.6)} width={4.4} height={5.2} {...pad} />
          </g>
        ))}
        {deviceCoil(W, Hn, ps)}
      </>
    );
  },

  /* ---- Room-temperature instruments (front panel, drawn at the box size) ---- */

  vna: instrument('VNA'),
  opx: instrument('OPX+'),
  octave: instrument('Octave'),
  digitizer: instrument('DIG'),
  sgs: instrument('SGS'),
  ddg: instrument('DDG'),
  rb: instrument('Rb'),
  // Current source: circle with an arrow (current direction, towards the output).
  currentsource: dcSource((cx, cy, r) => (
    <>
      <line x1={f(cx)} y1={f(cy - 0.6 * r)} x2={f(cx)} y2={f(cy + 0.25 * r)} {...O} strokeWidth={1.3} />
      {headDown(cx, cy + 0.62 * r, 0.4 * r)}
    </>
  )),
  // Voltage source: circle with + (upper) and − (lower).
  voltagesource: dcSource((cx, cy, r) => {
    const a = 0.2 * r;
    return (
      <path d={`M${f(cx - a)} ${f(cy - 0.42 * r)} H${f(cx + a)} M${f(cx)} ${f(cy - 0.42 * r - a)} V${f(cy - 0.42 * r + a)}
        M${f(cx - a)} ${f(cy + 0.45 * r)} H${f(cx + a)}`} {...O} strokeWidth={1.2} />
    );
  }),

  /* ---- Room-temperature components ---- */

  // IQ mixer: mixer (circle with ×), I and Q into the top, LO from the left, RF out at the bottom.
  iqmixer: () => {
    const r = 10, c = 22;
    const yi = f(c - Math.sqrt(r * r - (c - 0.3 * H) ** 2)); // where the I / Q leads meet the circle
    return (
      <>
        <line x1={f(0.3 * H)} y1={0} x2={f(0.3 * H)} y2={yi} {...O} />
        <line x1={f(0.7 * H)} y1={0} x2={f(0.7 * H)} y2={yi} {...O} />
        <line x1={0} y1={c} x2={c - r} y2={c} {...O} />
        <line x1={c} y1={c + r} x2={c} y2={H} {...O} />
        {mixer(c, c, r)}
      </>
    );
  },
  // Image-reject mixer: an integrated unit (body box) around a mixer; one IF port (top), LO (left), RF (bottom).
  irmixer: () => (
    <>
      <line x1={22} y1={0} x2={22} y2={13} {...O} />
      <line x1={0} y1={22} x2={13} y2={22} {...O} />
      <line x1={22} y1={31} x2={22} y2={H} {...O} />
      <rect x={6} y={6} width={32} height={32} rx={3} {...BODY} />
      {mixer(22, 22, 9, false)}
    </>
  ),
  // RT amplifier: the amplifier triangle inside a connectorised housing (body box); the bare triangle is the HEMT.
  rtamp: () => (
    <>
      {leadsV}{box}
      <line x1={22} y1={8} x2={22} y2={12} {...D} />
      <path d="M13 12 H31 L22 31 Z" {...O} strokeWidth={1.3} />
      <line x1={22} y1={31} x2={22} y2={36} {...D} />
    </>
  ),
  // Variable attenuator: attenuator with an arrow across.
  varatt: () => {
    const [x0, y0, x1, y1] = [12.5, 33.5, 32, 10.5];
    const len = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / len, uy = (y1 - y0) / len, s = 3.6, w = 1.9;
    const bx = x1 - s * ux, by = y1 - s * uy;
    return (
      <>
        {leadsV}{box}
        <path d={`M22 8 V11.5 ${zigzag(22, 11.5, 32.5, 3, 5, false)} V36`} {...D} />
        <line x1={x0} y1={y0} x2={f(bx)} y2={f(by)} {...D} strokeWidth={1.2} />
        <path d={`M${x1} ${y1} L${f(bx - w * uy)} ${f(by + w * ux)} L${f(bx + w * uy)} ${f(by - w * ux)} Z`}
          fill="currentColor" stroke="currentColor" strokeWidth={0.6} strokeLinejoin="round" />
      </>
    );
  },

  /* ---- DC wiring (bus leads) ---- */

  // Room-temperature multi-pin connector / feedthrough (D-sub-like shell), bus down. Drawn at the node width;
  // with one port per pair (top), a thin wire from each pair port fans in to the shell.
  dcconnector: (W, pc, _Hn, ports) => {
    const c = W / 2, dx = f(c - 22);
    const xs = pairXs(W, 'top', pc, ports);
    const tx = (i: number) => (xs.length === 1 ? c : f(c - 12 + (24 * i) / (xs.length - 1)));
    return (
      <>
        {xs.map((x, i) => (
          <path key={i} d={`M${x} 0 V3 L${tx(i)} 9`} {...D} strokeWidth={0.8} />
        ))}
        <g transform={dx ? `translate(${dx} 0)` : undefined}>
          <path d="M8 9 H36 L32.5 27 H11.5 Z" {...BODY} />
          {[13.2, 17.6, 22, 26.4, 30.8].map((x) => <circle key={x} cx={x} cy={15} r={1.15} {...DOT} />)}
          {[15.4, 19.8, 24.2, 28.6].map((x) => <circle key={x} cx={x} cy={21} r={1.15} {...DOT} />)}
          {bus(27, H)}
        </g>
      </>
    );
  },
  // Wiring-loom bobbin wound with the bus, clamped to the stage plate (hatched, right).
  thermalanchor: () => (
    <>
      {bus(0, 11)}{bus(33, H)}
      <rect x={14.5} y={12.5} width={15} height={19} {...BODY} strokeWidth={1.1} />
      <line x1={11} y1={11} x2={33} y2={11} {...O} strokeWidth={2} />
      <line x1={11} y1={33} x2={33} y2={33} {...O} strokeWidth={2} />
      {[16, 19.25, 22.5, 25.75, 29].map((y) => <line key={y} x1={14.5} y1={y} x2={29.5} y2={y + 1} {...D} strokeWidth={0.8} />)}
      <line x1={33} y1={22} x2={37.5} y2={22} {...O} strokeWidth={2} />
      <line x1={37.5} y1={6} x2={37.5} y2={38} {...O} />
      <path d={[8, 12, 16, 20, 24, 28, 32, 36].map((y) => `M37.5 ${y + 2} L41.5 ${y - 2}`).join(' ')} {...D} strokeWidth={0.9} />
    </>
  ),
  // RC line filter: series resistor, shunt capacitor to ground (one representative line drawn).
  dcfilter: () => (
    <>
      {bus(0, 8)}{bus(36, H)}
      {box}
      <path d={`M22 8 V9.5 ${zigzag(22, 9.5, 18, 2, 3.4, false)} V36`} {...D} />
      <circle cx={22} cy={21} r={1.2} {...DOT} />
      <path d="M22 21 H28.5 V23.6 M25 23.6 H32 M25 26.4 H32 M28.5 26.4 V29" {...D} />
      <path d="M25 29 H32 M26.6 31 H30.4 M28 33 H29" {...D} />
    </>
  ),
  // Breakout box / sample connector: board, bus up. Drawn at the node width; with pin ports (bottom), a pad and a
  // lead down to the port per pin, the two pins of a pair (8 apart, see pinPairs) framed together.
  dcbreakout: (W, pc, _Hn, ports) => {
    const xs = pairXs(W, 'bottom', pc, ports);
    if (!xs.length || W <= H) {
      return (
        <g transform={W !== H ? `translate(${f((W - H) / 2)} 0)` : undefined}>
          {bus(0, 15)}
          <rect x={7} y={15} width={30} height={23} rx={2} {...BODY} />
          {[12, 17, 22, 27, 32].map((x) => (
            <g key={x}>
              <circle cx={x} cy={23} r={1.5} {...D} />
              <circle cx={x} cy={30.5} r={1.5} {...D} />
            </g>
          ))}
        </g>
      );
    }
    // Pins closer than 10 belong to one pair (pairs are 8 apart inside, 16 between; evenly re-spaced pins are ≥ 12).
    const groups: number[][] = [];
    for (const x of xs) {
      const g = groups[groups.length - 1];
      if (g && g.length < 2 && x - g[g.length - 1] < 10) g.push(x); else groups.push([x]);
    }
    return (
      <>
        {bus(0, 13, W / 2)}
        <rect x={3} y={13} width={W - 6} height={23} rx={2} {...BODY} />
        {groups.map((g) => (
          <g key={g[0]}>
            {g.length === 2 && <rect x={f(g[0] - 3.6)} y={18.5} width={f(g[1] - g[0] + 7.2)} height={10.5} rx={2.4} {...D} strokeWidth={0.8} />}
            {g.map((x) => (
              <g key={x}>
                <circle cx={x} cy={23.5} r={1.4} {...D} />
                <line x1={x} y1={24.9} x2={x} y2={H} {...D} />
              </g>
            ))}
          </g>
        ))}
      </>
    );
  },
  // Coil (solenoid seen from the side, see helix), a thin lead from each end up to its terminal (ports a, b at
  // x 18 and 26, see pinPairs).
  dccoil: () => (
    <>
      {helixPaths(COIL)}
      <path d={`M18 0 V8 H${f(COIL.start.x)} V${f(COIL.start.y)}`} {...D} />
      <path d={`M26 0 V8 H${f(COIL.end.x)} V${f(COIL.end.y)}`} {...D} />
    </>
  ),
  // Heated load with thermometer (noise calibration), after the user's reference drawing: a glass thermometer on the
  // left (liquid filled in the line colour), a resistor (zigzag) in a rounded box, reached by a lead from port p (top,
  // x = 0.6).
  rfthermometer: () => {
    const x = f(0.6 * H), t = 7, hw = 3.2, rb = 4.6, by = 36.5;
    const neck = f(Math.sqrt(rb * rb - hw * hw));
    const glass = `M${f(t - hw)} ${f(by - neck)} V${3 + hw} a${hw} ${hw} 0 0 1 ${f(2 * hw)} 0 V${f(by - neck)} a${rb} ${rb} 0 1 1 ${f(-2 * hw)} 0 Z`;
    const liquid = `M${f(t - 1.3)} ${f(by - neck)} V15 H${f(t + 1.3)} V${f(by - neck)} Z`;
    return (
      <>
        <path d={liquid} {...DOT} />
        <circle cx={t} cy={by} r={rb - 1.4} {...DOT} />
        <path d={glass} {...D} strokeWidth={1.3} />
        {[10, 14, 18, 22].map((y) => <line key={y} x1={f(t + hw)} y1={y} x2={f(t + hw + 2.2)} y2={y} {...D} strokeWidth={0.9} />)}
        <rect x={16} y={18} width={22} height={22} rx={5} {...BODY} />
        <line x1={x} y1={0} x2={x} y2={21} {...O} />
        <path d={`M${x} 21 ${zigzag(x, 21, 37, 3, 4.5, false)}`} {...D} />
      </>
    );
  },
  // Resistance thermometer (DC sensor): a liquid-in-glass thermometer as the mark, next to the sensor (a
  // meander resistor in its package); dashed leads from the terminals a, b (x 18 and 26, see pinPairs).
  thermometer: () => (
    <>
      <path d="M6.5 33 V10 a3 3 0 0 1 6 0 V33" {...D} />
      <circle cx={9.5} cy={37} r={4.6} {...DOT} />
      <rect x={8.3} y={20} width={2.4} height={14} {...DOT} />
      {[13, 17, 21, 25].map((y) => <line key={y} x1={12.5} y1={y} x2={14.8} y2={y} {...D} strokeWidth={0.8} />)}
      <rect x={19} y={17} width={20} height={23} rx={3} {...BODY} />
      <path d="M23.5 20 H34.5 V23.5 H23.5 V27 H34.5 V30.5 H23.5 V34 H34.5 V37 H36.5 V17" {...D} />
      <path d="M18 0 V12 H23.5 V20" {...D} strokeDasharray="2 1.6" />
      <path d="M26 0 V8 H36.5 V17" {...D} strokeDasharray="2 1.6" />
    </>
  ),
};

/** Built-in symbol ids (for a symbol picker). */
export const SYMBOL_IDS: string[] = Object.keys(SYMBOLS);

/** Symbols drawn natively at the node width; all others are drawn in 0..44 and centred. */
const INSTRUMENTS = ['vna', 'opx', 'octave', 'digitizer', 'sgs', 'ddg', 'rb', 'currentsource', 'voltagesource'];
const WIDE = new Set(['switch', 'device', 'dcbreakout', 'dcconnector', ...INSTRUMENTS]);
/** Symbols drawn natively at the node height; all others are drawn in 0..44 and centred vertically. */
const TALL = new Set(['device', ...INSTRUMENTS]);

/**
 * Multiply every strokeWidth in a built-in glyph's element tree by k. Function components (the custom-SVG
 * glyph) are left untouched: their markup is user-supplied and carries its own stroke widths.
 */
function scaleStrokes(n: ReactNode, k: number): ReactNode {
  if (Array.isArray(n)) return n.map((c) => scaleStrokes(c, k));
  if (!isValidElement(n) || (typeof n.type !== 'string' && n.type !== Fragment)) return n;
  const props = n.props as { strokeWidth?: number | string; children?: ReactNode };
  const patch: Record<string, unknown> = {};
  if (props.strokeWidth !== undefined) patch.strokeWidth = Number(props.strokeWidth) * k;
  if (props.children === undefined) return Object.keys(patch).length ? cloneElement(n, patch) : n;
  const kids = props.children;
  // Pass children as arguments (not as an array prop) so static children don't need keys.
  return Array.isArray(kids)
    ? cloneElement(n, patch, ...kids.map((c) => scaleStrokes(c, k)))
    : cloneElement(n, patch, scaleStrokes(kids, k));
}

const unknownGlyph = (
  <>
    <rect x={9} y={8} width={26} height={28} rx={3} {...O} strokeDasharray="3 2.5" />
    <text x={22} y={27} fontSize={14} fontWeight={600} textAnchor="middle" fill="currentColor" stroke="none">?</text>
  </>
);

/** Inject sanitised custom markup. Sanitised again here (memoised) so a hand-edited setup file can't inject markup. */
function CustomGlyph({ svg }: { svg: string }) {
  const inner = useMemo(() => normalizeSymbolSvgCached(svg), [svg]);
  return inner ? <g dangerouslySetInnerHTML={{ __html: inner }} /> : unknownGlyph;
}

export interface SymbolGlyphProps {
  symbol: string;
  flip?: boolean;
  /** Mirror left ↔ right (Instance.flipH). */
  flipH?: boolean;
  /** Box width in symbol units (default 44). */
  width?: number;
  /** Box height in symbol units (default 44); layout/geometry.ts nodeHeight. */
  height?: number;
  svg?: string;
  /** Total number of ports; used by switch / device / DC breakout / connector when `ports` is not given. */
  portCount?: number;
  /** The element's ports (type sides, before flip). Lets the device draw pads on every side. */
  ports?: GlyphPort[];
  /** Multiplies every stroke width of a built-in glyph (default 1). Custom SVG symbols are not affected. */
  strokeScale?: number;
}

/** Rotation that turns a mark drawn pointing up (out of a top port) to point out of `side`. */
const SIDE_ANGLE: Record<GlyphPort['side'], number> = { top: 0, right: 90, bottom: 180, left: 270 };

export interface TerminationMarkProps {
  /** Side of the placed box the port is on (the mark points outward from it). */
  side: GlyphPort['side'];
  /** Port centre on the box edge (any frame; the mark is drawn there). */
  x: number;
  y: number;
  /** Element scale: the mark's size is multiplied by it, its strokes are not. */
  k: number;
  /** Lead length, cap length, cap half-width at k = 1 (layout/geometry.ts TERM_GLYPH). */
  dims: { lead: number; cap: number; half: number };
  /** Multiplies the stroke width (exporter line weights), default 1. */
  strokeScale?: number;
}

/**
 * 50 Ω termination mounted on a port (Instance.terminatedPorts): the `termination` symbol in small, a short lead out
 * of the port into a filled cap. Pure SVG; drawn by the canvas and the exporter at layout/geometry.ts
 * terminationGlyphs.
 */
export function TerminationMark({ side, x, y, k, dims, strokeScale = 1 }: TerminationMarkProps) {
  const lead = dims.lead * k, cap = dims.cap * k, hw = dims.half * k;
  const a = SIDE_ANGLE[side];
  return (
    <g transform={`translate(${f(x)} ${f(y)})${a ? ` rotate(${a})` : ''}`}>
      <line x1={0} y1={0} x2={0} y2={f(-lead)} {...O} strokeWidth={f(1.5 * strokeScale)} />
      <rect x={f(-hw)} y={f(-lead - cap)} width={f(2 * hw)} height={f(cap)} rx={f(Math.min(hw, cap) * 0.55)}
        fill="currentColor" stroke="currentColor" strokeWidth={f(1 * strokeScale)} strokeLinejoin="round" />
    </g>
  );
}

/** A symbol as SVG <g> content in a W × Hn box (no <svg> wrapper). */
export function SymbolGlyph({ symbol, flip, flipH, width = H, height = H, svg, portCount, ports, strokeScale = 1 }: SymbolGlyphProps) {
  const W = width, Hn = height;
  const draw = SYMBOLS[symbol];
  const native = !svg && !!draw;
  let g: ReactNode = svg ? <CustomGlyph svg={svg} /> : draw ? draw(W, portCount, TALL.has(symbol) ? Hn : H, ports, !!flip, !!flipH) : unknownGlyph;
  if (!svg && strokeScale !== 1) g = scaleStrokes(g, strokeScale);
  const dx = native && WIDE.has(symbol) ? 0 : (W - H) / 2;
  const dy = native && TALL.has(symbol) ? 0 : (Hn - H) / 2;
  if (dx || dy) g = <g transform={`translate(${f(dx)} ${f(dy)})`}>{g}</g>;
  const tf = mirrorTransform(W, Hn, !!flip, !!flipH);
  return <>{tf ? <g transform={tf}>{g}</g> : g}</>;
}

/**
 * A symbol in its own <svg>. `size` = pixel height of a 44-unit box (sets the scale), `width` = pixel width
 * (default `size`), `height` = box height in symbol units (default 44; the <svg> is then size·height/44 px tall).
 */
export function SymbolSvg({ symbol, flip, flipH, size = SYMBOL_SIZE, width, height = H, svg, portCount, ports, strokeScale }: Omit<SymbolGlyphProps, 'width'> & { size?: number; width?: number }) {
  const w = width ?? size;
  const W = (H * w) / size;
  return (
    <svg width={w} height={f((size * height) / H)} viewBox={`0 0 ${f(W)} ${f(height)}`} style={{ overflow: 'visible', display: 'block' }}>
      <SymbolGlyph symbol={symbol} flip={flip} flipH={flipH} width={W} height={height} svg={svg} portCount={portCount} ports={ports} strokeScale={strokeScale} />
    </svg>
  );
}
