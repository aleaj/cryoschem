/**
 * Curves of vector line charts in a PDF (e.g. the "Gain and Noise" plot of an amplifier test report). Pure: positioned
 * text and stroked paths of one page in (editor/pdfText.ts collects them with pdf.js), charts out. Nothing is traced
 * from pixels: a chart drawn as an image (a scan, a screenshot) has no paths and gives nothing.
 *
 * What is recognised:
 *  - axes from their numeric tick labels: a column of ≥ 3 equally spaced numbers (y axis, left and/or right of the
 *    plot) and a row of ≥ 3 below it (x axis); the axis titles are the rotated text beside a y axis and the text
 *    below the x axis, units from brackets ("Gain [dB]", "Frequency (GHz)");
 *  - calibration: each tick label is snapped to the nearest grid line or tick mark (an axis-parallel stroke) when
 *    every label has one, which makes the scale exact; otherwise the label centres are used (`approximate`);
 *  - curves: stroked polylines / Bézier paths with ≥ 8 vertices, x increasing, spanning ≥ 30 % of the plot width.
 *    Only the vertices are kept: in a "smoothed" spreadsheet chart they are the data points and the Bézier control
 *    points are interpolation. Vertices outside the plot area (clipped when drawn) are dropped and counted;
 *  - curve names from the legend: a short horizontal stroke of the curve's colour with text right of it;
 *  - with two y axes, a curve belongs to the axis whose title shares its first word ("Noise [K]" ↔ "Noise [Kelvin]")
 *    or, failing that, its unit; a curve that matches neither is left out (ambiguous);
 *  - context: the nearest text line above the plot (e.g. "Measured data, Tamb=5 K") and a temperature read from it or
 *    from the chart title ("T=5 K", "Tamb = 296 K", "@ 4 K", "at 20 mK").
 */

/** A text run in page coordinates (PDF units, y up): baseline origin, advance width, font height, rotation in degrees. */
export interface ChartText { str: string; x: number; y: number; w: number; h: number; angle: number }

/** A stroked path in page coordinates: subpaths of vertices (Bézier control points left out). */
export interface ChartStroke { color: string; width: number; /** Dash pattern ("" or absent: solid). */ dash?: string; subpaths: [number, number][][] }

export interface ChartAxis {
  /** Title as printed, e.g. "Gain [dB]". */
  title?: string;
  /** Unit from the title's brackets ("Kelvin" → "K"), e.g. "dB", "K", "GHz". */
  unit?: string;
  side: 'left' | 'right' | 'bottom';
  /** value = a · position + b (position in page units along the axis). */
  a: number;
  b: number;
  min: number;
  max: number;
}

export interface ChartSeries {
  /** Legend text, if found. */
  name?: string;
  color: string;
  /** Dash pattern, when not solid. */
  dash?: string;
  axis: ChartAxis;
  /** [x, y] in axis units, x increasing. */
  points: [number, number][];
  /** Vertices beyond the x axis (outside the plotted span), left out. */
  dropped: number;
  /** Kept vertices above or below the y axis range (drawn clipped). */
  clipped: number;
  /** Temperature named in the legend entry ("S21 [dB] @3K"), K. */
  tempK?: number;
}

export interface Chart {
  page: number;
  title?: string;
  /** Nearest text line above the plot, e.g. "Measured data, Tamb=5 K". */
  context?: string;
  /** Temperature of the measurement read from the context or title, K. */
  tempK?: number;
  x: ChartAxis;
  series: ChartSeries[];
  /** The scale comes from label centres, not grid lines (less exact, ~ 1 % of an axis step). */
  approximate: boolean;
}

const NUM_RE = /^[-−–]?\d+(?:\.\d+)?$/;
const numOf = (s: string) => Number(s.replace(/[−–]/, '-'));

interface Label { v: number; x: number; y: number; w: number; h: number; cx: number; cy: number }

