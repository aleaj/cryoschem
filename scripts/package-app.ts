/**
 * `npm run package:app [-- <target>… | all]`: installers and bundles around the executables that
 * `npm run build:app` put in release/. Default: this machine's target.
 *  windows-x64  → release/CryoSchem-Setup-windows-x64.exe: Inno Setup 6 installer (packaging/windows/cryoschem.iss).
 *                 Needs ISCC.exe: env ISCC, on PATH, or in "Inno Setup 6" under Program Files (x86) / Program Files.
 *  macos-<arch> → release/CryoSchem-macos-<arch>.dmg with CryoSchem.app (packaging/macos/). The .dmg needs macOS
 *                 (hdiutil, ad-hoc codesign); elsewhere only build/pkg/macos-<arch>/CryoSchem.app is made.
 *  linux-<arch> → release/cryoschem-linux-<arch>.tar.gz: folder with the executable, install.sh, icon, licences.
 *                 Pack it on macOS or Linux (Windows tar loses the executable bit).
 * Icons come from scripts/make-icons.ts (run here).
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';

const ALL = ['windows-x64', 'macos-arm64', 'macos-x64', 'linux-x64', 'linux-arm64'];
const host = `${process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'}-${process.arch}`;
const asked = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const targets = asked.includes('all') ? ALL : asked.length ? asked : [host];
const unknown = targets.filter((t) => !ALL.includes(t));
if (unknown.length) { console.error(`Unknown target(s): ${unknown.join(', ')}. Known: ${ALL.join(', ')}, all`); process.exit(1); }

const version = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
const root = resolve('.');

/** Runs a program with an argument list (no shell, so paths may contain spaces). */
const run = (cmd: string, args: string[], cwd?: string) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd });
  if (r.status !== 0) { console.error(`Failed: ${cmd} ${args.join(' ')}${r.error ? ` (${r.error.message})` : ''}`); process.exit(r.status ?? 1); }
};
const need = (file: string) => { if (!existsSync(file)) { console.error(`${file} missing: run npm run build:app -- <target> first.`); process.exit(1); } };
const fresh = (dir: string) => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); return dir; };

run(process.execPath, [join('node_modules', 'tsx', 'dist', 'cli.mjs'), 'scripts/make-icons.ts']);
mkdirSync('release', { recursive: true });

function findIscc(): string | undefined {
  if (process.env.ISCC && existsSync(process.env.ISCC)) return process.env.ISCC;
  for (const d of (process.env.PATH ?? '').split(delimiter)) if (d && existsSync(join(d, 'ISCC.exe'))) return join(d, 'ISCC.exe');
  for (const pf of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]) {
    if (pf && existsSync(join(pf, 'Inno Setup 6', 'ISCC.exe'))) return join(pf, 'Inno Setup 6', 'ISCC.exe');
  }
  return undefined;
}

function windows() {
  need('release/cryoschem-windows-x64.exe');
  const iscc = findIscc();
  if (!iscc) { console.error('Inno Setup 6 (ISCC.exe) not found: install it from https://jrsoftware.org/isinfo.php or set ISCC.'); process.exit(1); }
  run(iscc, ['/Q', `/DAppVersion=${version}`, `/DRoot=${root}`, `/DOutDir=${resolve('release')}`, resolve('packaging/windows/cryoschem.iss')]);
  console.log('→ release/CryoSchem-Setup-windows-x64.exe');
}

