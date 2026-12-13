/**
 * Smoke test of a built standalone executable (used by CI on Windows, macOS and Linux):
 *   npx tsx scripts/smoke-app.ts release/cryoschem-<target>[.exe]
 * Starts it with a temporary data folder and no browser, then checks: the page and its assets are served, the
 * datasheets store answers, a PDF can be stored, found and read back, a non-PDF is refused, and the configured
 * folder really holds the file. Exits non-zero on the first failure.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = process.argv[2];
if (!exe) { console.error('usage: smoke-app <executable>'); process.exit(2); }
const data = mkdtempSync(join(tmpdir(), 'cryoschem-smoke-'));
const port = 5300 + Math.floor(Math.random() * 500);

const child = spawn(exe, ['--no-open', '--port', String(port), '--datasheets', join(data, 'ds')], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
child.stdout.on('data', (d) => { log += d; });
child.stderr.on('data', (d) => { log += d; });

const fail = (msg: string): never => {
  console.error(`FAIL: ${msg}\n--- app output ---\n${log}`);
  child.kill();
  rmSync(data, { recursive: true, force: true });
  process.exit(1);
};
const check = (ok: unknown, msg: string) => { if (!ok) fail(msg); else console.log(`ok   ${msg}`); };

const url = await new Promise<string>((res) => {
  const t = setTimeout(() => fail('no "running at" line within 30 s'), 30_000);
  const poll = setInterval(() => {
    const m = /running at (http:\/\/127\.0\.0\.1:\d+)/.exec(log);
    if (m) { clearTimeout(t); clearInterval(poll); res(m[1]); }
  }, 100);
  child.on('exit', (c) => fail(`exited early with code ${c}`));
});
console.log(`app at ${url}`);

const html = await (await fetch(url + '/')).text();
check(html.includes('<div id="root">'), 'index.html served');
const js = /src="([^"]+\.js)"/.exec(html)?.[1];
check(js && (await fetch(url + js)).headers.get('content-type')?.startsWith('text/javascript'), `script ${js} served as JavaScript`);
check((await fetch(url + '/nope.js')).status === 404, 'unknown file is 404');

const probe = await (await fetch(url + '/api/datasheets')).json();
check(probe.ok === true && String(probe.root).startsWith(data), `datasheets store at ${probe.root}`);

const pdf = new TextEncoder().encode('%PDF-1.4\n% smoke test\n%%EOF\n');
const put = await fetch(url + '/api/datasheets/parts/smoke/test.pdf', { method: 'PUT', headers: { 'X-CryoSchem': '1', 'Content-Type': 'application/pdf' }, body: pdf });
check(put.status === 201, `PDF stored (HTTP ${put.status})`);
check((await fetch(url + '/api/datasheets/parts/smoke/test.pdf', { method: 'HEAD' })).status === 200, 'stored PDF found');
const back = new Uint8Array(await (await fetch(url + '/datasheets/parts/smoke/test.pdf')).arrayBuffer());
check(back.length === pdf.length && back.every((b, i) => b === pdf[i]), 'PDF read back unchanged');
const bad = await fetch(url + '/api/datasheets/parts/smoke/x.pdf', { method: 'PUT', headers: { 'X-CryoSchem': '1' }, body: 'not a pdf' });
check(bad.status >= 400, `non-PDF refused (HTTP ${bad.status})`);
check(readFileSync(join(probe.root, 'parts', 'smoke', 'test.pdf')).length === pdf.length, 'file is in the datasheets folder on disk');

child.kill();
rmSync(data, { recursive: true, force: true });
console.log('smoke test passed');
process.exit(0);
