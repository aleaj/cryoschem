// Readable text diff of two setup files, grouped by line: for git workflows and pull-request comments.
//
//   npm run diff -- a.json b.json               what changed from a to b
//   npm run diff -- a.json b.json --markdown    the same as Markdown, to paste into a pull-request comment
//   npm run diff -- setups/x.json --rev HEAD~1  the file as of a git revision, compared with the file on disk
//
// Layout-only moves are not changes. Exit code: 0 no hardware changes, 1 changes found, 2 error (unreadable file,
// invalid JSON, bad arguments, unknown revision). Files are migrated like in the app (model/migrate.ts), so an older
// file can be compared with a newer one.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { diffSetups } from '../src/model/diff';
import { formatDiff, hasChanges } from '../src/model/diffText';
import { parseSetup } from '../src/model/serialize';
import type { Setup } from '../src/model/types';

const USAGE = 'Usage: npm run diff -- <a.json> <b.json> [--markdown]   or   npm run diff -- <file.json> --rev <git revision> [--markdown]';

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function parse(text: string, name: string): Setup {
  try { return parseSetup(text); }
  catch (e) { return fail(`${name}: cannot read: ${(e as Error).message}`); }
}

/** Paths are relative to the folder the command was started in (npm run changes to the package folder). */
const abs = (file: string) => resolve(process.env.INIT_CWD ?? process.cwd(), file);

function loadFile(file: string): Setup {
  let text: string;
  try { text = readFileSync(abs(file), 'utf8'); }
  catch (e) { return fail(`${file}: cannot read: ${(e as Error).message}`); }
  return parse(text, file);
}

/**
 * The file as stored in a git revision: `git show <rev>:./<name>` run in the file's own folder, so it works for a
 * setup kept in another repository (setups/ is git-ignored here).
 */
function loadRevision(file: string, rev: string): Setup {
  const path = abs(file);
  let text: string;
  try { text = execFileSync('git', ['show', `${rev}:./${basename(path)}`], { cwd: dirname(path), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { return fail(`${file} at ${rev}: git show failed: ${String((e as { stderr?: string }).stderr || (e as Error).message).trim()}`); }
  return parse(text, `${file} at ${rev}`);
}

const args = process.argv.slice(2);
let rev: string | undefined;
let markdown = false;
const files: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--markdown') markdown = true;
  else if (a === '--rev') { rev = args[++i]; if (!rev) fail(`--rev needs a git revision.\n${USAGE}`); }
  else if (a.startsWith('--rev=')) { rev = a.slice('--rev='.length); if (!rev) fail(`--rev needs a git revision.\n${USAGE}`); }
  else if (a.startsWith('--')) fail(`Unknown option ${a}.\n${USAGE}`);
  else files.push(a);
}

let before: Setup, after: Setup, names: [string, string];
if (rev !== undefined) {
  if (files.length !== 1) fail(USAGE);
  before = loadRevision(files[0], rev);
  after = loadFile(files[0]);
  names = [`${files[0]} @ ${rev}`, files[0]];
} else {
  if (files.length !== 2) fail(USAGE);
  before = loadFile(files[0]);
  after = loadFile(files[1]);
  names = [files[0], files[1]];
}

process.stdout.write(formatDiff(before, after, { markdown, names }));
process.exitCode = hasChanges(diffSetups(before, after)) ? 1 : 0;
