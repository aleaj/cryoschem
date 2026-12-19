import { useMemo, useState } from 'react';
import { dB } from '../sim/complex';
import type { Network } from '../sim/touchstone';
import { traceColor } from './plotColors';
import { useTheme } from './theme';

export interface Trace { label: string; net: Network; dashed?: boolean }

const W = 300, H = 190, M = { l: 38, r: 8, t: 8, b: 28 };
const COLORS = ['#2563eb', '#dc2626', '#059669', '#9333ea', '#d97706', '#0891b2'];

function niceTicks(lo: number, hi: number, n = 5): number[] {
  const span = hi - lo || 1;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= step0) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Magnitude (dB) vs frequency for selected S_ij of one or more networks (e.g. measured vs datasheet). */
export function SParamPlot({ traces }: { traces: Trace[] }) {
  const { theme } = useTheme();
  const n = Math.max(...traces.map((t) => t.net.nPorts));
  const all = useMemo(() => {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push([i, j]);
    return out;
  }, [n]);
  const [on, setOn] = useState<Set<string>>(() => new Set(n === 1 ? ['11'] : ['21', '11']));

  const series = traces.flatMap((t) =>
    all.filter(([i, j]) => on.has(`${i + 1}${j + 1}`) && i < t.net.nPorts && j < t.net.nPorts).map(([i, j]) => ({
      key: `${t.label}-${i}${j}`, name: `S${i + 1}${j + 1}`, src: t.label, dashed: t.dashed, ij: `${i + 1}${j + 1}`,
      pts: t.net.freqHz.map((f, k) => [f / 1e9, dB(t.net.s[k][i][j])] as [number, number]),
    })),
  // An S_ij that is exactly 0 everywhere is not in the data (e.g. |S21| read from a gain plot): not drawn.
  ).filter((s) => s.pts.some((p) => Number.isFinite(p[1])));
  const xs = series.flatMap((s) => s.pts.map((p) => p[0]));
  // Ideal / very well matched values (< −100 dB) would squash the scale; clip the display there.
  const FLOOR = -100;
  const ys = series.flatMap((s) => s.pts.map((p) => Math.max(FLOOR, p[1]))).filter(Number.isFinite);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 2) { y0 -= 1; y1 += 1; }
  const px = (x: number) => M.l + ((x - x0) / (x1 - x0 || 1)) * (W - M.l - M.r);
  const py = (y: number) => M.t + (1 - (y - y0) / (y1 - y0)) * (H - M.t - M.b);
  const colorOf = (ij: string) => traceColor(COLORS[all.findIndex(([i, j]) => `${i + 1}${j + 1}` === ij) % COLORS.length], theme);

  return (
    <div className="plot">
      <div className="plot-toggles">
        {all.map(([i, j]) => {
          const k = `${i + 1}${j + 1}`;
          return (
            <label key={k} style={{ color: colorOf(k) }}>
              <input type="checkbox" checked={on.has(k)} onChange={() => setOn((s) => { const t = new Set(s); t.has(k) ? t.delete(k) : t.add(k); return t; })} />
              S{k}
            </label>
          );
        })}
      </div>
      {series.length === 0 ? <div className="muted">Select a parameter.</div> : (
        <svg width={W} height={H} className="plot-svg">
          {niceTicks(y0, y1).map((t) => (
            <g key={`y${t}`}>
              <line x1={M.l} x2={W - M.r} y1={py(t)} y2={py(t)} className="grid" />
              <text x={M.l - 4} y={py(t) + 3} textAnchor="end" className="tick">{t}</text>
            </g>
          ))}
          {niceTicks(x0, x1, 6).map((t) => (
            <g key={`x${t}`}>
              <line y1={M.t} y2={H - M.b} x1={px(t)} x2={px(t)} className="grid" />
              <text y={H - M.b + 12} x={px(t)} textAnchor="middle" className="tick">{t}</text>
            </g>
          ))}
          <text x={(W + M.l) / 2} y={H - 3} textAnchor="middle" className="axis">Frequency (GHz)</text>
          <text x={10} y={(H - M.b) / 2} textAnchor="middle" className="axis" transform={`rotate(-90 10 ${(H - M.b) / 2})`}>|S| (dB)</text>
          {series.map((s) => (
            <polyline key={s.key} fill="none" stroke={colorOf(s.ij)} strokeWidth={1.4} strokeDasharray={s.dashed ? '4 3' : undefined}
              points={s.pts.map(([x, y]) => `${px(x)},${py(Math.max(y0, Math.min(y1, y)))}`).join(' ')} />
          ))}
        </svg>
      )}
      {traces.length > 1 && (
        <div className="plot-legend">
          {traces.map((t) => <span key={t.label}><svg width={22} height={6}><line x1={0} x2={22} y1={3} y2={3} stroke="currentColor" strokeDasharray={t.dashed ? '4 3' : undefined} /></svg> {t.label}</span>)}
        </div>
      )}
    </div>
  );
}
