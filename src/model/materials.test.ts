import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { renderSetupSvg } from '../render/exportSvg';
import { diffSetups } from './diff';
import { cableColor, materialColor, materialKey, setMaterialColor, usedMaterials } from './materials';
import { parseSetup, serializeSetup } from './serialize';
import type { Setup } from './types';

/** the example setup with two cable types (NbTi/NbTi, SS/SS) on its first two wires. */
function withCables(): Setup {
  const [a, b] = exampleSetup.connections;
  return {
    ...exampleSetup,
    cables: [
      { id: 'cab-nbti', name: 'NbTi 0.86', kind: 'coax', material: 'NbTi/NbTi' },
      { id: 'cab-ss', name: 'SS 0.86', kind: 'coax', material: 'ss / ss' },
    ],
    connections: exampleSetup.connections.map((c) =>
      c.id === a.id ? { ...c, cable: { part: 'cab-nbti' } } : c.id === b.id ? { ...c, cable: { part: 'cab-ss' } } : c),
  };
}

describe('cable materials', () => {
  it('matches names case- and space-insensitively', () => {
    expect(materialKey(' SS / SS ')).toBe('ss/ss');
    expect(materialColor({}, 'nbti/nbti')).toBe(materialColor({}, 'NbTi/NbTi'));
    expect(materialColor({}, 'unobtainium')).toBeUndefined();
    expect(materialColor({}, '')).toBeUndefined();
  });

  it('per-setup override beats the default; removing it returns to the default', () => {
    const s = withCables();
    const def = materialColor(s, 'SS/SS');
    const o = setMaterialColor(s, 'SS/SS', '#123456');
    expect(materialColor(o, 'ss/ss')).toBe('#123456');
    expect(cableColor(o.connections[1], o)).toBe('#123456');
    expect(materialColor(setMaterialColor(o, 'ss / ss', undefined), 'SS/SS')).toBe(def);
    expect(setMaterialColor(s, 'SS/SS', undefined)).toBe(s);
    expect(() => setMaterialColor(s, 'SS/SS', 'red')).toThrow();
  });

  it('lists the materials in use, one per key', () => {
    expect(usedMaterials(withCables()).map((m) => m.name)).toEqual(['NbTi/NbTi', 'ss / ss']);
  });

  it('the example setup still serialises byte-identically to src/examples/example.json', () => {
    const file = readFileSync(new URL('../examples/example.json', import.meta.url), 'utf8');
    expect(serializeSetup(exampleSetup)).toBe(file);
    expect(serializeSetup(setMaterialColor(exampleSetup, 'Cu', undefined))).toBe(file);
  });

  it('materials are saved sorted and read back', () => {
    const s = setMaterialColor(setMaterialColor(withCables(), 'NbTi/NbTi', '#aa0000'), 'Al', '#00aa00');
    const t = serializeSetup(s);
    expect(parseSetup(t).materials?.map((m) => m.name)).toEqual(['Al', 'NbTi/NbTi']);
    expect(serializeSetup(parseSetup(t))).toBe(t);
  });

  it('a colour change is not a hardware change; a material change is', () => {
    const s = withCables();
    const recoloured = setMaterialColor(s, 'NbTi/NbTi', '#abcdef');
    const d1 = diffSetups(s, recoloured);
    expect(Object.keys(d1.components).length + Object.keys(d1.connections).length).toBe(0);
    const changed: Setup = { ...s, cables: s.cables.map((c) => (c.id === 'cab-ss' ? { ...c, material: 'CuNi' } : c)) };
    expect(diffSetups(s, changed).connections[s.connections[1].id]?.kind).toBe('changed');
  });

  it('export: detailed draws material colours and a legend entry by default; publication only on request', () => {
    const s = setMaterialColor(withCables(), 'NbTi/NbTi', '#ab12cd');
    const det = renderSetupSvg(s, { preset: 'detailed' }).svg;
    expect(det).toContain('stroke="#ab12cd"');
    expect(det).toContain('NbTi/NbTi cable');
    expect(renderSetupSvg(s, { preset: 'detailed', cableColours: false }).svg).not.toContain('#ab12cd');
    expect(renderSetupSvg(s, { preset: 'publication' }).svg).not.toContain('#ab12cd');
    expect(renderSetupSvg(s, { preset: 'publication', cableColours: true }).svg).toContain('#ab12cd');
  });
});