/** Labels equally spaced in value and roughly in position along `pos`, sorted by position. */
function evenRun(labels: Label[], pos: (l: Label) => number): Label[] | undefined {
  if (labels.length < 3) return undefined;
  const s = [...labels].sort((p, q) => pos(p) - pos(q));
  const dv = s[1].v - s[0].v, dp = pos(s[1]) - pos(s[0]);
  if (!(dv > 0) || !(dp > 0)) return undefined;
  for (let i = 2; i < s.length; i++) {
    const v = s[i].v - s[i - 1].v, p = pos(s[i]) - pos(s[i - 1]);
    if (Math.abs(v - dv) > 1e-6 * Math.max(1, Math.abs(dv)) || Math.abs(p - dp) > 0.2 * dp) return undefined;
  }
  return s;
}

/** Groups of items whose key is within `tol` of the group's first item. */
function groupBy<T>(items: T[], key: (t: T) => number, tol: number): T[][] {
  const sorted = [...items].sort((p, q) => key(p) - key(q));
  const out: T[][] = [];
  for (const t of sorted) {
    const g = out[out.length - 1];
    if (g && Math.abs(key(g[0]) - key(t)) <= tol) g.push(t); else out.push([t]);
  }
  return out;
}

/** Positions of axis-parallel stroke segments: horizontal → y, vertical → x. */
function gridPositions(strokes: ChartStroke[]): { hy: number[]; vx: number[] } {
  const hy: number[] = [], vx: number[] = [];
  // Two-vertex subpaths only (grid lines, tick marks, axis lines): a curve can have flat stretches.
  for (const s of strokes) for (const sp of s.subpaths) {
    if (sp.length !== 2) continue;
    const [[x0, y0], [x1, y1]] = sp;
    if (Math.abs(y1 - y0) < 0.05 && Math.abs(x1 - x0) > 1) hy.push(y0);
    else if (Math.abs(x1 - x0) < 0.05 && Math.abs(y1 - y0) > 1) vx.push(x0);
  }
  return { hy, vx };
}

/** Linear fit value = a·pos + b and its largest residual. */
function fit(pos: number[], val: number[]): { a: number; b: number; res: number } {
  const n = pos.length, mp = pos.reduce((s, v) => s + v, 0) / n, mv = val.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (pos[i] - mp) * (val[i] - mv); sxx += (pos[i] - mp) ** 2; }
  const a = sxy / sxx, b = mv - a * mp;
  return { a, b, res: Math.max(...pos.map((p, i) => Math.abs(a * p + b - val[i]))) };
}

/** Scale of an axis: labels snapped to grid lines when all have one within 30 % of a step, else label centres. */
function calibrate(labels: Label[], centre: (l: Label) => number, grid: number[]): { a: number; b: number; snapped: boolean; posMin: number; posMax: number } | undefined {
  const c = labels.map(centre);
  const step = Math.abs(c[c.length - 1] - c[0]) / (c.length - 1);
  const snapped = c.map((p) => {
    let best: number | undefined;
    for (const g of grid) if (Math.abs(g - p) <= 0.3 * step && (best === undefined || Math.abs(g - p) < Math.abs(best - p))) best = g;
    return best;
  });
  const vals = labels.map((l) => l.v);
  const dv = Math.abs(vals[1] - vals[0]);
  if (snapped.every((p) => p !== undefined)) {
    const f = fit(snapped as number[], vals);
    if (f.res <= 0.02 * dv) return { a: f.a, b: f.b, snapped: true, posMin: Math.min(...(snapped as number[])), posMax: Math.max(...(snapped as number[])) };
  }
  const f = fit(c, vals);
  if (f.res > 0.1 * dv) return undefined;
  return { a: f.a, b: f.b, snapped: false, posMin: Math.min(...c), posMax: Math.max(...c) };
}

/**
 * Rounding to what the drawing can resolve: coordinates in PDF content are usually written to 0.01 unit, so a value
 * is known to about |a| · 0.01 (a = axis units per page unit).
 */
function resolution(a: number): (v: number) => number {
  const digits = Math.max(0, Math.min(12, Math.ceil(-Math.log10(Math.abs(a) * 0.01))));
  return (v) => Number(v.toFixed(digits));
}

