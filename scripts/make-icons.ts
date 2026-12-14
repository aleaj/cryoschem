/**
 * `npm run icons`: the app icons in build/icons/, drawn from docs/logo.svg (only <rect> and <line> elements are
 * read; the logo is made of those). No dependencies: shapes are rasterised with 8×8 supersampling and written as
 * PNG, ICO (PNG entries) and ICNS (PNG entries). The logo sits on a white rounded square so it stays visible on dark
 * taskbars and docks. Outputs go to build/icons/ (not committed); the packaging steps run this script.
 *   cryoschem.ico   Windows (exe, installer, shortcuts): 16–256 px
 *   cryoschem.icns  macOS app bundle: 16–1024 px, macOS icon grid (plate 824/1024)
 *   cryoschem.png   Linux (.desktop): 512 px
 *   wizard-*.bmp    Windows installer pictures (logo on white, no plate): header image and welcome-page image
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

type Rgb = [number, number, number];
type Shape = { kind: 'rect'; x: number; y: number; w: number; h: number; r: number; fill: Rgb }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; fill: Rgb };

const hex = (s: string): Rgb => { const h = s.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb; };
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

const svg = readFileSync('docs/logo.svg', 'utf8');
const shapes: Shape[] = [...svg.matchAll(/<(rect|line)\b[^>]*>/g)].map((m) => {
  const a = attrs(m[0]);
  return m[1] === 'rect'
    ? { kind: 'rect', x: +a.x, y: +a.y, w: +a.width, h: +a.height, r: +(a.rx ?? 0), fill: hex(a.fill) }
    : { kind: 'line', x1: +a.x1, y1: +a.y1, x2: +a.x2, y2: +a.y2, w: +a['stroke-width'], fill: hex(a.stroke) };
});
if (shapes.length === 0) throw new Error('no <rect>/<line> in docs/logo.svg');

/** Signed-distance-free inside tests in logo units (0..64). */
const inRoundRect = (px: number, py: number, x: number, y: number, w: number, h: number, r: number) => {
  if (px < x || px > x + w || py < y || py > y + h) return false;
  const cx = Math.min(Math.max(px, x + r), x + w - r), cy = Math.min(Math.max(py, y + r), y + h - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
};
const inShape = (s: Shape, px: number, py: number) => {
  if (s.kind === 'rect') return inRoundRect(px, py, s.x, s.y, s.w, s.h, s.r);
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / (dx * dx + dy * dy)));
  return (px - s.x1 - t * dx) ** 2 + (py - s.y1 - t * dy) ** 2 <= (s.w / 2) ** 2; // round caps
};

/**
 * RGBA image of `size` px. The plate (white rounded square) spans `plate` of the canvas, centred; the 64-unit logo
 * box spans `logo` of the plate.
 */
function render(size: number, plate: number, logo = 0.86): Uint8Array {
  const SS = 8, out = new Uint8Array(size * size * 4);
  const p0 = size * (1 - plate) / 2, pw = size * plate, pr = pw * 0.2;
  const l0 = p0 + pw * (1 - logo) / 2, scale = (pw * logo) / 64;
  const plateRgb: Rgb = [255, 255, 255], edge: Rgb = [214, 219, 228];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const px = x + (sx + 0.5) / SS, py = y + (sy + 0.5) / SS;
      if (!inRoundRect(px, py, p0, p0, pw, pw, pr)) continue;
      // Hairline border so the white plate does not vanish on white backgrounds.
      const bw = Math.max(0.5, size / 170);
      let c = inRoundRect(px, py, p0 + bw, p0 + bw, pw - 2 * bw, pw - 2 * bw, Math.max(0, pr - bw)) ? plateRgb : edge;
      const lx = (px - l0) / scale, ly = (py - l0) / scale;
      for (const s of shapes) if (inShape(s, lx, ly)) c = s.fill; // later shapes on top, as in SVG
      r += c[0]; g += c[1]; b += c[2]; a++;
    }
    const i = (y * size + x) * 4;
    if (a) { out[i] = Math.round(r / a); out[i + 1] = Math.round(g / a); out[i + 2] = Math.round(b / a); }
    out[i + 3] = Math.round((255 * a) / (SS * SS));
  }
  return out;
}

