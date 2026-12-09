/**
 * `npm run serve`: production-style local server, no dev tooling in the browser. Builds dist/ once if it is missing
 * or older than the sources, serves it on 127.0.0.1 and mounts the datasheets store (server/datasheets.ts) so PDF
 * attachments work. Options: `--port 5190` (or env PORT), `--no-open`, `--datasheets <folder>` (same as env CRYOSCHEM_DATASHEETS). Default port 5180, next free one if taken.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../server/config.ts';
import { datasheetHandler } from '../server/datasheets.ts';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dist = join(root, 'dist');
const args = process.argv.slice(2);
const argPort = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : Number(process.env.PORT);
if (args.includes('--datasheets')) process.env.CRYOSCHEM_DATASHEETS = args[args.indexOf('--datasheets') + 1];
const startPort = Number.isInteger(argPort) && argPort > 0 && argPort < 65536 ? argPort : 5180;

/** Newest modification time (ms) of the files below `dir` (0 if none). */
function newest(dir: string): number {
  let m = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    m = Math.max(m, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return m;
}

function needsBuild(): boolean {
  const out = join(dist, 'index.html');
  if (!existsSync(out)) return true;
  const built = statSync(out).mtimeMs;
  const inputs = ['index.html', 'package.json', 'vite.config.ts', 'tsconfig.json'].map((f) => join(root, f)).filter(existsSync).map((f) => statSync(f).mtimeMs);
  return Math.max(newest(join(root, 'src')), newest(join(root, 'server')), ...inputs) > built;
}

if (needsBuild()) {
  console.log('Building CryoSchem (first start, or sources changed)…');
  const r = spawnSync(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) { console.error('Build failed.'); process.exit(1); }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
};

const store = await createStore(root);
const ds = datasheetHandler(store);
const server = createServer((req, res) => {
  void ds(req, res, () => {
    let path: string;
    try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.statusCode = 400; res.end('Bad request'); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end('Method not allowed'); return; }
    if (path.includes('\0')) { res.statusCode = 400; res.end('Bad request'); return; }
    let file = resolve(dist, '.' + normalize('/' + path));
    if (file !== dist && !file.startsWith(dist + sep)) { res.statusCode = 403; res.end('Forbidden'); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', MIME[extname(file).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('Content-Length', String(statSync(file).size));
    res.setHeader('Cache-Control', file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).pipe(res);
  });
});

function listen(port: number, tries: number) {
  server.once('error', (e: NodeJS.ErrnoException) => {
    if (e.code === 'EADDRINUSE' && tries > 0) listen(port + 1, tries - 1);
    else { console.error(`Cannot start the server: ${e.message}`); process.exit(1); }
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}`;
    console.log('');
    console.log(`CryoSchem is running at ${url} — close this window (or press Ctrl+C) to stop.`);
    console.log(`Datasheets are stored in ${store.root()} (change it in the app: Datasheets… button)`);
    if (!args.includes('--no-open') && !process.env.CRYOSCHEM_NO_OPEN) openBrowser(url);
  });
}

function openBrowser(url: string) {
  const [cmd, a]: [string, string[]] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => { /* no browser: the URL is printed */ }).unref(); } catch { /* ignore */ }
}

listen(startPort, 20);
