/**
 * Vector PDF from the exporter's SVG, in the browser: jsPDF + svg2pdf.js, with an embedded TrueType font.
 *
 * The standard PDF fonts (Helvetica etc.) use WinAnsi encoding and have no Ω, −, ≈, … so the PDF uses
 * Arimo Regular (SIL Open Font License 1.1; metric-compatible with Arial/Helvetica, the design Liberation Sans
 * is based on), from the npm package @expo-google-fonts/arimo. jsPDF embeds only the glyphs used.
 * Everything here is loaded on demand, so the PDF libraries and the font are not part of the editor's start-up.
 */

/** Font name registered with jsPDF; the SVG's font-family is replaced by it for the PDF only. */
const PDF_FONT = 'Arimo';

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

let fontB64: Promise<string> | undefined;
function loadFont(): Promise<string> {
  fontB64 ??= import('@expo-google-fonts/arimo/400Regular/Arimo_400Regular.ttf?url')
    .then((m: { default: string }) => fetch(m.default))
    .then((r) => { if (!r.ok) throw new Error(`Could not load the PDF font (${r.status}).`); return r.arrayBuffer(); })
    .then(toBase64)
    .catch((e) => { fontB64 = undefined; throw e; });
  return fontB64;
}

/** Convert an SVG document (as produced by renderSetupSvg) to a one-page PDF of exactly widthMm × heightMm. */
export async function svgToPdf(svg: string, widthMm: number, heightMm: number, title?: string): Promise<Blob> {
  const [{ jsPDF }, { svg2pdf }, font] = await Promise.all([import('jspdf'), import('svg2pdf.js'), loadFont()]);
  const doc = new jsPDF({
    unit: 'mm', format: [widthMm, heightMm], orientation: widthMm > heightMm ? 'landscape' : 'portrait', compress: true,
  });
  doc.addFileToVFS('Arimo-Regular.ttf', font);
  doc.addFont('Arimo-Regular.ttf', PDF_FONT, 'normal');
  doc.setFont(PDF_FONT, 'normal');
  doc.setProperties({ title: title ?? '', creator: 'CryoSchem' });

  const forPdf = svg.replace(/font-family="[^"]*"/g, `font-family="${PDF_FONT}"`);
  const parsed = new DOMParser().parseFromString(forPdf, 'image/svg+xml');
  if (parsed.getElementsByTagName('parsererror').length) throw new Error('The exported SVG could not be parsed.');
  // svg2pdf reads computed geometry for some elements; attach the SVG off-screen while converting.
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:0;height:0;overflow:hidden';
  const el = document.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
  host.appendChild(el);
  document.body.appendChild(host);
  try {
    await svg2pdf(el, doc, { x: 0, y: 0, width: widthMm, height: heightMm });
  } finally {
    host.remove();
  }
  return doc.output('blob');
}
