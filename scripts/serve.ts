/**
 * `npm run serve`: production-style local server, no dev tooling in the browser. Builds dist/ once if it is missing
 * or older than the sources, serves it on 127.0.0.1 and mounts the datasheets store (server/datasheets.ts) so PDF
 * attachments work. Options: `--port 5190` (or env PORT), `--no-open`, `--datasheets <folder>` (same as env CRYOSCHEM_DATASHEETS). Default port 5180, next free one if taken.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/http.ts';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dist = join(root, 'dist');
const args = process.argv.slice(2);
const argPort = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : Number(process.env.PORT);
if (args.includes('--datasheets')) process.env.CRYOSCHEM_DATASHEETS = args[args.indexOf('--datasheets') + 1];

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
  // `npm run build:single` writes one self-contained dist/index.html (no assets/, no PDF reader): rebuild the normal app.
  if (!existsSync(join(dist, 'assets'))) return true;
  const built = statSync(out).mtimeMs;
  const inputs = ['index.html', 'package.json', 'vite.config.ts', 'tsconfig.json'].map((f) => join(root, f)).filter(existsSync).map((f) => statSync(f).mtimeMs);
  return Math.max(newest(join(root, 'src')), newest(join(root, 'server')), ...inputs) > built;
}

if (needsBuild()) {
  console.log('Building CryoSchem (first start, or sources changed)…');
  const r = spawnSync(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) { console.error('Build failed.'); process.exit(1); }
}

/** Files of dist/, confined to it. */
async function distFile(path: string): Promise<Uint8Array | undefined> {
  const file = resolve(dist, '.' + normalize('/' + path));
  if (file !== dist && !file.startsWith(dist + sep)) return undefined;
  try { return statSync(file).isFile() ? await readFile(file) : undefined; } catch { return undefined; }
}

await startServer({
  files: distFile, dataRoot: root, port: argPort,
  open: !args.includes('--no-open') && !process.env.CRYOSCHEM_NO_OPEN,
});
