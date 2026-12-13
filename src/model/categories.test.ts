import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { exampleSetup } from '../examples/example';
import { libraryFromSetup, mergeLibrary, parseComponentLibrary, serializeComponentLibrary } from '../library/componentLibrary';
import { upsertCustomType } from '../library/registry';
import {
  allCategories, categoryColor, normalizeColor, renameCategory, renameCategoryProblem, setCategoryColor,
} from './categories';
import { diffSetups } from './diff';
import { parseSetup, serializeSetup } from './serialize';
import type { CustomTypeDef, Setup } from './types';

const def = (id: string, category: string): CustomTypeDef => ({
  id, name: id.toUpperCase(), category, symbol: 'attenuator',
  ports: [{ id: '1', side: 'top' }, { id: '2', side: 'bottom' }], params: [], flow: ['1', '2'], sim: { kind: 'thru' },
});
const base = (): Setup => upsertCustomType(upsertCustomType(structuredClone(exampleSetup), def('a1', 'Alejandro')), def('b1', 'Bob'));

describe('category colours', () => {
  it('exampleSetup serialises byte-identically (no categories field)', () => {
    expect(serializeSetup(exampleSetup)).toBe(readFileSync('src/examples/example.json', 'utf8').replace(/\r\n/g, '\n'));
    expect(serializeSetup(exampleSetup)).not.toContain('"categories"');
  });

  it('set, normalise, remove; same object for a no-op; deterministic order', () => {
    let s = setCategoryColor(base(), 'Bob', '#0072B2');
    s = setCategoryColor(s, 'Alejandro', '#D55E00');
    expect(s.categories).toEqual([{ name: 'Alejandro', color: '#d55e00' }, { name: 'Bob', color: '#0072b2' }]);
    expect(setCategoryColor(s, 'Bob', '#0072b2')).toBe(s);
    expect(categoryColor(s, 'Bob')).toBe('#0072b2');
    expect(categoryColor(s, 'Alejandro')).toBe('#d55e00');
    expect(categoryColor(s, 'Attenuation')).toBeUndefined();
    const json = serializeSetup(s);
    expect(parseSetup(json).categories).toEqual(s.categories);
    const t = setCategoryColor(setCategoryColor(s, 'Bob', undefined), 'Alejandro', undefined);
    expect(t.categories).toBeUndefined();
    expect(() => setCategoryColor(s, 'Bob', 'red')).toThrow(/colour/);
    expect(normalizeColor('#AbC')).toBe('#aabbcc');
  });

  it('built-in categories can be coloured', () => {
    const s = setCategoryColor(structuredClone(exampleSetup), 'Attenuation', '#009e73');
    expect(categoryColor(s, 'Attenuation')).toBe('#009e73');
  });

  it('rename moves the types and the colour; merge keeps the target colour; built-ins cannot be renamed', () => {
    let s = setCategoryColor(setCategoryColor(base(), 'Alejandro', '#d55e00'), 'Bob', '#0072b2');
    const r = renameCategory(s, 'Alejandro', 'AAJ');
    expect(r.customTypes!.find((d) => d.id === 'a1')!.category).toBe('AAJ');
    expect(categoryColor(r, 'AAJ')).toBe('#d55e00');
    expect(categoryColor(r, 'Alejandro')).toBeUndefined();
    const m = renameCategory(s, 'Alejandro', 'Bob');
    expect(m.customTypes!.every((d) => d.category === 'Bob')).toBe(true);
    expect(m.categories).toEqual([{ name: 'Bob', color: '#0072b2' }]);
    expect(renameCategoryProblem(s, 'Attenuation', 'X')).toMatch(/built-in/);
    expect(renameCategoryProblem(s, 'Alejandro', ' ')).toMatch(/empty/);
    expect(() => renameCategory(s, 'Nobody', 'X')).toThrow();
    s = renameCategory(s, 'Alejandro', 'Alejandro');
    expect(allCategories(s)).toContain('Alejandro');
  });

  it('a colour change is not a hardware change', () => {
    const s = base();
    const d = diffSetups(s, setCategoryColor(s, 'Alejandro', '#d55e00'));
    expect(d).toEqual({ components: {}, connections: {} });
  });
});

describe('category colours in component libraries', () => {
  it('export carries the colours of used categories only; round-trips', () => {
    let s = setCategoryColor(base(), 'Alejandro', '#d55e00');
    s = setCategoryColor(s, 'Attenuation', '#009e73'); // not used by a custom type
    const lib = libraryFromSetup(s);
    expect(lib.categories).toEqual([{ name: 'Alejandro', color: '#d55e00' }]);
    const text = serializeComponentLibrary(lib);
    expect(parseComponentLibrary(text)).toEqual(lib);
  });

  it('libraries without categories (old files) still import, and produce no categories field', () => {
    const lib = libraryFromSetup(base());
    expect(lib.categories).toBeUndefined();
    const text = serializeComponentLibrary(lib);
    expect(text).not.toContain('categories');
    const r = mergeLibrary(structuredClone(exampleSetup), parseComponentLibrary(text));
    expect(r.setup.categories).toBeUndefined();
    expect(r.keptColours).toEqual([]);
  });

  it('merge adds new colours, skips identical ones and keeps an existing different colour (reported)', () => {
    const src = setCategoryColor(setCategoryColor(base(), 'Alejandro', '#d55e00'), 'Bob', '#0072b2');
    const lib = parseComponentLibrary(serializeComponentLibrary(libraryFromSetup(src)));
    const target = setCategoryColor(setCategoryColor(structuredClone(exampleSetup), 'Alejandro', '#d55e00'), 'Bob', '#cc79a7');
    const r = mergeLibrary(target, lib);
    expect(r.skipped).toContain('category:Alejandro');
    expect(r.keptColours).toEqual([{ category: 'Bob', kept: '#cc79a7', imported: '#0072b2' }]);
    expect(categoryColor(r.setup, 'Bob')).toBe('#cc79a7');
    const fresh = mergeLibrary(structuredClone(exampleSetup), lib);
    expect(fresh.added).toEqual(expect.arrayContaining(['category:Alejandro', 'category:Bob', 'type:a1', 'type:b1']));
    expect(categoryColor(fresh.setup, 'Bob')).toBe('#0072b2');
  });

  it('rejects invalid colours with a readable message; reads colours from a setup file', () => {
    const bad = JSON.stringify({ schema: 'cryoschem/components@1', types: [], parts: [], cables: [], categories: [{ name: 'X', color: 'blue' }] });
    expect(() => parseComponentLibrary(bad)).toThrow(/invalid colour/);
    const s = setCategoryColor(base(), 'Alejandro', '#d55e00');
    expect(parseComponentLibrary(serializeSetup(s)).categories).toEqual([{ name: 'Alejandro', color: '#d55e00' }]);
  });
});
