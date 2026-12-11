// Check (and optionally tidy / normalise) setup files edited outside the app, e.g. by an agent.
//
//   npm run check -- setups/x.json [more.json]   check: errors → exit code 1, warnings are listed
//   npm run check -- setups/x.json --write       also rewrite the file in the app's canonical form (sorted, rounded)
//   npm run check -- setups/x.json --tidy        also run the Tidy layout (like the toolbar button) and rewrite
//   npm run check -- --types [text]              list the component types (id, ports, parameters); [text] filters
//   npm run check -- --types setups/x.json       … including the custom types of that setup
//
// See docs/AGENT-EDITING.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { tidySetup } from '../src/layout/tidy';
import { allTypes, defaultParams } from '../src/library/registry';
import { parseSetup, serializeSetup } from '../src/model/serialize';
import type { Setup } from '../src/model/types';
import { validateSetup } from '../src/model/validate';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const files = args.filter((a) => !a.startsWith('--') && /\.json$/i.test(a));
const words = args.filter((a) => !a.startsWith('--') && !/\.json$/i.test(a));

function load(file: string): Setup | undefined {
  try { return parseSetup(readFileSync(file, 'utf8')); }
  catch (e) { console.error(`${file}: cannot read: ${(e as Error).message}`); return undefined; }
}

if (flags.has('--types')) {
  const setup = files[0] ? load(files[0]) : undefined;
  const filter = words.join(' ').toLowerCase();
  for (const t of allTypes(setup)) {
    const hay = `${t.id} ${t.name} ${t.category}`.toLowerCase();
    if (filter && !hay.includes(filter)) continue;
    const params = defaultParams(t.id, setup);
    const ports = t.ports(params).map((p) => `${p.id}(${p.side}${p.kind && p.kind !== 'rf' ? `,${p.kind}` : ''})`);
    console.log(`${t.id} — ${t.name} [${t.category}]`);
    console.log(`  ports: ${ports.join(' ')}${t.flow ? `   flow: ${t.flow[0]} → ${t.flow[1]}` : ''}`);
    if (t.params.length) console.log(`  params: ${t.params.map((p) => `${p.key}=${JSON.stringify(p.default)}${p.unit ? ` ${p.unit}` : ''}`).join(', ')}`);
    if (t.description) console.log(`  ${t.description}`);
  }
  process.exit(0);
}

if (!files.length) {
  console.error('Usage: npm run check -- <setup.json> [--write | --tidy]   or   npm run check -- --types [filter] [setup.json]');
  process.exit(2);
}

let failed = false;
for (const file of files) {
  let setup = load(file);
  if (!setup) { failed = true; continue; }
  const problems = validateSetup(setup);
  const errors = problems.filter((p) => p.level === 'error');
  for (const p of problems) console.log(`${file}: ${p.level}: ${p.where}: ${p.message}`);
  if (errors.length) {
    failed = true;
    console.log(`${file}: ${errors.length} error(s); file not rewritten.`);
    continue;
  }
  if (flags.has('--tidy')) setup = tidySetup(setup);
  if (flags.has('--tidy') || flags.has('--write')) {
    const before = readFileSync(file, 'utf8');
    const after = serializeSetup(setup);
    if (after !== before) { writeFileSync(file, after); console.log(`${file}: rewritten${flags.has('--tidy') ? ' (tidied)' : ''}.`); }
  }
  console.log(`${file}: OK — ${setup.components.length} elements, ${setup.connections.length} wires, ${problems.length} warning(s).`);
}
process.exit(failed ? 1 : 0);
