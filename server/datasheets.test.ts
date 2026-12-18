import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientAllowed, datasheetHandler } from './datasheets';
import { createStore } from './config';

describe('clientAllowed', () => {
  it('only loopback socket + host, same-origin', () => {
    expect(clientAllowed('127.0.0.1', 'localhost:5173', undefined)).toBe(true);
    expect(clientAllowed('::1', '[::1]:5173', 'http://[::1]:5173')).toBe(true);
    expect(clientAllowed('192.168.1.5', 'localhost:5173', undefined)).toBe(false);
    expect(clientAllowed('127.0.0.1', 'evil.example:5173', undefined)).toBe(false);
    expect(clientAllowed('127.0.0.1', 'localhost:5173', 'http://evil.example')).toBe(false);
    expect(clientAllowed('127.0.0.1', undefined, undefined)).toBe(false);
  });
});

describe('datasheet middleware', () => {
  let dir: string, store: Awaited<ReturnType<typeof createStore>>, server: Server, base: string;
  const pdf = (s = 'a') => new TextEncoder().encode(`%PDF-1.7 ${s}`);
  const H = { 'X-CryoSchem': '1' };
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'cryoschem-ds-'));
    writeFileSync(join(dir, 'secret.txt'), 'secret');
    store = await createStore(dir, {});
    const h = datasheetHandler(store);
    server = createServer((req, res) => void h(req, res, () => { res.statusCode = 418; res.end('next'); }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

  const put = (p: string, body: Uint8Array | string, headers: Record<string, string> = H) =>
    fetch(`${base}/api/datasheets/${p}`, { method: 'PUT', headers, body: body as BodyInit });

  it('probe, and other URLs fall through', async () => {
    expect((await (await fetch(`${base}/api/datasheets`)).json()).ok).toBe(true);
    expect((await fetch(`${base}/index.html`)).status).toBe(418);
  });
  it('writes, serves, reuses identical content, refuses different content (409), never overwrites', async () => {
    const r1 = await put('parts/p1/a.pdf', pdf());
    expect(r1.status).toBe(201);
    const j = await r1.json();
    expect(j).toMatchObject({ path: 'parts/p1/a.pdf', bytes: pdf().length, existed: false });
    expect(j.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await put('parts/p1/a.pdf', pdf())).status).toBe(200);
    expect((await put('parts/p1/a.pdf', pdf('different'))).status).toBe(409);
    expect(readFileSync(join(dir, 'datasheets', 'parts', 'p1/a.pdf'))).toEqual(Buffer.from(pdf()));
    const g = await fetch(`${base}/datasheets/parts/p1/a.pdf`);
    expect(g.status).toBe(200);
    expect(g.headers.get('content-type')).toBe('application/pdf');
    expect(new Uint8Array(await g.arrayBuffer())).toEqual(pdf());
    const hd = await fetch(`${base}/api/datasheets/parts/p1/a.pdf`, { method: 'HEAD' });
    expect(hd.headers.get('x-sha256')).toBe(j.sha256);
    expect(hd.headers.get('x-bytes')).toBe(String(pdf().length));
    // GET on the API answers JSON with its own length (not the PDF's: that broke HTTP framing).
    const ga = await fetch(`${base}/api/datasheets/parts/p1/a.pdf`);
    expect(await ga.json()).toEqual({ path: 'parts/p1/a.pdf', bytes: pdf().length });
  });
  it('404 for a missing file with a readable message', async () => {
    const r = await fetch(`${base}/datasheets/parts/p1/none.pdf`);
    expect(r.status).toBe(404);
    expect((await r.json()).error).toBe('file not found: parts/p1/none.pdf');
  });
  it('rejects non-PDF content, missing header, bad paths, other methods', async () => {
    expect((await put('parts/p1/b.pdf', 'hello')).status).toBe(415);
    expect((await put('parts/p1/c.pdf', pdf(), {})).status).toBe(400);
    expect((await put('parts/p1/c.txt', pdf())).status).toBe(400);
    expect((await put('parts/..%2f..%2fx.pdf', pdf())).status).toBe(400);
    expect((await fetch(`${base}/datasheets/..%2fsecret.txt`)).status).toBe(400);
    expect(existsSync(join(dir, 'datasheets', 'parts', 'p1/b.pdf'))).toBe(false);
    expect((await fetch(`${base}/api/datasheets/parts/p1/a.pdf`, { method: 'DELETE', headers: H })).status).toBe(405);
    expect(existsSync(join(dir, 'datasheets', 'parts', 'p1/a.pdf'))).toBe(true);
  });
  it('does not serve a non-PDF that was put into the folder by hand', async () => {
    mkdirSync(join(dir, 'datasheets', 'parts', 'p2'), { recursive: true });
    writeFileSync(join(dir, 'datasheets', 'parts', 'p2/x.pdf'), '<html>');
    expect((await fetch(`${base}/datasheets/parts/p2/x.pdf`)).status).toBe(404);
  });
  it('refuses a foreign Host header (DNS rebinding)', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const u = new URL(base);
      const rq = httpRequest({ host: u.hostname, port: u.port, path: '/api/datasheets', headers: { Host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      rq.on('error', reject); rq.end();
    });
    expect(status).toBe(403);
  });

  it('changes the folder through the API; paths stay relative, files go to the new folder, old ones are not served', async () => {
    const other = mkdtempSync(join(tmpdir(), 'cryoschem-ds2-'));
    try {
      const cfg = (folder: unknown, headers: Record<string, string> = { ...H, 'Content-Type': 'application/json' }) =>
        fetch(`${base}/api/datasheets-config`, { method: 'PUT', headers, body: JSON.stringify({ folder }) });
      expect((await cfg('relative/dir')).status).toBe(400);
      expect((await cfg(join(other, 'nofile'), {})).status).toBe(400); // no header
      writeFileSync(join(other, 'afile'), 'x');
      const bad = await cfg(join(other, 'afile'));
      expect(bad.status).toBe(400);
      expect((await bad.json()).error).toContain('is a file');
      const ok = await cfg(join(other, 'new', 'sub')); // created
      expect(ok.status).toBe(200);
      expect((await ok.json()).source).toBe('config');
      expect((await (await fetch(`${base}/api/datasheets`)).json()).root).toBe(join(other, 'new', 'sub'));
      expect(JSON.parse(readFileSync(join(dir, 'cryoschem.config.json'), 'utf8')).datasheetsFolder).toBe(join(other, 'new', 'sub'));
      expect((await put('parts/q/n.pdf', pdf('n'))).status).toBe(201);
      expect(existsSync(join(other, 'new', 'sub', 'parts', 'q', 'n.pdf'))).toBe(true);
      expect((await fetch(`${base}/datasheets/parts/p1/a.pdf`)).status).toBe(404); // lives in the old folder
      // a new store (server restart) picks the config up
      expect((await createStore(dir, {})).root()).toBe(join(other, 'new', 'sub'));
      expect((await (await cfg(null)).json()).source).toBe('default');
      expect((await fetch(`${base}/datasheets/parts/p1/a.pdf`)).status).toBe(200);
    } finally { rmSync(other, { recursive: true, force: true }); }
  });
});

