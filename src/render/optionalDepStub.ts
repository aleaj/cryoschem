/**
 * Stand-in for jsPDF's optional dependencies (html2canvas, canvg, dompurify). jsPDF only loads them
 * inside doc.html() and addSvgAsImage(), which CryoSchem never calls (PDF export goes through svg2pdf.js).
 * vite.config.ts aliases the three packages to this file so ~380 kB stay out of the bundle.
 */
export default function notBundled(): never {
  throw new Error('This jsPDF feature is not bundled in CryoSchem (html2canvas / canvg / dompurify are stubbed).');
}
