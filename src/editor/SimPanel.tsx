/**
 * Simulation panel (experimental): S-parameters between two chosen ports, and the line temperature along the path.
 * Everything is computed from the Setup (src/sim/); assumptions: docs/SIMULATION.md.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PortRef, Setup } from '../model/types';
import { contributions, linePath, lineTemperature, type LinePath } from '../sim/lineTemp';
import { noiseCascade, noiseContributions } from '../sim/noise';
import { effectiveParams } from '../model/resolve';
import { buildNetwork, KEYS, linGrid, parseFrequency, sweep, type SimNetwork, type SimResult } from '../sim/solve';
import { canCopyImage, copyPngToClipboard, svgToPng } from '../render/clipboard';
import { downloadText } from './fileAccess';
import { PLOT, toLightPlot, traceColor } from './plotColors';
import { useTheme } from './theme';
import './simPanel.css';

const COLORS: Record<string, string> = { '21': '#2563eb', '12': '#d97706', '11': '#059669', '22': '#9333ea' };
const DRAWS = 32;

const fmtF = (hz: number) => (hz >= 1e9 ? `${+(hz / 1e9).toPrecision(4)} GHz` : hz >= 1e6 ? `${+(hz / 1e6).toPrecision(4)} MHz` : `${+(hz / 1e3).toPrecision(4)} kHz`);
const kFromPhotonsUi = (n: number, f: number) => (6.62607015e-34 * f * n) / 1.380649e-23;
const fmtN = (n: number) => (!Number.isFinite(n) ? '∞' : n === 0 ? '0' : n >= 0.01 && n < 1e4 ? n.toPrecision(3) : n.toExponential(2));
const fmtV = (v: number) => (!Number.isFinite(v) ? String(v) : Math.abs(v) >= 1e4 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(2) : v.toFixed(2));
const fmtT = (K: number) => (K >= 1 ? `${+K.toPrecision(3)} K` : `${+(K * 1000).toPrecision(3)} mK`);

/** Tick label: plain for ordinary numbers, 2e11-style for very large or small ones. */
const fmtTick = (t: number) => (t !== 0 && (Math.abs(t) >= 1e5 || Math.abs(t) < 1e-3) ? t.toExponential(1).replace(/\.0e/, 'e').replace('e+', 'e') : String(t));

function niceTicks(lo: number, hi: number, n = 6): number[] {
  const span = hi - lo || 1, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= step0) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

interface Series { key: string; name: string; color: string; y: number[]; band?: { min: number[]; max: number[] } }