/** Unit from a title: last bracketed part; "Kelvin" → "K". */
export function unitOf(title?: string): string | undefined {
  const m = title ? [...title.matchAll(/[[(]([^\])]+)[\])]/g)].pop() : undefined;
  if (!m) return undefined;
  const u = m[1].trim();
  return /^kelvin$/i.test(u) ? 'K' : u;
}

/** Words of a name without units and temperatures: "Port match [dB] @3K" → "port match". */
const baseName = (s?: string) => (s ?? '').replace(/[[(][^\])]*[\])]/g, ' ').replace(/(?:@|\bat\b)\s*\d+(?:\.\d+)?\s*m?K\b/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The y axis of a curve when there are two: the one whose title contains the curve's name ("Port match [dB] @3K" →
 * "Isolation, Port match [dB]"), else whose title starts with the same word, else the only one with the curve's unit.
 */
function axisFor(name: string | undefined, axes: ChartAxis[]): ChartAxis | undefined {
  const n = baseName(name);
  const one = (list: ChartAxis[]) => (list.length === 1 ? list[0] : undefined);
  if (!n) return undefined;
  const words = (t?: string) => ` ${baseName(t).replace(/[^a-z0-9]+/g, ' ')} `;
  const key = n.replace(/[^a-z0-9]+/g, ' ').trim();
  const u = unitOf(name);
  return one(axes.filter((a) => words(a.title).includes(` ${key} `)))
    ?? one(axes.filter((a) => words(a.title).trim().split(' ')[0] === key.split(' ')[0]))
    ?? (u ? one(axes.filter((a) => a.unit === u)) : undefined);
}

/** Temperature in K from text such as "Tamb=5 K", "T = 296 K", "@ 4 K", "at 20 mK". */
export function temperatureOf(text?: string): number | undefined {
  if (!text) return undefined;
  const m = /(?:\bT\s*[_ ]?\s*(?:amb|a|phys|base|op)?\s*[=:]\s*|@\s*|\bat\s+)(\d+(?:\.\d+)?)\s*(mK|K)\b/i.exec(text);
  if (!m) return undefined;
  return m[2] === 'mK' ? Number(m[1]) / 1000 : Number(m[1]);
}

const isGrey = (c: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (!m) return false;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  return Math.max(r, g, b) - Math.min(r, g, b) < 16;
};

/** Text lines (runs on one baseline, left to right) of horizontal text. */
function textLines(texts: ChartText[]): { y: number; x0: number; x1: number; h: number; str: string }[] {
  const flat = texts.filter((t) => Math.abs(t.angle) < 1 && t.str.trim());
  return groupBy(flat, (t) => t.y, 2).map((g) => {
    g.sort((p, q) => p.x - q.x);
    return { y: g[0].y, x0: g[0].x, x1: Math.max(...g.map((t) => t.x + t.w)), h: Math.max(...g.map((t) => t.h)), str: g.map((t) => t.str.trim()).join(' ') };
  });
}

