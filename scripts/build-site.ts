// Builds the GitHub Pages site into build/site/: the landing page (site/) at the root and the web demo in app/.
//   npm run site                      (base /cryoschem/, as on https://aleaj.github.io/cryoschem/)
//   npm run site -- --base /other/    (another base path)
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'build', 'site');
const i = process.argv.indexOf('--base');
const base = (i > 0 ? process.argv[i + 1] : '/cryoschem/').replace(/\/?$/, '/');

rmSync(out, { recursive: true, force: true });
execSync(`npx vite build --base=${base}app/ --outDir build/site/app --emptyOutDir`, { cwd: root, stdio: 'inherit' });

cpSync(join(root, 'site'), out, { recursive: true });
const assets = join(out, 'assets');
mkdirSync(assets, { recursive: true });
const shots = join(root, 'docs', 'screenshots');
cpSync(join(root, 'docs', 'logo.svg'), join(assets, 'logo.svg'));
cpSync(join(shots, 'export-publication.svg'), join(assets, 'diagram.svg'));
for (const f of ['editor.png', 'edit-setup.gif', 'export-dialog-publication.png']) cpSync(join(shots, f), join(assets, f));
const video = join(root, 'docs', 'video');
cpSync(join(video, 'cryoschem-intro-30s.mp4'), join(assets, 'cryoschem-intro-30s.mp4'));
cpSync(join(video, 'poster.jpg'), join(assets, 'intro-poster.jpg'));
console.log(`site built in ${out} (demo at ${base}app/)`);
