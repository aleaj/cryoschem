/**
 * Positioned text and stroked paths of a pdf.js page, for the chart reader (model/pdfCharts.ts). Kept free of the
 * pdf.js loader (pdfText.ts) so it can also run in Node (tests, scripts) with the legacy build of pdfjs-dist.
 *
 * Paths: pdf.js (v5+) hands each path as `constructPath(paintOp, [drawOps], minMax)` in the user space of the
 * current transformation matrix; the matrix is tracked here through save / restore / transform, and vertices are
 * mapped to page space. Only stroked paths are kept, with their stroke colour (RGB, as pdf.js reports it), width and
 * dash pattern;
 * Bézier and quadratic segments contribute their end point only.
 */
import type { ChartStroke, ChartText } from '../model/pdfCharts';

type Mat = [number, number, number, number, number, number];

const mul = (m: Mat, n: number[]): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

/** The subset of pdf.js's OPS used here. */
export interface PdfOps { save: number; restore: number; transform: number; setStrokeRGBColor: number; setLineWidth: number; setDash: number; setGState: number; constructPath: number; stroke: number; closeStroke: number }

/** Minimal shape of a pdf.js page used here. */
export interface PdfPageLike {
  getTextContent(): Promise<{ items: unknown[] }>;
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
}

/** Text runs (with rotation) of a page. */
export async function pageTexts(page: PdfPageLike): Promise<ChartText[]> {
  const tc = await page.getTextContent();
  const out: ChartText[] = [];
  for (const it of tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
    if (typeof it.str !== 'string' || !it.transform) continue;
    const [a, b, c, d, x, y] = it.transform;
    out.push({ str: it.str, x, y, w: it.width || 0, h: it.height || Math.hypot(c, d) || Math.hypot(a, b), angle: (Math.atan2(b, a) * 180) / Math.PI });
  }
  return out;
}

const hex = (v: unknown): string => {
  if (typeof v === 'string') return v.toLowerCase();
  if (Array.isArray(v) && v.length >= 3) return `#${v.slice(0, 3).map((x) => Math.round(Number(x) > 1 ? Number(x) : Number(x) * 255).toString(16).padStart(2, '0')).join('')}`;
  return '#000000';
};

/** Dash pattern in page units, rounded: a style key for telling curves of one colour apart ("" = solid). */
const dashKey = (arr: unknown, ctm: Mat): string => {
  const sc = Math.hypot(ctm[0], ctm[1]);
  return Array.isArray(arr) ? arr.map((v) => Math.round(Number(v) * sc * 10) / 10).join(',') : '';
};

/** Stroked paths of a page in page coordinates. Never throws on unexpected operator data (skips it). */
export async function pageStrokes(page: PdfPageLike, OPS: PdfOps): Promise<ChartStroke[]> {
  const ops = await page.getOperatorList();
  let ctm: Mat = [1, 0, 0, 1, 0, 0], color = '#000000', width = 1, dash = '';
  const stack: [Mat, string, number, string][] = [];
  const out: ChartStroke[] = [];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const f = ops.fnArray[i], a = ops.argsArray[i] as unknown[];
    try {
      if (f === OPS.save) stack.push([ctm, color, width, dash]);
      else if (f === OPS.restore) [ctm, color, width, dash] = stack.pop() ?? [ctm, color, width, dash];
      else if (f === OPS.transform) ctm = mul(ctm, a as number[]);
      else if (f === OPS.setStrokeRGBColor) color = hex(a.length === 1 ? a[0] : a);
      else if (f === OPS.setLineWidth) width = Number(a[0]);
      else if (f === OPS.setDash) dash = dashKey(a[0], ctm);
      else if (f === OPS.setGState) {
        // Graphics state dictionaries can also set the line width ("LW") and the dash pattern ("D": [array, phase]).
        for (const [k, v] of (a[0] as [string, unknown][]) ?? []) {
          if (k === 'LW') width = Number(v);
          else if (k === 'D' && Array.isArray(v)) dash = dashKey(v[0], ctm);
        }
      }
      else if (f === OPS.constructPath && (a[0] === OPS.stroke || a[0] === OPS.closeStroke)) {
        const d = (a[1] as ArrayLike<number>[])?.[0];
        if (!d) continue;
        const pt = (x: number, y: number): [number, number] => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
        const subpaths: [number, number][][] = [];
        let cur: [number, number][] | undefined;
        for (let k = 0; k < d.length;) {
          const op = d[k++];
          if (op === 0) { cur = [pt(d[k], d[k + 1])]; subpaths.push(cur); k += 2; }
          else if (op === 1) { cur?.push(pt(d[k], d[k + 1])); k += 2; }
          else if (op === 2) { cur?.push(pt(d[k + 4], d[k + 5])); k += 6; }
          else if (op === 3) { cur?.push(pt(d[k + 2], d[k + 3])); k += 4; }
          else if (op === 4) { /* closePath */ }
          else break;
        }
        if (subpaths.length) out.push({ color, width: width * Math.hypot(ctm[0], ctm[1]), ...(dash ? { dash } : {}), subpaths });
      }
    } catch { /* unexpected operator data: skip */ }
  }
  return out;
}
