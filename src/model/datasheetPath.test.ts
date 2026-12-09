import { describe, expect, it } from 'vitest';
import {
  candidatePath, datasheetApiUrl, datasheetUrl, isDatasheetPath, ownerDir, routeOf, sanitizeFileName, sanitizeSegment, validateRel,
} from './datasheetPath';

describe('sanitising', () => {
  it('makes safe segments', () => {
    expect(sanitizeSegment('p-hemt_01')).toBe('p-hemt_01');
    expect(sanitizeSegment('../etc')).toBe('etc');
    expect(sanitizeSegment('..')).toBe('x');
    expect(sanitizeSegment('a/b\\c')).toBe('a_b_c');
    expect(sanitizeSegment('Müller Ω')).toBe('Muller _');
    expect(sanitizeSegment('con')).toBe('x_con');
    expect(sanitizeSegment('name. ')).toBe('name');
    expect(sanitizeSegment('x'.repeat(300)).length).toBe(120);
  });
  it('file names always end in .pdf and lose directories', () => {
    expect(sanitizeFileName('C:\\docs\\LNF-LNC4_8C (rev 2).PDF')).toEqual({ stem: 'LNF-LNC4_8C (rev 2)', ext: '.pdf' });
    expect(sanitizeFileName('../../x')).toEqual({ stem: 'x', ext: '.pdf' });
    expect(sanitizeFileName('???.pdf')).toEqual({ stem: '___'.replace(/_+/, 'document'), ext: '.pdf' });
    expect(sanitizeFileName('')).toEqual({ stem: 'document', ext: '.pdf' });
  });
  it('builds folders and suffixed candidates', () => {
    expect(ownerDir('part', 'p-lna')).toBe('parts/p-lna');
    expect(ownerDir('unit', 'hemt 1')).toBe('units/hemt 1');
    expect(candidatePath('parts/p', 'ds.pdf', 1)).toBe('parts/p/ds.pdf');
    expect(candidatePath('parts/p', 'ds.pdf', 3)).toBe('parts/p/ds (3).pdf');
  });
  it('everything built is valid', () => {
    for (const n of ['a.pdf', 'weird ñ#%.pdf', 'CON.pdf', '...pdf', 'x'.repeat(500)]) {
      const p = candidatePath(ownerDir('unit', 'u:1'), n, 2);
      expect(isDatasheetPath(p), p).toBe(true);
    }
  });
});

describe('validateRel', () => {
  const ok = (r: string) => expect(validateRel(r).ok, r).toBe(true);
  const no = (r: string) => expect(validateRel(r).ok, r).toBe(false);
  it('accepts the layout', () => { ok('parts/p-1/a.pdf'); ok('units/u 1/Cal (2).PDF'); });
  it('rejects traversal, absolute, backslash, odd characters', () => {
    no(''); no('/parts/p/a.pdf'); no('parts/../a.pdf'); no('parts/./a.pdf'); no('parts/p/../../x.pdf'); no('../parts/p/a.pdf');
    no('parts\\p\\a.pdf'); no('parts/p/a.pdf/'); no('parts//a.pdf'); no('parts/p/a%2e.pdf'); no('parts/p/a\0.pdf');
    no('parts/p/<a>.pdf'); no('parts/p/a:b.pdf'); no('parts/p/.hidden.pdf'); no('parts/p/é.pdf');
  });
  it('rejects wrong layout / extension / reserved', () => {
    no('other/p/a.pdf'); no('parts/a.pdf'); no('parts/p/q/a.pdf'); no('parts/p/a.txt'); no('parts/p/a'); no('parts/con/a.pdf'); no('parts/p/nul.pdf');
    no('parts/p /a.pdf');
  });
});

describe('routeOf', () => {
  it('routes API, files and the probe; other URLs pass', () => {
    expect(routeOf('/')).toEqual({ route: 'none' });
    expect(routeOf('/src/main.tsx')).toEqual({ route: 'none' });
    expect(routeOf('/datasheetsX/a')).toEqual({ route: 'none' });
    expect(routeOf('/api/datasheets')).toEqual({ route: 'probe' });
    expect(routeOf('/api/datasheets/parts/p/a%20b.pdf')).toEqual({ route: 'api', result: { ok: true, rel: 'parts/p/a b.pdf' } });
    expect(routeOf('/datasheets/units/u/c.pdf')).toEqual({ route: 'file', result: { ok: true, rel: 'units/u/c.pdf' } });
  });
  it('rejects encoded traversal', () => {
    for (const p of ['/datasheets/%2e%2e/%2e%2e/package.json', '/api/datasheets/parts/p/..%2f..%2fa.pdf', '/datasheets/parts/p/%5c..%5ca.pdf', '/datasheets/%E0%A4%A', '/datasheets/parts/p/%00.pdf']) {
      const r = routeOf(p);
      expect(r.route !== 'none' && 'result' in r && r.result.ok, p).toBe(false);
    }
  });
  it('URLs round trip', () => {
    const f = 'parts/p-1/A B (2).pdf';
    expect(datasheetUrl(f)).toBe('/datasheets/parts/p-1/A%20B%20(2).pdf');
    const r = routeOf(datasheetApiUrl(f));
    expect(r).toEqual({ route: 'api', result: { ok: true, rel: 'parts/p-1/A B (2).pdf' } });
  });
});
