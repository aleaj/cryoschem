/**
 * The local CryoSchem server, shared by `npm run serve` (files from dist/ on disk) and the standalone app (files
 * embedded in the executable, see app/main.ts): serves the built app and mounts the datasheets store
 * (server/datasheets.ts). Listens on 127.0.0.1 only; the port moves up if it is taken. Plain node:* APIs so it
 * runs under Node and Bun.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { createStore } from './config.ts';
import { datasheetHandler } from './datasheets.ts';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
};

/** A file of the built app, or undefined (404). `path` is the decoded URL path, e.g. "/assets/index-abc.js". */
export type AppFiles = (path: string) => Uint8Array | undefined | Promise<Uint8Array | undefined>;

export interface ServerOptions {
  files: AppFiles;
  /** Folder holding cryoschem.config.json and, by default, datasheets/. */
  dataRoot: string;
  port?: number;
  open?: boolean;
  /** Called once listening (after the banner); default: nothing more. */
  onListening?: (url: string) => void;
}

export async function startServer(o: ServerOptions): Promise<void> {
  const store = await createStore(o.dataRoot);
  const ds = datasheetHandler(store);
  const server = createServer((req, res) => {
    void ds(req, res, async () => {
      let path: string;
      try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.statusCode = 400; res.end('Bad request'); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end('Method not allowed'); return; }
      if (path.includes('\0') || path.includes('\\') || path.split('/').includes('..')) { res.statusCode = 400; res.end('Bad request'); return; }
      if (path.endsWith('/')) path += 'index.html';
      const body = await o.files(path);
      if (!body) { res.statusCode = 404; res.end('Not found'); return; }
      res.setHeader('Content-Type', MIME[extname(path).toLowerCase()] ?? 'application/octet-stream');
      res.setHeader('Content-Length', String(body.byteLength));
      res.setHeader('Cache-Control', path.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(req.method === 'HEAD' ? undefined : body);
    });
  });

  const start = o.port && Number.isInteger(o.port) && o.port > 0 && o.port < 65536 ? o.port : 5180;
  const listen = (port: number, tries: number) => {
    server.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE' && tries > 0) listen(port + 1, tries - 1);
      else { console.error(`Cannot start the server: ${e.message}`); process.exit(1); }
    });
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${port}`;
      console.log('');
      console.log(`CryoSchem is running at ${url} — close this window (or press Ctrl+C) to stop.`);
      console.log(`Datasheets are stored in ${store.root()} (change it in the app: Datasheets… button)`);
      if (o.open) openBrowser(url);
      o.onListening?.(url);
    });
  };
  listen(start, 20);
}

export function openBrowser(url: string) {
  const [cmd, a]: [string, string[]] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => { /* no browser: the URL is printed */ }).unref(); } catch { /* ignore */ }
}
