/**
 * Export dialog: SVG / PDF of the current setup in two presets, with a live preview.
 * The drawing is rendered from the Setup document by src/render/exportSvg.tsx (never from the canvas).
 * The preview is the exported SVG itself, shown through an <img> (object URL), not injected as markup.
 */
import { useEffect, useMemo, useState } from 'react';
import type { Setup } from '../model/types';
import { exportFileName, renderSetupSvg, type ExportResult } from '../render/exportSvg';
import {
  DETAILED_DEFAULTS, JOURNAL_WIDTHS, PUB_FONT_RANGE, PUB_SYMBOL_RANGE, PUBLICATION_DEFAULTS,
  type DetailedOptions, type ExportPreset, type PublicationOptions,
} from '../render/paper';
import { canCopyImage, CLIPBOARD_DPI, copyPngToClipboard, svgToPng } from '../render/clipboard';
import './exportDialog.css';

/** px per mm at 100 % zoom (CSS px are 1/96 in). */
const PX_PER_MM = 96 / 25.4;

function saveBlob(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const fmt = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);

export function ExportDialog({ setup, onClose }: { setup: Setup; onClose: () => void }) {
  const [preset, setPreset] = useState<ExportPreset>('detailed');
  const [pub, setPub] = useState<PublicationOptions>(PUBLICATION_DEFAULTS);
  const [det, setDet] = useState<DetailedOptions>(() => ({ ...DETAILED_DEFAULTS, generatedOn: today() }));
  const [widthChoice, setWidthChoice] = useState<string>(() => JOURNAL_WIDTHS.find((j) => j.mm === PUBLICATION_DEFAULTS.widthMm)?.id ?? 'custom');
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [busy, setBusy] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);

  const result = useMemo((): { ok: ExportResult } | { error: string } => {
    try { return { ok: renderSetupSvg(setup, preset === 'publication' ? pub : det) }; }
    catch (e) { return { error: (e as Error).message }; }
  }, [setup, preset, pub, det]);
  const res = 'ok' in result ? result.ok : undefined;

  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!res) { setUrl(undefined); return; }
    const u = URL.createObjectURL(new Blob([res.svg], { type: 'image/svg+xml' }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [res]);

  const downloadSvg = () => res && saveBlob(exportFileName(setup, preset, 'svg'), new Blob([res.svg], { type: 'image/svg+xml' }));
  const downloadPdf = async () => {
    if (!res) return;
    setBusy('Generating PDF…'); setPdfError(null);
    try {
      const { svgToPdf } = await import('../render/pdf');
      saveBlob(exportFileName(setup, preset, 'pdf'), await svgToPdf(res.svg, res.widthMm, res.heightMm, setup.name));
    } catch (e) { setPdfError(`PDF: ${(e as Error).message || String(e)}`); }
    finally { setBusy(null); }
  };

  const copyImage = async () => {
    if (!res) return;
    setBusy('Copying image…'); setPdfError(null);
    try { await copyPngToClipboard(svgToPng(res.svg, res.widthMm, res.heightMm)); setBusy('Copied to clipboard'); setTimeout(() => setBusy(null), 1800); }
    catch (e) { setPdfError((e as Error).message || String(e)); setBusy(null); }
  };

  const P = <K extends keyof PublicationOptions>(k: K, v: PublicationOptions[K]) => setPub((o) => ({ ...o, [k]: v }));
  const D = <K extends keyof DetailedOptions>(k: K, v: DetailedOptions[K]) => setDet((o) => ({ ...o, [k]: v }));
  const check = (label: string, value: boolean, set: (v: boolean) => void, title?: string) => (
    <label className="xd-check" title={title}><input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />{label}</label>
  );

  const imgStyle = zoom === 'fit' || !res ? undefined : { width: res.widthMm * PX_PER_MM * zoom, height: res.heightMm * PX_PER_MM * zoom };

  return (
    <div className="xd-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="xd" role="dialog" aria-modal="true" aria-label="Export">
        <div className="xd-head">
          <div className="xd-title">Export</div>
          <div className="xd-tabs" role="tablist">
            <button role="tab" aria-selected={preset === 'detailed'} className={preset === 'detailed' ? 'on' : ''} onClick={() => setPreset('detailed')}>Detailed (lab)</button>
            <button role="tab" aria-selected={preset === 'publication'} className={preset === 'publication' ? 'on' : ''} onClick={() => setPreset('publication')}>Publication</button>
          </div>
          <button className="xd-close" onClick={onClose} title="Close (Esc)">×</button>
        </div>
        <div className="xd-body">
          <div className="xd-opts">
            {preset === 'detailed' ? (
              <>
                <p className="xd-hint">Lab notebook / wall sheet with labels, part names, serials, cables, legend, parts table and title block.</p>
                <div className="xd-row">
                  <span>Paper</span>
                  <select value={det.paper} onChange={(e) => D('paper', e.target.value as DetailedOptions['paper'])}>
                    <option value="auto" title="A4 if the smallest text stays at 8 pt or more, else A3">Auto (A4 or A3)</option>
                    <option value="A4">A4</option>
                    <option value="A3">A3</option>
                  </select>
                </div>
                <div className="xd-row">
                  <span>Orientation</span>
                  <select value={det.orientation} onChange={(e) => D('orientation', e.target.value as DetailedOptions['orientation'])}>
                    <option value="auto">Auto</option>
                    <option value="portrait">Portrait</option>
                    <option value="landscape">Landscape</option>
                  </select>
                </div>
                {check('Compact layout for export (does not change your diagram)', det.compact, (v) => D('compact', v),
                  'Runs the tidy layout on a copy, with spacing sized to the labels, so the text can be larger')}
                {check('Fill the page height', det.fillHeight, (v) => D('fillHeight', v),
                  'Spreads the elements vertically so the drawing reaches the bottom of the page; symbols and text keep their size')}
                {check('Notes (numbered, listed below the drawing)', det.notes, (v) => D('notes', v))}
                {check('Parts table', det.bom, (v) => D('bom', v))}
                {check('Cable labels on wires', det.cableLabels, (v) => D('cableLabels', v))}
                {check('Legend', det.legend, (v) => D('legend', v))}
                {check('Tag colours', det.tagColours, (v) => D('tagColours', v), 'Draw tagged elements and wires in their tag colour (the first tag by name; wins over cable colours) and list the tags in the legend')}
                {check('Cable colours', det.cableColours, (v) => D('cableColours', v), 'Draw wires in the colour of their cable material and list the materials in the legend')}
                <p className="xd-hint">Margins {det.marginMm} mm. The drawing is scaled to fit: smallest text (port names) at most {det.fontPt} pt, warned below 6 pt; labels are larger. Legend and tables at {det.tableFontPt} pt.</p>
              </>
            ) : (
              <>
                <p className="xd-hint">Figure for a paper: exact width, monochrome, element values only.</p>
                <div className="xd-row">
                  <span>Width</span>
                  <select value={widthChoice} onChange={(e) => {
                    setWidthChoice(e.target.value);
                    const w = JOURNAL_WIDTHS.find((j) => j.id === e.target.value);
                    if (w) P('widthMm', w.mm);
                  }}>
                    {JOURNAL_WIDTHS.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
                    <option value="custom">Custom…</option>
                  </select>
                </div>
                {widthChoice === 'custom' && (
                  <div className="xd-row">
                    <span>Width (mm)</span>
                    <input type="number" min={20} max={400} step={0.5} value={pub.widthMm}
                      onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 20 && v <= 400) P('widthMm', v); }} />
                  </div>
                )}
                <p className="xd-note">Column widths change; check the journal's current guidelines.</p>
                <div className="xd-row">
                  <span>Text size (pt)</span>
                  <input type="number" min={PUB_FONT_RANGE[0]} max={PUB_FONT_RANGE[1]} step={0.5} value={pub.fontPt}
                    onChange={(e) => { const v = Number(e.target.value); if (v >= PUB_FONT_RANGE[0] && v <= PUB_FONT_RANGE[1]) P('fontPt', v); }} />
                </div>
                <div className="xd-row">
                  <span>Symbol size (mm)</span>
                  <input type="number" min={PUB_SYMBOL_RANGE[0]} max={PUB_SYMBOL_RANGE[1]} step={0.5} value={pub.symbolMm}
                    title="Printed height of a standard symbol box. The spacing adapts; symbols are drawn smaller only if the figure does not fit the width otherwise."
                    onChange={(e) => { const v = Number(e.target.value); if (v >= PUB_SYMBOL_RANGE[0] && v <= PUB_SYMBOL_RANGE[1]) P('symbolMm', v); }} />
                </div>
                {check('Compact layout for export (does not change your diagram)', pub.compact, (v) => P('compact', v),
                  'Runs the tidy layout on a copy, with spacing sized to the figure text')}
                {check('Part names (manufacturer + model)', pub.partNames, (v) => P('partNames', v))}
                {check('Instance labels (e.g. SW1)', pub.instanceLabels, (v) => P('instanceLabels', v),
                  'Without this, a label is shown only for elements that have no value (e.g. a sample)')}
                {check('DC looms in colour', pub.colourBus, (v) => P('colourBus', v))}
                {check('Legend', pub.legend, (v) => P('legend', v))}
                {check('Tag colours', pub.tagColours, (v) => P('tagColours', v), 'Draw tagged elements and wires in their tag colour (the first tag by name; wins over cable colours) and list the tags in the legend')}
                {check('Cable colours', pub.cableColours, (v) => P('cableColours', v), 'Draw wires in the colour of their cable material and list the materials in the legend')}
                <p className="xd-hint">Lines {pub.wirePt} pt, symbol outlines {pub.symbolPt} pt (at printed size).</p>
              </>
            )}
            <div className="xd-info">
              {res && (
                <>
                  <div><b>Size</b> {fmt(res.widthMm)} × {fmt(res.heightMm)} mm{res.paper ? ` (${res.paper} ${res.orientation})` : ''}</div>
                  <div><b>{preset === 'detailed' ? 'Smallest text in drawing' : 'Text in drawing'}</b> {fmt(res.textPt)} pt</div>
                  <div><b>Symbols</b> {fmt(res.scale * 44, 1)} mm{preset === 'publication' ? ` (set ${pub.symbolMm} mm)` : ''}</div>
                </>
              )}
              {'error' in result && <div className="xd-warn">Export failed: {result.error}</div>}
              {res?.warnings.map((w) => <div key={w} className="xd-warn">{w}</div>)}
              {pdfError && <div className="xd-warn">{pdfError}</div>}
            </div>
          </div>
          <div className="xd-preview">
            <div className="xd-zoom">
              <span>Preview</span>
              <select value={String(zoom)} onChange={(e) => setZoom(e.target.value === 'fit' ? 'fit' : Number(e.target.value))}>
                <option value="fit">Fit</option>
                <option value="1">100 % (≈ printed size)</option>
                <option value="2">200 %</option>
                <option value="4">400 %</option>
              </select>
            </div>
            <div className={`xd-canvas ${zoom === 'fit' ? 'fit' : ''}`}>
              {url && <img src={url} alt="Export preview" style={imgStyle} />}
            </div>
          </div>
        </div>
        <div className="xd-foot">
          <span className="xd-files">{exportFileName(setup, preset, 'svg')} · {exportFileName(setup, preset, 'pdf')}</span>
          {busy && <span className="xd-busy">{busy}</span>}
          {canCopyImage() && <button onClick={() => void copyImage()} disabled={!res || !!busy} title={`PNG at ${CLIPBOARD_DPI} dpi (at most 6000 px on the long side), white background`}>Copy image</button>}
          <button onClick={downloadSvg} disabled={!res}>Download SVG</button>
          <button className="primary" onClick={downloadPdf} disabled={!res || !!busy}>Download PDF</button>
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