function macos(t: string) {
  const exe = `release/cryoschem-${t}`;
  need(exe);
  const stage = fresh(`build/pkg/${t}`);
  const app = join(stage, 'CryoSchem.app'), contents = join(app, 'Contents');
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  mkdirSync(join(contents, 'Resources'), { recursive: true });
  writeFileSync(join(contents, 'Info.plist'), readFileSync('packaging/macos/Info.plist', 'utf8').replaceAll('@VERSION@', version));
  copyFileSync('packaging/macos/launcher.sh', join(contents, 'MacOS', 'CryoSchem'));
  copyFileSync(exe, join(contents, 'MacOS', 'cryoschem-server'));
  copyFileSync('build/icons/cryoschem.icns', join(contents, 'Resources', 'cryoschem.icns'));
  chmodSync(join(contents, 'MacOS', 'CryoSchem'), 0o755);
  chmodSync(join(contents, 'MacOS', 'cryoschem-server'), 0o755);
  if (process.platform !== 'darwin') { console.warn(`Note: ${app} made; the .dmg needs macOS.`); return; }
  // Ad hoc signature (not notarised): Apple Silicon refuses unsigned code.
  run('codesign', ['--force', '--sign', '-', join(contents, 'MacOS', 'cryoschem-server')]);
  run('codesign', ['--force', '--sign', '-', app]);
  run('codesign', ['--verify', '--verbose', app]);
  symlinkSync('/Applications', join(stage, 'Applications'));
  copyFileSync('LICENSE', join(stage, 'LICENSE.txt'));
  const dmg = `release/CryoSchem-${t}.dmg`;
  rmSync(dmg, { force: true });
  // Explicit size: hdiutil's own estimate from -srcfolder can be too small ("No space left on device", seen with the
  // larger x64 binary on a CI runner). Content + 30 % + 20 MB; the compressed .dmg is not affected.
  const mb = Math.ceil((treeBytes(stage) * 1.3) / 2 ** 20) + 20;
  run('hdiutil', ['create', '-volname', 'CryoSchem', '-srcfolder', stage, '-size', `${mb}m`, '-ov', '-format', 'UDZO', dmg]);
  console.log(`→ ${dmg}`);
}

/** Total size of the regular files under a folder (symlinks not followed). */
function treeBytes(dir: string): number {
  let n = 0;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e), st = lstatSync(p);
    if (st.isDirectory()) n += treeBytes(p); else if (st.isFile()) n += st.size;
  }
  return n;
}

function linux(t: string) {
  const exe = `release/cryoschem-${t}`;
  need(exe);
  const name = `cryoschem-${t}`, dir = fresh(join('build/pkg', name));
  copyFileSync(exe, join(dir, 'cryoschem'));
  copyFileSync('packaging/linux/install.sh', join(dir, 'install.sh'));
  copyFileSync('build/icons/cryoschem.png', join(dir, 'cryoschem.png'));
  copyFileSync('LICENSE', join(dir, 'LICENSE.txt'));
  copyFileSync('THIRD-PARTY-NOTICES.md', join(dir, 'THIRD-PARTY-NOTICES.md'));
  writeFileSync(join(dir, 'README.txt'), [
    `CryoSchem ${version} for Linux (${t.replace('linux-', '')})`, '',
    'Install (asks for the install folder, menu entry, desktop shortcut and datasheets folder; no root needed):',
    '  ./install.sh', '',
    'Or run it without installing:', '  ./cryoschem', '',
    'It opens CryoSchem in your default browser; the terminal shows the address. Close it (Ctrl+C) to stop.',
    'Options: --port 5190, --no-open, --datasheets <folder>, --version', 'https://aleaj.github.io/cryoschem/', '',
  ].join('\n'));
  chmodSync(join(dir, 'cryoschem'), 0o755);
  chmodSync(join(dir, 'install.sh'), 0o755);
  if (process.platform === 'win32') console.warn('Note: packed on Windows, the archive may lose the executable bit.');
  run('tar', ['-czf', `../../release/${name}.tar.gz`, name], 'build/pkg'); // relative: GNU tar reads "C:" as a remote host
  console.log(`→ release/${name}.tar.gz`);
}

for (const t of targets) {
  console.log(`\n== ${t}`);
  if (t.startsWith('windows')) windows(); else if (t.startsWith('macos')) macos(t); else linux(t);
}
