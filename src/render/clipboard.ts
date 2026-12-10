/**
 * Copy an exported drawing to the clipboard as a PNG (for pasting into slides, notes, chat, e-mail).
 * The SVG from exportSvg.tsx is rasterised through an <img> + <canvas>; nothing is taken from the live canvas.
 * Browser only.
 */

/** Default resolution of the copied image. */
export const CLIPBOARD_DPI = 200;
/** Cap on the longer side, px: keeps A3 sheets from producing huge clipboard images. */
const MAX_SIDE_PX = 6000;

export const canCopyImage = () =>
  typeof navigator !== 'undefined' && !!navigator.clipboard?.write && typeof ClipboardItem !== 'undefined';

/** Rasterise an SVG document (with physical size in mm) to a PNG blob on a white background. */
export async function svgToPng(svg: string, widthMm: number, heightMm: number, dpi = CLIPBOARD_DPI): Promise<Blob> {
  let s = dpi / 25.4;
  s = Math.min(s, MAX_SIDE_PX / Math.max(widthMm, heightMm));
  const w = Math.max(1, Math.round(widthMm * s));
  const h = Math.max(1, Math.round(heightMm * s));
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas not available');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('PNG encoding failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Put a PNG on the clipboard. `png` may be a promise so the call can be made straight from the click handler
 * (Safari only allows clipboard writes that start inside the user gesture).
 */
export async function copyPngToClipboard(png: Blob | Promise<Blob>): Promise<void> {
  if (!canCopyImage()) throw new Error('This browser cannot put images on the clipboard. Use Export… → Download SVG/PDF.');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