/** Line plot vs frequency (GHz) with optional min/max bands, hover readout, box zoom and copy to clipboard. */
function Plot({ x, series, unit, floor, title }: { x: number[]; series: Series[]; unit: string; floor?: number; title?: string }) {
  const W = 760, H = 260, M = { l: 52, r: 12, t: 22, b: 30 };
  const [hover, setHover] = useState<number | null>(null);
  /** Zoom window in data units (x in GHz); y undefined = fit to the visible data. */
  const [zoom, setZoom] = useState<{ x0: number; x1: number; y0?: number; y1?: number } | null>(null);
  const [drag, setDrag] = useState<{ ax: number; ay: number; bx: number; by: number } | null>(null);
  const [copy, setCopy] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const { theme } = useTheme();
  const pc = PLOT[theme];
  const col = (s: Series) => traceColor(s.color, theme);
  const ref = useRef<SVGSVGElement>(null);
  const clipId = useRef(`simclip${Math.random().toString(36).slice(2, 8)}`).current;
  // New frequency grid (not just a new array): show it whole.
  const gridKey = `${x.length}:${x[0]}:${x[x.length - 1]}`;
  useEffect(() => { setZoom(null); }, [gridKey]);
  const xs = x.map((f) => f / 1e9);
  const clip = (v: number) => (floor !== undefined ? Math.max(floor, v) : v);
  if (!xs.length) return <div className="sim-empty">Nothing to plot.</div>;
  const x0 = zoom?.x0 ?? xs[0], x1 = zoom?.x1 ?? xs[xs.length - 1];
  const visible = xs.map((v, i) => (v >= x0 && v <= x1 ? i : -1)).filter((i) => i >= 0);
  const vals = series.flatMap((s) => visible.flatMap((i) => [s.y[i], ...(s.band ? [s.band.min[i], s.band.max[i]] : [])])).map(clip).filter(Number.isFinite);
  let y0: number, y1: number;
  if (zoom?.y0 !== undefined && zoom.y1 !== undefined) { y0 = zoom.y0; y1 = zoom.y1; }
  else {
    y0 = vals.length ? Math.min(...vals) : 0; y1 = vals.length ? Math.max(...vals) : 1;
    if (y1 - y0 < 1e-9 * Math.max(1, Math.abs(y0))) { y0 -= 0.5; y1 += 0.5; }
    const pad = (y1 - y0) * 0.05; y0 -= pad; y1 += pad;
  }
  const pw = W - M.l - M.r, ph = H - M.t - M.b;
  const px = (v: number) => M.l + ((v - x0) / (x1 - x0 || 1)) * pw;
  const py = (v: number) => M.t + (1 - (clip(v) - y0) / (y1 - y0 || 1)) * ph;
  const ux = (sx: number) => x0 + ((sx - M.l) / pw) * (x1 - x0);
  const uy = (sy: number) => y0 + (1 - (sy - M.t) / ph) * (y1 - y0);
  // Draw one point beyond each side of the window so lines reach the edges (clipped).
  const lo = Math.max(0, (visible[0] ?? 0) - 1), hi = Math.min(xs.length - 1, (visible[visible.length - 1] ?? xs.length - 1) + 1);
  const idx = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
  const path = (ys: number[]) => idx.map((i, k) => `${k ? 'L' : 'M'}${px(xs[i]).toFixed(1)} ${py(ys[i]).toFixed(1)}`).join('');
  const area = (mn: number[], mx: number[]) => `${path(mx)}L${[...idx].reverse().map((i) => `${px(xs[i]).toFixed(1)} ${py(mn[i]).toFixed(1)}`).join('L')}Z`;
  const svgPt = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { sx: ((e.clientX - r.left) / r.width) * W, sy: ((e.clientY - r.top) / r.height) * H };
  };
  const onMove = (e: React.MouseEvent) => {
    const { sx, sy } = svgPt(e);
    if (drag) setDrag({ ...drag, bx: sx, by: sy });
    const v = ux(sx);
    let k = -1;
    for (const i of visible) if (k < 0 || Math.abs(xs[i] - v) < Math.abs(xs[k] - v)) k = i;
    setHover(k >= 0 ? k : null);
  };
  const onDown = (e: React.MouseEvent) => { if (e.button !== 0) return; const { sx, sy } = svgPt(e); setDrag({ ax: sx, ay: sy, bx: sx, by: sy }); };
  const onUp = () => {
    if (!drag) return;
    const dx = Math.abs(drag.bx - drag.ax), dy = Math.abs(drag.by - drag.ay);
    setDrag(null);
    if (dx < 6) return; // a click
    const nx0 = ux(Math.min(drag.ax, drag.bx)), nx1 = ux(Math.max(drag.ax, drag.bx));
    // A flat drag zooms the frequency only (y refits); a box zooms both.
    setZoom(dy < 8 ? { x0: nx0, x1: nx1 } : { x0: nx0, x1: nx1, y0: uy(Math.max(drag.ay, drag.by)), y1: uy(Math.min(drag.ay, drag.by)) });
  };
  const doCopy = () => {
    const el = ref.current;
    if (!el) return;
    const c = el.cloneNode(true) as SVGSVGElement;
    c.querySelectorAll('[data-nocopy]').forEach((n) => n.remove());
    if (theme === 'dark') toLightPlot(c); // copies are always light
    c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    c.setAttribute('width', String(W)); c.setAttribute('height', String(H));
    const text = new XMLSerializer().serializeToString(c);
    setCopy('busy');
    // 96 px = 1 in; rasterised at 300 dpi.
    copyPngToClipboard(svgToPng(text, (W / 96) * 25.4, (H / 96) * 25.4, 300))
      .then(() => { setCopy('done'); setTimeout(() => setCopy('idle'), 1500); })
      .catch(() => setCopy('error'));
  };
  const gridC = pc.grid, textC = pc.text;
  return (
    <div className="sim-plot">
      <div className="sim-plot-tools">
        {zoom && <button onClick={() => setZoom(null)} title="Show the whole range (or double-click the plot)">Reset zoom</button>}
        <button onClick={doCopy} disabled={!canCopyImage() || copy === 'busy'}
          title={canCopyImage() ? 'Copy this plot (as shown, with legend) to the clipboard as a PNG' : 'This browser cannot put images on the clipboard'}>
          {copy === 'done' ? 'Copied' : copy === 'error' ? 'Copy failed' : copy === 'busy' ? 'Copying…' : 'Copy'}</button>
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} fontFamily="Arial, Helvetica, sans-serif" fontSize={10}
        onMouseMove={onMove} onMouseDown={onDown} onMouseUp={onUp} onMouseLeave={() => { setHover(null); setDrag(null); }}
        onDoubleClick={() => setZoom(null)} style={{ cursor: 'crosshair', userSelect: 'none' }}>
        <rect x={0} y={0} width={W} height={H} fill={pc.bg} />
        <defs><clipPath id={clipId}><rect x={M.l} y={M.t} width={pw} height={ph} /></clipPath></defs>
        {niceTicks(y0, y1).map((t) => <g key={`y${t}`}><line x1={M.l} x2={W - M.r} y1={py(t)} y2={py(t)} stroke={gridC} /><text x={M.l - 5} y={py(t) + 3.5} textAnchor="end" fill={textC}>{fmtTick(t)}</text></g>)}
        {niceTicks(x0, x1, 8).map((t) => <g key={`x${t}`}><line x1={px(t)} x2={px(t)} y1={M.t} y2={H - M.b} stroke={gridC} /><text x={px(t)} y={H - M.b + 14} textAnchor="middle" fill={textC}>{fmtTick(t)}</text></g>)}
        <rect x={M.l} y={M.t} width={pw} height={ph} fill="none" stroke={pc.frame} />
        <text x={W - M.r} y={H - 3} textAnchor="end" fill={textC} fontWeight={600}>f (GHz)</text>
        <text x={4} y={12} fill={textC} fontWeight={600}>{title ? `${title} — ${unit}` : unit}</text>
        <g clipPath={`url(#${clipId})`}>
          {series.map((s) => s.band && <path key={`b${s.key}`} d={area(s.band.min, s.band.max)} fill={col(s)} fillOpacity={0.13} />)}
          {series.map((s) => <path key={s.key} d={path(s.y)} fill="none" stroke={col(s)} strokeWidth={1.4} />)}
        </g>
        {series.map((s, i) => {
          // Right-aligned legend; entry width from the label length (≈ 5.6 px per character at 10 px).
          const lx = W - M.r - series.slice(i).reduce((acc, t) => acc + 28 + 5.6 * t.name.length, 0);
          return <g key={`l${s.key}`}><line x1={lx} x2={lx + 14} y1={9} y2={9} stroke={col(s)} strokeWidth={2} /><text x={lx + 18} y={12} fill={textC}>{s.name}</text></g>;
        })}
        {hover !== null && !drag && <line data-nocopy="" x1={px(xs[hover])} x2={px(xs[hover])} y1={M.t} y2={H - M.b} stroke={pc.cursor} strokeDasharray="3 3" />}
        {drag && <rect data-nocopy="" x={Math.min(drag.ax, drag.bx)} y={Math.abs(drag.by - drag.ay) < 8 ? M.t : Math.min(drag.ay, drag.by)}
          width={Math.abs(drag.bx - drag.ax)} height={Math.abs(drag.by - drag.ay) < 8 ? ph : Math.abs(drag.by - drag.ay)}
          fill={pc.sel} fillOpacity={0.08} stroke={pc.sel} strokeDasharray="4 3" />}
      </svg>
      <div className="sim-readout">
        {hover !== null ? <>
          <b>{fmtF(x[hover])}</b>
          {series.map((s) => <span key={s.key} style={{ color: col(s) }}>{s.name} {fmtV(s.y[hover])}{s.band ? ` (${fmtV(s.band.min[hover])} … ${fmtV(s.band.max[hover])})` : ''}</span>)}
        </> : <span className="muted">Drag to zoom (a flat drag zooms frequency only), double-click to reset. Hover for values.</span>}
      </div>
    </div>
  );
}