/** Logo only (no plate) on white, `w`×`h` px, logo box `logoPx` wide centred at (w/2, cy). 24-bit BGR rows. */
function onWhite(w: number, h: number, logoPx: number, cy: number): Uint8Array {
  const SS = 8, out = new Uint8Array(w * h * 3), scale = logoPx / 64, x0 = (w - logoPx) / 2, y0 = cy - logoPx / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const lx = (x + (sx + 0.5) / SS - x0) / scale, ly = (y + (sy + 0.5) / SS - y0) / scale;
      let c: Rgb = [255, 255, 255];
      for (const s of shapes) if (inShape(s, lx, ly)) c = s.fill;
      r += c[0]; g += c[1]; b += c[2];
    }
    const i = (y * w + x) * 3, n = SS * SS;
    out[i] = Math.round(b / n); out[i + 1] = Math.round(g / n); out[i + 2] = Math.round(r / n);
  }
  return out;
}

function bmp(w: number, h: number, bgr: Uint8Array): Buffer {
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h, b = Buffer.alloc(size);
  b.write('BM', 0, 'latin1'); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * h, 34); b.writeInt32LE(2835, 38); b.writeInt32LE(2835, 42);
  for (let y = 0; y < h; y++) Buffer.from(bgr.buffer, (h - 1 - y) * w * 3, w * 3).copy(b, 54 + y * row); // bottom-up
  return b;
}

function png(size: number, rgba: Uint8Array): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'latin1'), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function ico(images: [number, Buffer][]): Buffer {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(([size, data], i) => {
    const e = 6 + 16 * i;
    head[e] = size >= 256 ? 0 : size; head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map(([, d]) => d)]);
}

function icns(entries: [string, Buffer][]): Buffer {
  const parts = entries.map(([type, data]) => {
    const h = Buffer.alloc(8); h.write(type, 0, 'latin1'); h.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([h, data]);
  });
  const body = Buffer.concat(parts), h = Buffer.alloc(8);
  h.write('icns', 0, 'latin1'); h.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([h, body]);
}

const PLATE = 0.94; // Windows/Linux: nearly full-bleed
const MAC_PLATE = 824 / 1024; // macOS Big Sur icon grid
const cache = new Map<string, Buffer>();
const pngAt = (size: number, plate: number) => {
  const k = `${size}/${plate}`;
  if (!cache.has(k)) cache.set(k, png(size, render(size, plate)));
  return cache.get(k)!;
};

mkdirSync('build/icons', { recursive: true });
writeFileSync('build/icons/cryoschem.ico', ico([16, 20, 24, 32, 40, 48, 64, 128, 256].map((s) => [s, pngAt(s, PLATE)])));
writeFileSync('build/icons/cryoschem.png', pngAt(512, PLATE));
writeFileSync('build/icons/cryoschem.icns', icns([
  ['icp4', pngAt(16, MAC_PLATE)], ['icp5', pngAt(32, MAC_PLATE)], ['icp6', pngAt(64, MAC_PLATE)],
  ['ic07', pngAt(128, MAC_PLATE)], ['ic08', pngAt(256, MAC_PLATE)], ['ic09', pngAt(512, MAC_PLATE)],
  ['ic10', pngAt(1024, MAC_PLATE)], ['ic11', pngAt(32, MAC_PLATE)], ['ic12', pngAt(64, MAC_PLATE)],
  ['ic13', pngAt(256, MAC_PLATE)], ['ic14', pngAt(512, MAC_PLATE)],
]));
// Inno Setup: WizardSmallImageFile 55×55 (100 %) … 138×138 (250 %); WizardImageFile 164×314 … 410×785.
for (const k of [1, 1.25, 1.5, 2, 2.5]) {
  const s = Math.round(55 * k), w = Math.round(164 * k), h = Math.round(314 * k);
  writeFileSync(`build/icons/wizard-small-${s}.bmp`, bmp(s, s, onWhite(s, s, s * 0.9, s / 2)));
  writeFileSync(`build/icons/wizard-${w}.bmp`, bmp(w, h, onWhite(w, h, w * 0.62, h * 0.4)));
}
console.log('Wrote build/icons/cryoschem.{ico,icns,png} and wizard-*.bmp');