/** Charts on one page. */
export function findCharts(page: number, texts: ChartText[], strokes: ChartStroke[]): Chart[] {
  const labels: Label[] = texts
    .filter((t) => Math.abs(t.angle) < 1 && NUM_RE.test(t.str.trim()))
    .map((t) => ({ v: numOf(t.str.trim()), x: t.x, y: t.y, w: t.w, h: t.h, cx: t.x + t.w / 2, cy: t.y + 0.33 * t.h }));
  // y axes: columns of labels with a common right edge (numbers are right-aligned) or left edge (right-hand axis).
  const cols: Label[][] = [];
  const seenCol = new Set<string>();
  for (const key of [(l: Label) => l.x + l.w, (l: Label) => l.x]) {
    for (const g of groupBy(labels, key, 1.5)) {
      // Split a column where the step in value or position changes (two charts above each other).
      const byY = [...g].sort((p, q) => p.y - q.y);
      let run: Label[] = [];
      const flush = () => {
        const e = evenRun(run, (l) => l.cy);
        const id = run.map((l) => `${l.x},${l.y}`).sort().join('|');
        if (e && !seenCol.has(id)) { seenCol.add(id); cols.push(e); }
      };
      for (const l of byY) {
        if (run.length >= 2) {
          const dv = run[1].v - run[0].v, dp = run[1].cy - run[0].cy;
          const last = run[run.length - 1];
          if (Math.abs(l.v - last.v - dv) > 1e-6 * Math.max(1, Math.abs(dv)) || Math.abs(l.cy - last.cy - dp) > 0.2 * dp) {
            flush();
            run = [l];
            continue;
          }
        } else if (run.length === 1 && !(l.v > run[0].v)) { run = [l]; continue; }
        run.push(l);
      }
      flush();
    }
  }
  // A column whose labels all belong to a longer one is part of it (e.g. the one-digit labels of a left-aligned axis).
  const at = (l: Label) => `${l.x},${l.y}`;
  const full = cols.filter((c) => !cols.some((d) => d !== c && d.length > c.length && c.every((l) => d.some((m) => at(m) === at(l)))));
  cols.length = 0;
  cols.push(...full);
  const rows = groupBy(labels, (l) => l.y, 1).map((g) => evenRun(g, (l) => l.cx)).filter((r): r is Label[] => !!r);
  const { hy, vx } = gridPositions(strokes);
  const lines = textLines(texts);
  const flat = texts.filter((t) => Math.abs(t.angle) < 1 && t.str.trim());
  const rotated = texts.filter((t) => Math.abs(Math.abs(t.angle) - 90) < 1 && t.str.trim());
  const tol = 0.5;

  interface Frame { xCal: NonNullable<ReturnType<typeof calibrate>>; yCals: { cal: NonNullable<ReturnType<typeof calibrate>> }[]; box: { x0: number; x1: number; y0: number; y1: number }; xAxis: ChartAxis; yAxes: ChartAxis[]; legend: Map<string, string>; legendTexts: Set<string>; series: ChartSeries[] }
  const frames: Frame[] = [];
  const xTitleCands = new Map<ChartAxis, string[]>();

  for (const row of rows) {
    const xCal = calibrate(row, (l) => l.cx, vx);
    if (!xCal) continue;
    const step = (row[row.length - 1].cx - row[0].cx) / (row.length - 1);
    const rowTop = Math.max(...row.map((l) => l.y + l.h));
    // Columns standing on this row: lowest label just above it, left of the first or right of the last x label.
    const near = cols.filter((c) => c[0].y > rowTop - 2 && c[0].y - rowTop < 4 * row[0].h + 10);
    const left = near.filter((c) => c[0].x + c[0].w <= row[0].cx + 0.5 * step).sort((p, q) => (q[0].x + q[0].w) - (p[0].x + p[0].w))[0];
    const right = near.filter((c) => c[0].x >= row[row.length - 1].cx - 0.5 * step && c !== left).sort((p, q) => p[0].x - q[0].x)[0];
    if (!left && !right) continue;
    const yCals: { side: 'left' | 'right'; col: Label[]; cal: NonNullable<ReturnType<typeof calibrate>> }[] = [];
    for (const [side, col] of [['left', left], ['right', right]] as const) {
      if (!col) continue;
      const cal = calibrate(col, (l) => l.cy, hy);
      if (cal) yCals.push({ side, col, cal });
    }
    if (!yCals.length) continue;
    const box = {
      x0: xCal.posMin, x1: xCal.posMax,
      y0: Math.min(...yCals.map((c) => c.cal.posMin)), y1: Math.max(...yCals.map((c) => c.cal.posMax)),
    };
    // Axis titles.
    const yTitle = (side: 'left' | 'right', col: Label[]) => {
      const edge = side === 'left' ? Math.min(...col.map((l) => l.x)) : Math.max(...col.map((l) => l.x + l.w));
      const cands = rotated.filter((t) => (side === 'left' ? t.x < edge && edge - t.x < 60 : t.x > edge && t.x - edge < 60) && t.y > box.y0 - 20 && t.y < box.y1 + 20);
      cands.sort((p, q) => Math.abs(p.x - edge) - Math.abs(q.x - edge));
      return cands[0]?.str.trim();
    };
    // x title: the nearest line below the tick labels (set once the legends are known: a legend row is not a title).
    const xTitles = lines.filter((l) => l.y < row[0].y - 1 && row[0].y - l.y < 4 * row[0].h + 10 && l.x1 > box.x0 && l.x0 < box.x1 && !NUM_RE.test(l.str))
      .sort((p, q) => q.y - p.y).map((l) => l.str);
    const xAxis: ChartAxis = { side: 'bottom', a: xCal.a, b: xCal.b, min: row[0].v, max: row[row.length - 1].v };
    xTitleCands.set(xAxis, xTitles);
    const yAxes: ChartAxis[] = yCals.map(({ side, col, cal }) => {
      const title = yTitle(side, col);
      return { side, title, unit: unitOf(title), a: cal.a, b: cal.b, min: col[0].v, max: col[col.length - 1].v };
    });

    frames.push({ xCal, yCals, box, xAxis, yAxes, legend: new Map(), legendTexts: new Set(), series: [] });
  }

  // Legend: short horizontal strokes with text just right of them, each to the nearest chart (style → text). The
  // style is colour and dash pattern: one colour can mean several curves (e.g. solid, dotted and dashed).
  const styleOf = (s: ChartStroke) => `${s.color}|${s.dash ?? ''}`;
  for (const s of strokes) for (const sp of s.subpaths) {
    if (sp.length !== 2) continue;
    const [[x0, y0], [x1, y1]] = sp;
    if (Math.abs(y1 - y0) > 0.05 || Math.abs(x1 - x0) < 4 || Math.abs(x1 - x0) > 50) continue;
    const xr = Math.max(x0, x1);
    const first = flat.find((r) => r.x >= xr - 1 && r.x - xr < 15 && Math.abs(r.y + 0.33 * r.h - y0) < 0.6 * r.h && !NUM_RE.test(r.str.trim()));
    if (!first) continue;
    // The entry's text: runs on that baseline from the swatch on, while the gaps are small.
    const row = flat.filter((r) => Math.abs(r.y - first.y) < 1 && r.x >= first.x).sort((p, q) => p.x - q.x);
    let text = '', end = first.x;
    for (const r of row) {
      if (r.x - end > 1.5 * r.h) break;
      text += (text && r.x - end > 0.1 * r.h && !/\s$/.test(text) ? ' ' : '') + r.str;
      end = Math.max(end, r.x + r.w);
    }
    text = text.replace(/\s+/g, ' ').trim();
    const dist = (f: Frame) => (Math.min(x0, x1) > f.box.x1 + 150 || xr < f.box.x0 - 150 ? Infinity : Math.max(0, f.box.y0 - y0, y0 - f.box.y1));
    const f = [...frames].sort((p, q) => dist(p) - dist(q))[0];
    if (!f || dist(f) > 100 || f.legend.has(styleOf(s))) continue;
    f.legend.set(styleOf(s), text);
    f.legendTexts.add(text);
  }
  for (const f of frames) {
    const t = (xTitleCands.get(f.xAxis) ?? []).find((l) => ![...f.legendTexts].some((n) => l.includes(n)));
    if (t) { f.xAxis.title = t; f.xAxis.unit = unitOf(t); }
  }
  // An x axis without a title takes the unit of another chart on the page with the same tick values (charts stacked
  // on one frequency scale, only the lowest one titled).
  for (const f of frames) {
    if (f.xAxis.unit) continue;
    const twin = frames.find((g) => g !== f && g.xAxis.unit && g.xAxis.min === f.xAxis.min && g.xAxis.max === f.xAxis.max);
    if (twin) f.xAxis.unit = twin.xAxis.unit;
  }

  // Curves: each to the frame holding most of its vertices (a curve wider than its axis is clipped when drawn).
  const inBox = (b: Frame['box'], [px, py]: [number, number]) => px >= b.x0 - tol && px <= b.x1 + tol && py >= b.y0 - tol && py <= b.y1 + tol;
  for (const s of strokes) {
    if (isGrey(s.color)) continue;
    for (const sp of s.subpaths) {
      if (sp.length < 8) continue;
      let inc = true;
      for (let i = 1; i < sp.length; i++) if (!(sp[i][0] > sp[i - 1][0] - 1e-6)) { inc = false; break; }
      if (!inc) continue;
      let best: Frame | undefined, bestN = 0;
      for (const f of frames) {
        const n = sp.filter((p) => inBox(f.box, p)).length;
        if (n > bestN) { best = f; bestN = n; }
      }
      if (!best || bestN < 8) continue;
      const { box, xAxis, yAxes } = best;
      // Kept: every vertex within the plotted frequency span, also above or below the y range (drawn clipped, but
      // the vertex is the data point). Left out: vertices beyond the x axis (outside the plotted span).
      const kept = sp.filter(([px]) => px >= box.x0 - tol && px <= box.x1 + tol);
      if (kept.length < 8 || kept[kept.length - 1][0] - kept[0][0] < 0.3 * (box.x1 - box.x0)) continue;
      const name = best.legend.get(styleOf(s));
      const axis = yAxes.length === 1 ? yAxes[0] : axisFor(name, yAxes);
      if (!axis) continue;
      const rx = resolution(xAxis.a), ry = resolution(axis.a);
      const tK = temperatureOf(name);
      best.series.push({
        ...(name ? { name } : {}), color: s.color, ...(s.dash ? { dash: s.dash } : {}), axis,
        points: kept.map(([px, py]) => [rx(xAxis.a * px + xAxis.b), ry(axis.a * py + axis.b)]),
        dropped: sp.length - kept.length, clipped: kept.filter(([, py]) => py < box.y0 - tol || py > box.y1 + tol).length,
        ...(tK !== undefined ? { tempK: tK } : {}),
      });
    }
  }

  const charts: Chart[] = [];
  const frameText = (l: { y: number; x0: number; x1: number; str: string }) => frames.some((f) => l.y >= f.box.y0 - 60 && (l.y <= f.box.y1 + 40 || f.legendTexts.has(l.str)) && l.x1 > f.box.x0 - 150 && l.x0 < f.box.x1 + 150);
  for (const f of frames) {
    if (!f.series.length) continue;
    // A y axis without a title takes the unit its curves' legend entries agree on ("S21 [dB] 77-03" → dB).
    for (const a of f.yAxes) {
      if (a.unit) continue;
      const us = new Set(f.series.filter((s) => s.axis === a).map((s) => unitOf(s.name)));
      if (us.size === 1) { const u = [...us][0]; if (u) a.unit = u; }
    }
    const { box } = f;
    // Title: the largest horizontal text just above the plot (not a legend entry). Context: the nearest line above
    // the plot, outside every chart, that names a temperature or says "measured" (e.g. a heading for all charts below it).
    const near = lines.filter((l) => l.y > box.y1 && l.y - box.y1 < 60 && l.x1 > box.x0 - 100 && l.x0 < box.x1 + 100 && !NUM_RE.test(l.str) && !f.legendTexts.has(l.str));
    const titleLine = near.sort((p, q) => q.h - p.h || p.y - q.y)[0];
    const ctxLine = lines.filter((l) => l.y > box.y1 && l !== titleLine && !frameText(l) && (temperatureOf(l.str) !== undefined || /measured/i.test(l.str)))
      .sort((p, q) => p.y - q.y)[0];
    const title = titleLine?.str, context = ctxLine?.str;
    const tempK = temperatureOf(context) ?? temperatureOf(title);
    charts.push({
      page, ...(title ? { title } : {}), ...(context ? { context } : {}), ...(tempK !== undefined ? { tempK } : {}),
      x: f.xAxis, series: f.series, approximate: !f.xCal.snapped || f.yCals.some((c) => !c.cal.snapped),
    });
  }
  return charts;
}
