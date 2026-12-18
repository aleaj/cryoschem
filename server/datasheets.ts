/**
 * Vite plugin: a tiny file store for attached PDFs, so they live in the project's `datasheets/` folder instead of
 * inside the setup JSON. A browser cannot write to disk by itself; this middleware does it for `npm run dev` and
 * `npm run preview`. See src/model/datasheetPath.ts for the URL / folder layout.
 *
 *   GET  /api/datasheets                 -> {ok, root, source, locked, defaultRoot, maxBytes}  (capability probe + folder)
 *   PUT|POST /api/datasheets-config      -> body {folder: "<absolute path>" | null}: change the datasheets folder
 *                                           (validated: absolute, exists or creatable, writable; saved in cryoschem.config.json)
 *   HEAD /api/datasheets/<rel>           -> 200 with X-Sha256 + X-Bytes (PDF size), or 404
 *   PUT|POST /api/datasheets/<rel>       -> body = the PDF. 201 created, 200 identical file already there,
 *                                           409 a different file has that name, 400/413/415 invalid.
 *                                           JSON reply {path, bytes, sha256, existed}. Never overwrites.
 *   GET|HEAD /datasheets/<rel>           -> the PDF (inline)
 *   DELETE: deliberately not offered. Removing an attachment only unlinks it in the setup (Undo must keep
 *           working and a part's file may be wanted again); delete files from the folder by hand.
 *
 * Security: loopback clients only (also behind `--host`), Host / Origin must be loopback (DNS rebinding, CSRF),
 * writes need the header `X-CryoSchem: 1` (forces a CORS preflight for other origins), only paths accepted by
 * validateRel and confined to the configured folder, the folder can only be changed with the same checks, only bodies starting with "%PDF", at most MAX_PDF_BYTES.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import { CONFIG_API, MAX_PDF_BYTES, routeOf } from '../src/model/datasheetPath.ts';
import { createStore, type DatasheetStore } from './config.ts';

const LOOPBACK_ADDR = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** Pure check of who is calling: loopback socket, loopback Host header, same-origin (or absent) Origin. */
export function clientAllowed(remote: string | undefined, host: string | undefined, origin: string | undefined): boolean {
  if (!remote || !LOOPBACK_ADDR.has(remote)) return false;
  if (!host || !LOOPBACK_HOST.test(host)) return false;
  if (origin !== undefined) {
    try { if (new URL(origin).host !== host) return false; } catch { return false; }
  }
  return true;
}

/** True if the bytes start with "%PDF". */
export const looksLikePdf = (b: Uint8Array) => b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

type Res = ServerResponse;
function json(res: Res, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Read the request body, at most `limit` bytes; undefined (after answering 413) if larger. */
function readBody(req: IncomingMessage, res: Res, limit: number): Promise<Buffer | undefined> {
  return new Promise((resolveBody) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) { json(res, 413, { error: `file larger than ${limit} bytes` }); req.resume(); resolveBody(undefined); return; }
    const chunks: Buffer[] = [];
    let n = 0, done = false;
    req.on('data', (c: Buffer) => {
      if (done) return;
      n += c.length;
      if (n > limit) { done = true; json(res, 413, { error: `file larger than ${limit} bytes` }); req.resume(); resolveBody(undefined); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolveBody(Buffer.concat(chunks)); } });
    req.on('error', () => { if (!done) { done = true; json(res, 400, { error: 'request aborted' }); resolveBody(undefined); } });
  });
}

const hashCache = new Map<string, { key: string; sha: string }>();
async function sha256Of(abs: string, size: number, mtimeMs: number): Promise<string> {
  const key = `${size}:${mtimeMs}`;
  const hit = hashCache.get(abs);
  if (hit?.key === key) return hit.sha;
  const sha = createHash('sha256').update(await readFile(abs)).digest('hex');
  hashCache.set(abs, { key, sha });
  return sha;
}

async function startsWithPdf(abs: string): Promise<boolean> {
  const fh = await open(abs, 'r');
  try {
    const buf = Buffer.alloc(4);
    const { bytesRead } = await fh.read(buf, 0, 4, 0);
    return looksLikePdf(buf.subarray(0, bytesRead));
  } finally { await fh.close(); }
}

