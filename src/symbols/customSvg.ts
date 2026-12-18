/**
 * Sanitise a user-supplied SVG symbol into inner markup for the 0..44 symbol box.
 *
 * Whitelist approach: the input is parsed with DOMParser and re-serialised element by element;
 * only whitelisted SVG elements and presentation attributes survive. Everything else (script,
 * foreignObject, image, use, style elements, on* handlers, href / xlink:href, ids, classes) is
 * dropped. Declarations in a `style` attribute are converted to presentation attributes when the
 * property is whitelisted (Inkscape writes most styling that way); the attribute itself is dropped.
 * Values containing url(…), javascript:, expression( or angle brackets are rejected.
 *
 * Black fill/stroke is mapped to currentColor so the symbol follows the theme / selection colour.
 * If the root <svg> has a viewBox (or width/height) the content is wrapped in a transform that
 * scales it to fit 44×44, centred. Bare inner markup is assumed to be drawn in 0..44 already.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const BOX = 44;

const ELEMENTS = new Set(['svg', 'g', 'path', 'line', 'rect', 'circle', 'ellipse', 'polyline', 'polygon', 'text', 'tspan']);
const SHAPES = new Set(['path', 'line', 'rect', 'circle', 'ellipse', 'polyline', 'polygon']);

const GEOMETRY = ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'd', 'points', 'dx', 'dy'];
const PAINT = [
  'transform', 'fill', 'fill-opacity', 'fill-rule', 'opacity',
  'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor',
];
const ATTRS = new Set([...GEOMETRY, ...PAINT]);
/** Properties accepted from a style="" attribute (no geometry: CSS geometry properties are SVG2-only). */
const STYLE_PROPS = new Set(PAINT.filter((p) => p !== 'transform'));

/** Also rejects backslashes: CSS escapes (e.g. "\75 rl(") could otherwise spell url( past the check. */
const BAD_VALUE = /url\s*\(|javascript:|expression\s*\(|[<>\\]/i;
const BLACK = /^(#000|#000000|black|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\))$/i;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (n: number) => String(Math.round(n * 1e4) / 1e4);

function cleanValue(name: string, raw: string): string | null {
  const v = raw.trim();
  if (!v || v.length > 20000 || BAD_VALUE.test(v)) return null;
  if ((name === 'fill' || name === 'stroke') && BLACK.test(v)) return 'currentColor';
  return v;
}

function attrsOf(el: Element, isRoot: boolean): Map<string, string> {
  const out = new Map<string, string>();
  const style = el.getAttribute('style');
  if (style) {
    for (const decl of style.split(';')) {
      const i = decl.indexOf(':');
      if (i < 0) continue;
      const k = decl.slice(0, i).trim().toLowerCase();
      if (!STYLE_PROPS.has(k)) continue;
      const v = cleanValue(k, decl.slice(i + 1).replace(/!important/i, ''));
      if (v !== null) out.set(k, v);
    }
  }
  for (const a of Array.from(el.attributes)) {
    if (a.namespaceURI) continue; // xlink:href, xml:space, sodipodi:*, …
    const k = a.name.toLowerCase();
    if (!ATTRS.has(k)) continue;
    // The root viewport geometry is replaced by the fit transform.
    if (isRoot && (k === 'x' || k === 'y' || k === 'width' || k === 'height')) continue;
    if (out.has(k)) continue; // style="" wins over presentation attributes, as in CSS
    const v = cleanValue(k, a.value);
    if (v !== null) out.set(k, v);
  }
  return out;
}

interface Ctx { drawable: boolean }

function serialize(el: Element, ctx: Ctx, isRoot: boolean): string {
  if (el.namespaceURI !== SVG_NS) return '';
  const name = el.localName;
  if (!ELEMENTS.has(name)) return '';
  const tag = isRoot || name === 'svg' ? 'g' : name;
  const attrs = attrsOf(el, isRoot || name === 'svg');
  let inner = '';
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 1) inner += serialize(child as Element, ctx, false);
    else if (child.nodeType === 3 && (name === 'text' || name === 'tspan')) {
      const t = child.textContent ?? '';
      if (t.trim()) ctx.drawable = true;
      inner += esc(t);
    }
  }
  if (SHAPES.has(name)) ctx.drawable = true;
  const a = Array.from(attrs, ([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return `<${tag}${a}>${inner}</${tag}>`;
}

/** Transform that fits the root viewBox (or width × height) into 44×44, centred; '' if unknown. */
function fitTransform(root: Element): string {
  let vb: number[] | null = null;
  const v = root.getAttribute('viewBox');
  if (v) {
    const n = v.trim().split(/[\s,]+/).map(Number);
    if (n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0) vb = n;
  }
  if (!vb) {
    const w = root.getAttribute('width'), h = root.getAttribute('height');
    const pw = w && !w.includes('%') ? parseFloat(w) : NaN, ph = h && !h.includes('%') ? parseFloat(h) : NaN;
    if (pw > 0 && ph > 0) vb = [0, 0, pw, ph];
  }
  if (!vb) return '';
  const [mx, my, w, h] = vb;
  const s = Math.min(BOX / w, BOX / h);
  const tx = (BOX - w * s) / 2 - mx * s, ty = (BOX - h * s) / 2 - my * s;
  if (Math.abs(s - 1) < 1e-9 && Math.abs(tx) < 1e-9 && Math.abs(ty) < 1e-9) return '';
  return `translate(${num(tx)} ${num(ty)}) scale(${num(s)})`;
}

/**
 * Text of a .svg file (full document or bare inner markup) → safe inner markup for the 0..44 box.
 * Returns '' when nothing drawable remains, or when no DOMParser is available (e.g. server render).
 */
export function normalizeSymbolSvg(text: string): string {
  if (typeof text !== 'string' || !text.trim() || typeof DOMParser === 'undefined') return '';
  let src = text.trim()
    .replace(/^﻿/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[^[>]*(\[[\s\S]*?\])?\s*>/gi, '') // no internal subset → no entity expansion
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  if (!/^<svg[\s>]/i.test(src)) src = `<svg xmlns="${SVG_NS}">${src}</svg>`;
  else if (!/^<svg[^>]*\sxmlns\s*=/i.test(src)) src = src.replace(/^<svg/i, `<svg xmlns="${SVG_NS}"`); // hand-written files often omit it
  const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || doc.getElementsByTagName('parsererror').length || root.localName !== 'svg' || root.namespaceURI !== SVG_NS) return '';
  const ctx: Ctx = { drawable: false };
  const body = serialize(root, ctx, true);
  if (!ctx.drawable) return '';
  const fit = fitTransform(root);
  // SVG's initial fill is black; inherit currentColor instead (the root's own fill still overrides).
  return `<g fill="currentColor"${fit ? ` transform="${fit}"` : ''}>${body}</g>`;
}

/** Small cache so many nodes sharing one custom symbol parse it once. */
const cache = new Map<string, string>();
export function normalizeSymbolSvgCached(text: string): string {
  let r = cache.get(text);
  if (r === undefined) {
    r = normalizeSymbolSvg(text);
    if (cache.size > 64) cache.delete(cache.keys().next().value as string);
    cache.set(text, r);
  }
  return r;
}