describe('folder config', () => {
  it('env beats config beats default; relative values resolve against the project', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cryoschem-cfg-'));
    try {
      expect((await createStore(d, {})).info()).toMatchObject({ root: join(d, 'datasheets'), source: 'default', locked: false });
      writeFileSync(join(d, 'cryoschem.config.json'), JSON.stringify({ datasheetsFolder: '../shared' }));
      expect((await createStore(d, {})).info()).toMatchObject({ root: resolve(d, '../shared'), source: 'config' });
      const s = await createStore(d, { CRYOSCHEM_DATASHEETS: '"' + join(d, 'envdir') + '"' });
      expect(s.info()).toMatchObject({ root: join(d, 'envdir'), source: 'env', locked: true });
      expect(await s.set(join(d, 'x'))).toContain('CRYOSCHEM_DATASHEETS');
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  it('broken config file falls back to the default', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cryoschem-cfg-'));
    try {
      writeFileSync(join(d, 'cryoschem.config.json'), '{ nope');
      expect((await createStore(d, {})).info().source).toBe('default');
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  it('reads a config file with a UTF-8 BOM and non-ASCII path (as Notepad or an installer may write it)', async () => {
    const d = mkdtempSync(join(tmpdir(), 'cryoschem-cfg-'));
    try {
      const folder = join(d, 'Andrés', 'datasheets');
      writeFileSync(join(d, 'cryoschem.config.json'), '﻿' + JSON.stringify({ datasheetsFolder: folder }), 'utf8');
      expect((await createStore(d, {})).info()).toMatchObject({ root: folder, source: 'config' });
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
