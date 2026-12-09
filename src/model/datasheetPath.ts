/**
/**
 * Paths of attached documents on disk. Pure string helpers shared by the editor and the dev-server middleware
 * (server/datasheets.ts), so both apply exactly the same rules.
 *
 * The datasheets folder (default `<project>/datasheets`, configurable: server/config.ts) contains
 *   parts/<part id>/<file>.pdf   datasheet of a catalogue model (shared by all units of that part)
 *   units/<unit id>/<file>.pdf   document of one physical unit (e.g. a calibration report)
 *
 * `Attachment.file` stores this path RELATIVE to the folder, with forward slashes, so a setup works with any
 * folder location. The server maps
 *   GET|HEAD|PUT|POST /api/datasheets/<kind>/<id>/<file>   (API; GET /api/datasheets = capability probe + folder)
 *   GET           /datasheets/<kind>/<id>/<file>            (the PDF itself, for open / download)
 * to the same file inside the configured folder.
 */
export const DATASHEETS_DIR = 'datasheets';
export const API_PREFIX = '/api/datasheets';
export const FILE_PREFIX = '/datasheets';
export const CONFIG_API = '/api/datasheets-config';
/** Largest accepted PDF, bytes. */
export const MAX_PDF_BYTES = 100 * 1024 * 1024;

const KINDS = ['parts', 'units'] as const;
/** One path segment: starts alphanumeric; letters, digits, space and . _ ( ) + , & ' - after that. */
const SEGMENT_OK = /^[A-Za-z0-9][A-Za-z0-9 ._()+,&'-]*$/;
/** Windows device names, which cannot be file names there (with or without extension). */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const MAX_SEGMENT = 120;

/** Make an arbitrary string a safe single path segment (ids, file stems). Never empty. */
export function sanitizeSegment(s: string, fallback = 'x'): string {
  let out = s.normalize('NFKD').replace(/[̀-ͯ]/g, '') // é → e
    .replace(/[^A-Za-z0-9 ._()+,&'-]/g, '_')
    .replace(/^[^A-Za-z0-9]+/, '')            // must start alphanumeric (no leading dot: no hidden files, no "..")
    .replace(/[. ]+$/, '');                   // Windows: no trailing dot / space
  if (out.length > MAX_SEGMENT) out = out.slice(0, MAX_SEGMENT).replace(/[. ]+$/, '');
  if (!out) out = fallback;
  if (RESERVED.test(out)) out = 'x_' + out;
  return out;
}

/** Safe {stem, ext} of a user file name: directories dropped, ".pdf" extension (lower case) always. */
export function sanitizeFileName(name: string): { stem: string; ext: '.pdf' } {
  const base = name.split(/[\\/]/).pop() ?? '';
  const stem = sanitizeSegment(base.replace(/\.pdf$/i, '').trim(), 'document');
  return { stem: stem.slice(0, MAX_SEGMENT - 12).replace(/[. ]+$/, '') || 'document', ext: '.pdf' };
}

/** `parts/<id>` or `units/<id>`. */
export function ownerDir(kind: 'part' | 'unit', id: string): string {
  return `${kind === 'part' ? 'parts' : 'units'}/${sanitizeSegment(id)}`;
}

/** n-th candidate for a file name in `dir`: `name.pdf`, then `name (2).pdf`, `name (3).pdf`… */
export function candidatePath(dir: string, name: string, n: number): string {
  const { stem, ext } = sanitizeFileName(name);
  return n <= 1 ? `${dir}/${stem}${ext}` : `${dir}/${stem} (${n})${ext}`;
}

/** True for a path of this layout (what Attachment.file holds once stored on disk). */
export function isDatasheetPath(file: string): boolean {
  return validateRel(file).ok;
}

export type RelResult = { ok: true; rel: string } | { ok: false; status: number; error: string };

/**
 * Validate a path below `datasheets/` (`parts/<id>/<file>.pdf`, forward slashes, already URL-decoded).
 * Rejects empty / absolute / dot segments / backslashes / control or odd characters / other kinds / wrong depth /
 * non-.pdf. Returns the normalised relative path.
 */
export function validateRel(rel: string): RelResult {
  const bad = (error: string): RelResult => ({ ok: false, status: 400, error });
  if (!rel) return bad('empty path');
  if (rel.includes('\\')) return bad('backslash in path');
  if (rel.startsWith('/')) return bad('absolute path');
  const segs = rel.split('/');
  if (segs.length !== 3) return bad('expected <parts|units>/<id>/<file>.pdf');
  if (!(KINDS as readonly string[]).includes(segs[0])) return bad('first folder must be "parts" or "units"');
  for (const s of segs) {
    if (s === '' || s === '.' || s === '..') return bad('empty or dot segment');
    if (s.length > MAX_SEGMENT) return bad('segment too long');
    if (!SEGMENT_OK.test(s)) return bad(`character not allowed in "${s}"`);
    if (/[. ]$/.test(s)) return bad('segment ends with dot or space');
    if (RESERVED.test(s)) return bad('reserved name');
  }
  if (!/\.pdf$/i.test(segs[2])) return bad('only .pdf files');
  return { ok: true, rel: segs.join('/') };
}

/**
 * Validate a request path: `/api/datasheets/<rel>` or `/datasheets/<rel>` (URL-encoded), or the bare
 * `/api/datasheets` probe. Returns which route it is and the validated relative path.
 */
export type RouteResult =
  | { route: 'none' }
  | { route: 'probe' }
  | { route: 'api' | 'file'; result: RelResult };

export function routeOf(pathname: string): RouteResult {
  const take = (prefix: string): string | undefined => (pathname.startsWith(prefix + '/') ? pathname.slice(prefix.length + 1) : undefined);
  const api = take(API_PREFIX), file = take(FILE_PREFIX);
  if (pathname === API_PREFIX || pathname === API_PREFIX + '/') return { route: 'probe' };
  const raw = api ?? file;
  if (raw === undefined) return { route: 'none' };
  let decoded: string;
  try { decoded = decodeURIComponent(raw); } catch { return { route: api !== undefined ? 'api' : 'file', result: { ok: false, status: 400, error: 'bad URL encoding' } }; }
  return { route: api !== undefined ? 'api' : 'file', result: validateRel(decoded) };
}

/** URL under which the server serves a stored file (`parts/x/y.pdf`). */
export function datasheetUrl(file: string): string {
  return FILE_PREFIX + '/' + file.split('/').map(encodeURIComponent).join('/');
}

/** API URL of a stored file. */
export function datasheetApiUrl(file: string): string {
  return API_PREFIX + '/' + file.split('/').map(encodeURIComponent).join('/');
}