/** Request handler over a folder store (server/config.ts). Calls next() for other URLs. */
export function datasheetHandler(store: DatasheetStore) {
  return async (req: IncomingMessage, res: Res, next: () => void) => {
    let pathname: string;
    try { pathname = new URL(req.url ?? '/', 'http://localhost').pathname; } catch { next(); return; }
    const isConfig = pathname === CONFIG_API;
    const r = isConfig ? undefined : routeOf(pathname);
    if (!isConfig && r!.route === 'none') { next(); return; }
    try {
      if (!clientAllowed(req.socket.remoteAddress, req.headers.host, req.headers.origin)) { json(res, 403, { error: 'only local clients are allowed' }); return; }
      const method = req.method ?? 'GET';
      if (!r) { // POST|PUT /api/datasheets-config
        if (method !== 'POST' && method !== 'PUT') { json(res, 405, { error: 'method not allowed' }); return; }
        if (req.headers['x-cryoschem'] !== '1') { json(res, 400, { error: 'missing X-CryoSchem header' }); return; }
        const body = await readBody(req, res, 10_000);
        if (!body) return;
        let folder: unknown;
        try { folder = JSON.parse(body.toString('utf8'))?.folder; } catch { json(res, 400, { error: 'body must be JSON {"folder": "<absolute path>"}' }); return; }
        if (folder !== null && typeof folder !== 'string') { json(res, 400, { error: 'folder must be a string or null' }); return; }
        const err = await store.set(folder);
        if (err) { json(res, 400, { error: err }); return; }
        json(res, 200, { ok: true, ...store.info(), maxBytes: MAX_PDF_BYTES });
        return;
      }
      if (r.route === 'none') { next(); return; }
      const base = resolve(store.root());
      if (r.route === 'probe') {
        if (method !== 'GET' && method !== 'HEAD') { json(res, 405, { error: 'method not allowed' }); return; }
        json(res, 200, { ok: true, ...store.info(), maxBytes: MAX_PDF_BYTES });
        return;
      }
      if (!r.result.ok) { json(res, r.result.status, { error: r.result.error }); return; }
      const rel = r.result.rel;
      const abs = resolve(base, ...rel.split('/'));
      if (!abs.startsWith(base + sep)) { json(res, 400, { error: 'path escapes the datasheets folder' }); return; }

      if (method === 'GET' || method === 'HEAD') {
        const st = await stat(abs).catch(() => undefined);
        if (!st?.isFile() || !(await startsWithPdf(abs))) { json(res, 404, { error: `file not found: ${rel}` }); return; }
        res.statusCode = 200;
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (r.route === 'api') {
          // The API answers with JSON: Content-Length is the JSON's (HEAD as GET); the PDF size is in X-Bytes and the body.
          const body = Buffer.from(JSON.stringify({ path: rel, bytes: st.size }));
          res.setHeader('X-Sha256', await sha256Of(abs, st.size, st.mtimeMs));
          res.setHeader('X-Bytes', String(st.size));
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Length', String(body.byteLength));
          if (method === 'HEAD') { res.end(); return; }
          res.end(body);
          return;
        }
        res.setHeader('Content-Length', String(st.size));
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(rel.split('/').pop()!)}`);
        if (method === 'HEAD') { res.end(); return; }
        createReadStream(abs).pipe(res);
        return;
      }

      if ((method === 'PUT' || method === 'POST') && r.route === 'api') {
        if (req.headers['x-cryoschem'] !== '1') { json(res, 400, { error: 'missing X-CryoSchem header' }); return; }
        const body = await readBody(req, res, MAX_PDF_BYTES);
        if (!body) return;
        if (!looksLikePdf(body)) { json(res, 415, { error: 'not a PDF (no %PDF header)' }); return; }
        const sha = createHash('sha256').update(body).digest('hex');
        await mkdir(dirname(abs), { recursive: true });
        try {
          await writeFile(abs, body, { flag: 'wx' }); // never overwrites
          json(res, 201, { path: rel, bytes: body.length, sha256: sha, existed: false });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
          const st = await stat(abs);
          if (st.size === body.length && (await sha256Of(abs, st.size, st.mtimeMs)) === sha) {
            json(res, 200, { path: rel, bytes: body.length, sha256: sha, existed: true });
          } else json(res, 409, { error: `a different file already exists: ${rel}` });
        }
        return;
      }
      res.setHeader('Allow', r.route === 'api' ? 'GET, HEAD, PUT, POST' : 'GET, HEAD');
      json(res, 405, { error: 'method not allowed' });
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: (e as Error).message });
      else res.end();
    }
  };
}

export function datasheetsPlugin(): Plugin {
  let root = process.cwd();
  let handler: ReturnType<typeof datasheetHandler> | undefined;
  const mount = (use: (h: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void) =>
    use((req, res, next) => { void (async () => { handler ??= datasheetHandler(await createStore(root)); await handler(req, res, next); })(); });
  return {
    name: 'cryoschem-datasheets',
    configResolved(c) { root = c.root; },
    configureServer(server) { mount((h) => server.middlewares.use(h)); },
    configurePreviewServer(server) { mount((h) => server.middlewares.use(h)); },
  };
}
