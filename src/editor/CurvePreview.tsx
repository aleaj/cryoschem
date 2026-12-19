/** Small plot of one measured curve (x in GHz), e.g. noise temperature vs frequency. Display only. */
export function CurvePreview({ points, yLabel, width = 300, height = 120 }: { points: [number, number][]; yLabel: string; width?: number; height?: number }) {
  if (points.length < 2) return null;
  const M = { l: 38, r: 8, t: 6, b: 24 };
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
  const px = (x: number) => M.l + ((x - x0) / (x1 - x0 || 1)) * (width - M.l - M.r);
  const py = (y: number) => M.t + (1 - (y - y0) / (y1 - y0)) * (height - M.t - M.b);
  const fmt = (v: number) => String(Number(v.toPrecision(3)));
  return (
    <svg width={width} height={height} className="plot-svg" role="img" aria-label={`${yLabel} from ${fmt(y0)} to ${fmt(y1)}, ${fmt(x0)}–${fmt(x1)} GHz`}>
      <line x1={M.l} x2={width - M.r} y1={py(y0)} y2={py(y0)} className="grid" />
      <line x1={M.l} x2={width - M.r} y1={py(y1)} y2={py(y1)} className="grid" />
      <text x={M.l - 4} y={py(y1) + 3} textAnchor="end" className="tick">{fmt(y1)}</text>
      <text x={M.l - 4} y={py(y0) + 3} textAnchor="end" className="tick">{fmt(y0)}</text>
      <text x={M.l} y={height - M.b + 12} textAnchor="start" className="tick">{fmt(x0)}</text>
      <text x={width - M.r} y={height - M.b + 12} textAnchor="end" className="tick">{fmt(x1)}</text>
      <text x={(width + M.l) / 2} y={height - 3} textAnchor="middle" className="axis">Frequency (GHz)</text>
      <text x={10} y={(height - M.b) / 2} textAnchor="middle" className="axis" transform={`rotate(-90 10 ${(height - M.b) / 2})`}>{yLabel}</text>
      <polyline fill="none" className="trace" strokeWidth={1.4} points={points.map(([x, y]) => `${px(x).toFixed(1)},${py(y).toFixed(1)}`).join(' ')} />
    </svg>
  );
}