export function SimPanel({ setup, start, end, onClose, onSwap, portName }: {
  setup: Setup; start: PortRef; end: PortRef; onClose: () => void; onSwap: () => void; portName: (r: PortRef) => string;
}) {
  const [tab, setTab] = useState<'s' | 'temp' | 'noise' | 'models'>('s');
  const { theme } = useTheme();
  const [fFrom, setFFrom] = useState('0.1 MHz');
  const [fTo, setFTo] = useState('20 GHz');
  const [points, setPoints] = useState('1001');
  const [ripple, setRipple] = useState(false);
  const [on, setOn] = useState<Set<string>>(() => new Set(['21', '12', '11', '22']));
  const [tFreq, setTFreq] = useState('6 GHz');
  /** Frequency window of the noise plot ('' = default: the HEMT band). */
  const [nFrom, setNFrom] = useState('');
  const [nTo, setNTo] = useState('');
  const [srcT, setSrcT] = useState('');

  const f0 = parseFrequency(fFrom), f1 = parseFrequency(fTo), np = Math.round(Number(points));
  const gridError = f0 === undefined || f1 === undefined ? 'Frequencies: e.g. "0.1 MHz", "20 GHz".'
    : !(f0 > 0) ? 'The start frequency must be above 0 (thermal photon numbers diverge at 0 Hz).' : !(f1 > f0) ? 'The end frequency must be above the start.' : !(np >= 2 && np <= 20001) ? 'Points: 2 … 20001.' : undefined;
  const freq = useMemo(() => (gridError ? [] : linGrid(f0!, f1!, np)), [gridError, f0, f1, np]);

  const built = useMemo((): { net: SimNetwork; path?: LinePath; pathError?: string } | { error: string } => {
    try {
      const net = buildNetwork(setup, start, end);
      try { return { net, path: linePath(setup, start, end, net) }; }
      catch (e) { return { net, pathError: (e as Error).message }; }
    } catch (e) { return { error: (e as Error).message }; }
  }, [setup, start, end]);

  const [result, setResult] = useState<SimResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    if ('error' in built || gridError) { setResult(null); return; }
    let cancelled = false;
    setRunError(null); setProgress(0);
    const t = setTimeout(() => {
      sweep(built.net, freq, ripple ? DRAWS : 0, (x) => { if (!cancelled) setProgress(x); })
        .then((r) => { if (!cancelled) { setResult(r); setProgress(null); } })
        .catch((e) => { if (!cancelled) { setRunError((e as Error).message); setProgress(null); setResult(null); } });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [built, freq, ripple, gridError]);

  const srcTK = srcT.trim() === '' ? undefined : Number(srcT);
  const line = useMemo(() => {
    if ('error' in built || !built.path || !freq.length) return undefined;
    return lineTemperature(built.path, freq, srcTK ?? built.path.sourceTK);
  }, [built, freq, srcTK]);
  const tF = parseFrequency(tFreq);
  const contrib = useMemo(() => ('error' in built || !built.path || !tF ? undefined : contributions(built.path, tF, srcTK ?? built.path.sourceTK)), [built, tF, srcTK]);

  const noise = useMemo(() => ('error' in built || !built.path || !freq.length ? undefined : noiseCascade(setup, built.path, freq, srcTK ?? built.path.sourceTK)), [built, freq, srcTK, setup]);
  /** Band of the first HEMT on the path (else of another amplifier), GHz, as the default window of the noise plot. */
  const ampBand = useMemo(() => {
    if ('error' in built || !built.path) return undefined;
    const amps = built.path.hops.filter((h) => h.active).map((h) => setup.components.find((c) => c.id === h.id)).filter((c) => !!c);
    for (const c of [...amps.filter((c) => c!.type === 'hemt'), ...amps.filter((c) => c!.type !== 'hemt')]) {
      const p = effectiveParams(c!, setup), lo = Number(p.fMinGHz), hi = Number(p.fMaxGHz);
      if (p.fMinGHz !== undefined && p.fMaxGHz !== undefined && hi > lo) return { lo, hi, name: c!.label || c!.id };
    }
    return undefined;
  }, [built, setup]);
  const noiseAt = useMemo(() => ('error' in built || !built.path || !tF ? undefined : noiseContributions(setup, built.path, tF)), [built, tF, setup]);
  const csv = () => {
    if (!result) return;
    const head = ['f_Hz', ...KEYS.flatMap((k) => [`S${k}_dB`, ...(result.band ? [`S${k}_min_dB`, `S${k}_max_dB`] : [])]), ...(line ? ['n_thermal', 'T_eff_K'] : []), ...(noise ? ['n_sys_added_photons', 'T_sys_K', 'chain_gain_dB'] : [])];
    const rows = result.freqHz.map((f, i) => [f, ...KEYS.flatMap((k) => [result.mag[k][i], ...(result.band ? [result.band[k].min[i], result.band[k].max[i]] : [])]), ...(line ? [line.n[i], line.TeffK[i]] : []), ...(noise ? [noise.nSys[i], noise.TsysK[i], noise.gainDb[i]] : [])].join(','));
    const comment = `# CryoSchem simulation (experimental), ${setup.name}: ${portName(start)} → ${portName(end)}. Assumptions: docs/SIMULATION.md\n`;
    downloadText(`${setup.id}-sim.csv`, comment + [head.join(','), ...rows].join('\n') + '\n', 'text/csv');
  };

  const err = 'error' in built ? built.error : gridError ?? runError;
  const warnings = 'error' in built ? [] : [...built.net.warnings, ...(built.path?.warnings ?? [])];
  return (
    <section className="sim-panel" aria-label="Simulation">
      <header className="sim-head">
        <b>Simulation <span className="exp">experimental</span></b>
        <span className="sim-ends" title="Start → end port"><span className="sim-dot start" />{portName(start)} <span className="muted">→</span> <span className="sim-dot end" />{portName(end)}</span>
        <button onClick={onSwap} title="Swap start and end">⇄</button>
        <label>from <input value={fFrom} onChange={(e) => setFFrom(e.target.value)} size={8} /></label>
        <label>to <input value={fTo} onChange={(e) => setFTo(e.target.value)} size={8} /></label>
        <label>points <input value={points} onChange={(e) => setPoints(e.target.value)} size={5} /></label>
        {progress !== null && <span className="muted">computing {Math.round(progress * 100)} %</span>}
        <span className="grow" />
        <nav className="sim-tabs">
          {(['s', 'temp', 'noise', 'models'] as const).map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{{ s: 'S-parameters', temp: 'Line temperature', noise: 'Added noise', models: 'Models & assumptions' }[t]}</button>)}
        </nav>
        <button onClick={csv} disabled={!result} title="Download the curves as CSV">CSV</button>
        <button onClick={onClose} title="Close the simulation (Esc)">×</button>
      </header>
      <div className="sim-body">
        {err && <div className="sim-error">{err}</div>}
        {(() => {
          // Each tab its own warnings: the network's, plus the path's (line temperature) or the noise cascade's.
          const w = 'error' in built ? [] : [...built.net.warnings, ...(tab === 'temp' ? built.path?.warnings ?? [] : tab === 'noise' ? noise?.warnings ?? [] : [])];
          return w.length > 0 && tab !== 'models' && <div className="sim-warn">{w.join(' ')}</div>;
        })()}
        {tab === 's' && result && (
          <>
            <div className="sim-toggles">
              {KEYS.map((k) => <label key={k} style={{ color: traceColor(COLORS[k], theme) }}><input type="checkbox" checked={on.has(k)} onChange={() => setOn((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; })} />|S{k}|</label>)}
              <label title={`Wires without a cable length are taken as 0 length. On: give them random phases instead and show the average over ${DRAWS} draws and the min/max band`}>
                <input type="checkbox" checked={ripple} onChange={(e) => setRipple(e.target.checked)} />ripple band</label>
              <span className="muted">1 = start, 2 = end.{result.band ? ` Curve: average over ${result.draws} random phases of the wires without length (power); band: min/max.` : ''}</span>
            </div>
            <Plot x={result.freqHz} unit="dB" title={`${portName(start)} → ${portName(end)}`} floor={-120}
              series={KEYS.filter((k) => on.has(k)).map((k) => ({ key: k, name: `|S${k}|`, color: COLORS[k], y: result.mag[k], band: result.band?.[k] }))} />
          </>
        )}
        {tab === 'temp' && ('error' in built ? null : built.pathError ? <div className="sim-error">{built.pathError}</div> : line && built.path && (
          <div className="sim-temp">
            <div>
              <div className="sim-toggles">
                <label>source temperature <input value={srcT} placeholder={`${built.path.sourceTK} K`} onChange={(e) => setSrcT(e.target.value)} size={7} /> K</label>
                <span className="muted">Thermal photons at the end port: n_out = τ n_in + (1 − τ) n_BE(T) per element (Krinner et al., EPJ Quantum Technol. 6, 2 (2019)).</span>
              </div>
              <Plot x={line.freqHz} unit="T_eff (mK)" title={`Line temperature at ${portName(end)}`} series={[{ key: 't', name: 'T_eff mK', color: '#dc2626', y: line.TeffK.map((T) => T * 1000) }]} />
            </div>
            <div className="sim-contrib">
              <label>at <input value={tFreq} onChange={(e) => setTFreq(e.target.value)} size={7} /></label>
              {contrib && tF && <>
                <div><b>n = {contrib.total.toExponential(2)}</b>, T_eff = {fmtT(line.TeffK.length ? (6.62607015e-34 * tF) / (1.380649e-23 * Math.log1p(1 / contrib.total)) : 0)}</div>
                <table><thead><tr><th>from</th><th>T</th><th>photons</th><th>share</th></tr></thead>
                  <tbody>{contrib.rows.map((r) => <tr key={r.stage}><td>{r.stage}</td><td>{fmtT(r.TK)}</td><td>{r.n.toExponential(2)}</td><td>{(r.share * 100).toFixed(1)} %</td></tr>)}</tbody></table>
              </>}
            </div>
          </div>
        ))}
        {tab === 'noise' && ('error' in built ? null : built.pathError ? <div className="sim-error">{built.pathError}</div> : noise && built.path && (
          <div className="sim-temp">
            <div>
              <div className="sim-toggles">
                <span className="muted">Added noise of the chain start → end, referred to the start (Friis): n_sys = Σ n_i / (G_1 ⋯ G_(i−1)); passive elements
                  n_i = (1/G − 1) n_BE(T); amplifiers from their noise parameters. T_sys = h f n_sys / k_B. Pick the start at the sample, the end at RT.</span>
              </div>
              {(() => {
                // Plot window: own from/to, default the HEMT band (outside it the generic gain tapers off and n_sys
                // grows; n_sys ∝ 1/f at low f). The table and the CSV keep the whole sweep.
                const defLo = ampBand ? ampBand.lo * 1e9 : noise.freqHz[0], defHi = ampBand ? ampBand.hi * 1e9 : noise.freqHz[noise.freqHz.length - 1];
                const lo = nFrom.trim() ? parseFrequency(nFrom) : defLo, hi = nTo.trim() ? parseFrequency(nTo) : defHi;
                const bad = lo === undefined || hi === undefined || !(hi > lo);
                let ix = bad ? [] : noise.freqHz.map((f, i) => (f >= lo! && f <= hi! ? i : -1)).filter((i) => i >= 0);
                const tooFew = !bad && ix.length < 2;
                if (bad || tooFew) ix = noise.freqHz.map((_, i) => i);
                return <>
                  <div className="sim-toggles">
                    <label>plot from <input value={nFrom} placeholder={fmtF(defLo)} onChange={(e) => setNFrom(e.target.value)} size={8} /></label>
                    <label>to <input value={nTo} placeholder={fmtF(defHi)} onChange={(e) => setNTo(e.target.value)} size={8} /></label>
                    <span className="muted">{bad ? 'Range not understood: whole sweep shown.' : tooFew ? 'Fewer than 2 sweep points in this range: whole sweep shown.'
                      : nFrom.trim() || nTo.trim() ? '' : ampBand ? `Default: band of ${ampBand.name}.` : 'No amplifier band set on the path (Band low / high): whole sweep.'}</span>
                  </div>
                  <Plot x={ix.map((i) => noise.freqHz[i])} unit="n_sys (photons)" title={`Added noise ${portName(start)} → ${portName(end)}`} series={[
                    { key: 'n', name: 'n_sys', color: '#7c3aed', y: ix.map((i) => noise.nSys[i]) },
                    { key: 'q', name: 'quantum limit 1/2', color: '#94a3b8', y: ix.map(() => 0.5) },
                  ]} />
                </>;
              })()}
            </div>
            <div className="sim-contrib">
              <label>at <input value={tFreq} onChange={(e) => setTFreq(e.target.value)} size={7} /></label>
              {noiseAt && tF && <>
                <div><b>n_sys = {noiseAt.total.toPrecision(3)}</b> photons, T_sys = {fmtT(kFromPhotonsUi(noiseAt.total, tF))},
                  gain {(noiseAt.rows.reduce((a, r) => a + r.gainDb, 0)).toFixed(1)} dB</div>
                <table><thead><tr><th>element</th><th>G (dB)</th><th>n own</th><th>n at input</th><th>share</th></tr></thead>
                  <tbody>{noiseAt.rows.filter((r) => r.share >= 0.001 || r.active).map((r, i) => <tr key={i} title={r.how ?? `${r.stage}, ${fmtT(r.TK)}`}>
                    <td>{r.name}</td><td>{r.gainDb.toFixed(2)}</td><td>{fmtN(r.nOwn)}</td><td>{fmtN(r.nRef)}</td><td>{(r.share * 100).toFixed(1)} %</td></tr>)}</tbody></table>
                <div className="muted">Rows below 0.1 % hidden. Hover a row for its source.</div>
              </>}
            </div>
          </div>
        ))}
        {tab === 'models' && !('error' in built) && (
          <div className="sim-models">
            <h4>Elements in the simulated network</h4>
            <table><thead><tr><th>element</th><th>stage</th><th>model</th><th>notes</th></tr></thead>
              <tbody>{built.net.elements.map((e) => <tr key={e.id} className={e.source}><td>{e.label ? `${e.label} (${e.id})` : e.id}</td><td>{e.stage}</td><td>{e.model}</td><td>{e.notes.join('; ')}</td></tr>)}</tbody></table>
            <h4>Wires</h4>
            <ul>{built.net.wireRows.map((w) => <li key={w.id}>{w.text}{w.notes.length ? <span className="muted"> — {w.notes.join('; ')}</span> : null}</li>)}</ul>
            {warnings.length > 0 && <><h4>Warnings</h4><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></>}
            <h4>Assumptions (docs/SIMULATION.md)</h4>
            <ul className="muted">
              <li>Every element port: matched (no impedance mismatch; reflections only from Touchstone data, a return-loss parameter, open sample ports and filter stop bands); every wire (connector pair): 0.1 dB loss. Unconnected ports, ports with a 50 Ω termination on them and unmodelled elements (e.g. RT instruments): matched loads. Samples: ports open unless joined by "Through connections (simulation)".</li>
              <li>Generic models: attenuators flat; isolator −20 dB, dual-junction −40 dB reverse; circulator 0 dB / −20 dB; coupler directivity 20 dB; switch −60 dB to other throws; amplifiers −40 dB reverse; low-pass and band-pass ideal: 0 dB in band, −60 dB outside; Eccosorb 0.1 dB (placeholder); thermometer on an RF line: ideal thru. Outside a part's band, isolation and gain fall to 0 dB within one octave.</li>
              <li>Cable loss: COAX CO. catalogue 2022 (300 K and 4 K; linear in T between); half of each cable at each end's stage temperature. Phase from the length with v ≈ 0.70 c; wires without a length are 0 length (optional ripple band: random phases).</li>
              <li>Line temperature: elements at their stage temperature, matched (reflections ignored), passive. Measured or vendor data replace the generic model of an element.</li>
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
