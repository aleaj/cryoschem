/**
 * The standalone CryoSchem app: one executable per OS (built by scripts/build-app.ts with `bun build --compile`)
 * that contains the built web app and the local server, so no Node.js install is needed. It opens the default
 * browser (any browser) and stores attached PDFs in a datasheets folder.
 *
 * Where data goes (the folder holding cryoschem.config.json and, by default, datasheets/):
 *  - "portable": next to the executable, if a `datasheets` folder or `cryoschem.config.json` is already there
 *    (e.g. the app on a shared lab drive);
 *  - otherwise `<Documents>/CryoSchem` (`~/CryoSchem` when there is no Documents folder).
 * The folder can still be changed in the app (Datasheets…), with `--datasheets <folder>` or CRYOSCHEM_DATASHEETS.
 * Options: `--port <n>`, `--no-open`, `--datasheets <folder>`, `--version`.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { CONFIG_FILE } from './config.ts';
import { startServer } from './http.ts';

export function dataRootFor(execPath: string, exists: (p: string) => boolean = existsSync, home = homedir()): { root: string; portable: boolean } {
  const exeDir = dirname(execPath);
  if (exists(join(exeDir, 'datasheets')) || exists(join(exeDir, CONFIG_FILE))) return { root: exeDir, portable: true };
  const docs = join(home, 'Documents');
  return { root: join(exists(docs) ? docs : home, 'CryoSchem'), portable: false };
}

/** Embedded files: URL path ("/index.html", "/assets/…") → base64. */
export async function runStandalone(embedded: Record<string, string>, version: string): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--version')) { console.log(version); return; }
  console.log(`CryoSchem ${version} (${basename(process.execPath)})`);
  if (args.includes('--datasheets')) process.env.CRYOSCHEM_DATASHEETS = args[args.indexOf('--datasheets') + 1];
  const files = new Map(Object.entries(embedded).map(([k, v]) => [k, new Uint8Array(Buffer.from(v, 'base64'))]));
  const { root } = dataRootFor(process.execPath);
  try { mkdirSync(root, { recursive: true }); } catch (e) { console.error(`Cannot create ${root}: ${(e as Error).message}`); }
  const port = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : Number(process.env.PORT);
  await startServer({
    files: (p) => files.get(p),
    dataRoot: root,
    port,
    open: !args.includes('--no-open') && !process.env.CRYOSCHEM_NO_OPEN,
  });
}
