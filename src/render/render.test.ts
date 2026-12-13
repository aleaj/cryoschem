import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { tidySetup } from '../layout/tidy';
import { rtEquipmentFixture } from '../layout/tidyFixtures';
import { assignTag, createTag } from '../model/tags';
import { serializeSetup } from '../model/serialize';
import { exportFileName, renderSetupSvg } from './exportSvg';
import { legendEntries } from './legend';
import { textWidth, wrapText } from './text';
import { PAPER_MM } from './paper';

const tidy = tidySetup(exampleSetup);
const safe = (id: string) => id.replace(/[^A-Za-z0-9_.-]/g, '_');

describe('renderSetupSvg', () => {
  for (const preset of ['publication', 'detailed'] as const) {
    it(`${preset}: deterministic, one group per component and wire, no NaN/undefined`, () => {
      const a = renderSetupSvg(tidy, { preset });
      const b = renderSetupSvg(tidy, { preset });
      expect(a.svg).toBe(b.svg);
      for (const c of tidy.components) expect(a.svg).toContain(`id="comp-${safe(c.id)}"`);
      for (const w of tidy.connections) expect(a.svg).toContain(`id="wire-${safe(w.id)}"`);
      expect(a.svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(a.svg).not.toContain('currentColor');
      expect(a.svg).not.toContain('data-ink');
      for (const layer of ['stages', 'wires', 'components', 'labels', 'legend']) expect(a.svg).toContain(`id="${layer}"`);
    });
  }

  it('legend has one entry per component type used in the example setup', () => {
    const used = new Set(exampleSetup.components.map((c) => c.type));
    const entries = legendEntries(exampleSetup);
    expect(entries.map((e) => e.typeId).sort()).toEqual([...used].sort());
    expect(entries.reduce((n, e) => n + e.count, 0)).toBe(exampleSetup.components.length);
    // In the SVG: one legend glyph group per type (each draws the type's symbol at the legend scale).
    const svg = renderSetupSvg(tidy, { preset: 'publication' }).svg;
    const legend = svg.slice(svg.indexOf('id="legend"'));
    for (const e of entries) expect(legend).toContain(`>${e.shortName}</text>`);
  });

  it.each([86, 89, 178, 183, 120.5])('publication width attribute equals the requested %s mm', (w) => {
    const r = renderSetupSvg(tidy, { preset: 'publication', widthMm: w });
    expect(r.widthMm).toBe(w);
    expect(r.svg).toMatch(new RegExp(`<svg[^>]* width="${w}mm"`));
    expect(r.heightMm).toBeGreaterThan(10);
    expect(r.svg).toMatch(new RegExp(`height="${r.heightMm}mm"`));
  });

  it('publication at 178 mm keeps the requested text size without overlaps', () => {
    const r = renderSetupSvg(tidy, { preset: 'publication', widthMm: 178, fontPt: 7 });
    expect(r.textPt).toBeCloseTo(7, 1);
    expect(r.overlaps).toBe(0);
    expect(r.warnings).toEqual([]);
  });

  it('detailed preset picks A4 or A3 and reports the scale', () => {
    const r = renderSetupSvg(tidy, { preset: 'detailed' });
    expect(['A4', 'A3']).toContain(r.paper);
    expect(['portrait', 'landscape']).toContain(r.orientation);
    const dims = [r.widthMm, r.heightMm].sort((a, b) => a - b);
    expect(dims).toEqual([PAPER_MM[r.paper!].w, PAPER_MM[r.paper!].h]);
    expect(r.scale).toBeGreaterThan(0);
    expect(r.textPt).toBeGreaterThan(0);
    expect(r.textPt).toBeLessThanOrEqual(10 + 1e-9);
    if (r.paper === 'A3') expect(renderSetupSvg(tidy, { preset: 'detailed', paper: 'A4' }).textPt).toBeLessThan(8);
    // A forced A4 sheet is either readable or says that it is not.
    const a4 = renderSetupSvg(tidy, { preset: 'detailed', paper: 'A4' });
    expect(a4.paper).toBe('A4');
    if (a4.textPt < 6) expect(a4.warnings.join(' ')).toMatch(/readable/);
  });

  it('a small setup goes on A4 with text between 8 and 10 pt', () => {
    const small = { ...tidy, components: tidy.components.filter((c) => c.line === 'in1'), connections: tidy.connections.filter((w) => w.id.startsWith('w-in1')) };
    const r = renderSetupSvg(small, { preset: 'detailed' });
    expect(r.paper).toBe('A4');
    expect(r.textPt).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(r.textPt).toBeLessThanOrEqual(10 + 1e-6);
  });

  it('detailed title block, parts table and notes follow the options', () => {
    const full = renderSetupSvg(tidy, { preset: 'detailed', generatedOn: '2026-12-09' }).svg;
    expect(full).toContain('id="title"');
    expect(full).toContain('id="parts"');
    expect(full).toContain('id="notes"');
    expect(full).toContain('2026-12-09');
    expect(full).toContain('Cryogenic attenuator');
    const bare = renderSetupSvg(tidy, { preset: 'detailed', bom: false, notes: false, legend: false }).svg;
    expect(bare).not.toContain('id="parts"');
    expect(bare).not.toContain('id="notes"');
    expect(bare).not.toContain('id="legend"');
  });

  it('publication text is the summary only by default; part names on request', () => {
    const plain = renderSetupSvg(tidy, { preset: 'publication', widthMm: 178 }).svg;
    expect(plain).toContain('>LPF 12 GHz<');
    expect(plain).not.toContain('low-pass');
    expect(plain).not.toContain('id="title"');
    const parts = renderSetupSvg(tidy, { preset: 'publication', widthMm: 178, partNames: true }).svg;
    expect(parts).toContain('low-pass');
  });

  it('compact option does not mutate the input setup', () => {
    const before = serializeSetup(tidy);
    renderSetupSvg(tidy, { preset: 'publication', compact: true });
    renderSetupSvg(tidy, { preset: 'detailed' });
    expect(serializeSetup(tidy)).toBe(before);
  });

  it('handles an empty setup', () => {
    const empty = { ...exampleSetup, components: [], connections: [], parts: [] };
    for (const preset of ['publication', 'detailed'] as const) {
      const r = renderSetupSvg(empty, { preset });
      expect(r.svg).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it('file names', () => {
    expect(exportFileName(exampleSetup, 'detailed', 'pdf')).toBe('example-detailed.pdf');
    expect(exportFileName(exampleSetup, 'publication', 'svg')).toBe('example-figure.svg');
  });
});

describe('text measurement', () => {
  it('uses Helvetica widths', () => {
    expect(textWidth('0', 10)).toBeCloseTo(5.56, 6);
    expect(textWidth('Ω', 1)).toBeCloseTo(0.768, 6);
    expect(textWidth('', 10)).toBe(0);
  });
  it('wraps at spaces', () => {
    expect(wrapText('LPF 12 GHz', 1, 3.5)).toEqual(['LPF 12', 'GHz']);
    expect(wrapText('storage', 1, 1, false)).toEqual(['storage']);
  });
});

describe('tag colours', () => {
  const COL = '#d55e00', COL2 = '#0072b2';
  const first = exampleSetup.components[0];
  const wire = exampleSetup.connections[0];
  const tagged = (() => {
    const r1 = createTag(structuredClone(exampleSetup), 'Alejandro', COL);
    const r2 = createTag(r1.setup, 'Experiment B', COL2);
    const s = assignTag(r2.setup, r1.id, { components: new Set([first.id]), connections: new Set([wire.id]) });
    return assignTag(s, r2.id, { components: new Set([first.id]) });
  })();

  for (const preset of ['publication', 'detailed'] as const) {
    it(`${preset}: without tags the option changes nothing`, () => {
      const on = renderSetupSvg(tidy, { preset, tagColours: true }).svg;
      const off = renderSetupSvg(tidy, { preset, tagColours: false }).svg;
      expect(on).toBe(off);
    });
  }

  it('detailed: element and wire use the first tag colour; legend lists the used tags; off does not', () => {
    const on = renderSetupSvg(tidySetup(tagged), { preset: 'detailed', cableColours: false }).svg;
    expect(on).toMatch(new RegExp(`<g id="comp-${safe(first.id)}"[^>]*color="${COL}"`));
    expect(on).toMatch(new RegExp(`<g id="wire-${safe(wire.id)}" stroke="${COL}"`));
    const legend = on.slice(on.indexOf('id="legend"'));
    expect(legend).toMatch(new RegExp(`<rect[^>]*fill="${COL}"`));
    expect(legend).toContain('>Alejandro</text>');
    expect(legend).toMatch(new RegExp(`<rect[^>]*fill="${COL2}"`));
    expect(legend).toContain('>Experiment B</text>');
    const off = renderSetupSvg(tidySetup(tagged), { preset: 'detailed', tagColours: false, cableColours: false }).svg;
    expect(off).not.toContain(COL);
    expect(off).not.toContain('>Alejandro</text>');
  });

  it('a tag that no item uses is not in the legend', () => {
    const s = createTag(structuredClone(exampleSetup), 'Unused', COL).setup;
    expect(renderSetupSvg(tidySetup(s), { preset: 'detailed' }).svg).not.toContain('>Unused</text>');
  });

  it('publication default is monochrome; on request the colour appears', () => {
    expect(renderSetupSvg(tidySetup(tagged), { preset: 'publication' }).svg).not.toContain(COL);
    const on = renderSetupSvg(tidySetup(tagged), { preset: 'publication', tagColours: true }).svg;
    expect(on).toContain(COL);
    expect(on).toContain('>Alejandro</text>');
  });
});

describe('RT equipment (rtEquipmentFixture)', () => {
  const s = tidySetup(rtEquipmentFixture());
  const compX = (svg: string, id: string) => {
    const m = svg.match(new RegExp(`id="comp-${safe(id)}" transform="translate\\(([-\\d.]+) ([-\\d.]+)\\)"`));
    return m ? [Number(m[1]), Number(m[2])] : undefined;
  };
  const textsNamed = (svg: string, name: string) =>
    [...svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*>([^<]*)<\/text>/g)].filter((m) => m[3] === name).map((m) => Number(m[1]));
  const cases: [string, Parameters<typeof renderSetupSvg>[1]][] = [
    ['detailed', { preset: 'detailed' }],
    ['publication 86 mm', { preset: 'publication', widthMm: 86 }],
    ['publication 178 mm', { preset: 'publication', widthMm: 178 }],
  ];
  for (const [label, opts] of cases) {
    it(`${label}: line names are written right of their terminal, not above it`, () => {
      const res = renderSetupSvg(s, opts);
      const terms = s.components.filter((c) => c.type === 'terminal' && c.label);
      expect(terms.length).toBeGreaterThan(3);
      for (const t of terms) {
        const p = compX(res.svg, t.id)!;
        const xs = textsNamed(res.svg, t.label!);
        expect(xs.length, t.id).toBeGreaterThan(0);
        // right of the terminal's box (44 wide): x ≥ box right edge
        expect(Math.max(...xs), t.id).toBeGreaterThanOrEqual(p[0] + 44 - 0.01);
      }
      expect(res.svg).not.toMatch(/NaN|undefined/);
    });
  }

  it('publication: port names that cannot be drawn without overlap are left out and reported', () => {
    const res = renderSetupSvg(s, { preset: 'publication', widthMm: 86 });
    const ports = res.svg.match(/<g id="port-labels">.*?<\/g>/s)?.[0] ?? '';
    const n = (ports.match(/<text/g) ?? []).length;
    const total = s.components.filter((c) => ['opx', 'octave', 'vna2'].includes(c.type)).length;
    expect(total).toBe(3);
    expect(res.warnings.some((w) => /port names? left out/.test(w))).toBe(true);
    expect(n).toBeLessThan(40);
  });

  it('legend symbols of multi-port instruments are not drawn at full width', () => {
    const res = renderSetupSvg(s, { preset: 'detailed' });
    const legend = res.svg.slice(res.svg.indexOf('<g id="legend">'));
    const scales = [...legend.matchAll(/scale\(([\d.]+)\)/g)].map((m) => Number(m[1]));
    // every legend glyph: width × scale ≤ 2.6 × symbol height (4.2 mm) + rounding
    expect(scales.length).toBeGreaterThan(5);
    const opxW = 156; // OPX+ at its default port counts
    expect(Math.min(...scales) * opxW).toBeLessThan(2.6 * 4.2 + 0.01);
  });
});

describe('publication symbol size', () => {
  it('defaults to Nature double column (183 mm) with ≈ 5.5 mm symbols, 7 pt text, no overlaps (the example setup)', () => {
    const r = renderSetupSvg(exampleSetup, { preset: 'publication' });
    expect(r.widthMm).toBe(183);
    expect(r.scale * 44).toBeGreaterThan(5.5 * 0.97);
    expect(r.scale * 44).toBeLessThanOrEqual(5.5 + 1e-9);
    expect(r.textPt).toBeCloseTo(7, 1);
    expect(r.overlaps).toBe(0);
    expect(r.warnings).toEqual([]);
  });

  it.each([4, 7])('keeps a requested symbol size of %s mm at 183 mm', (mm) => {
    const r = renderSetupSvg(exampleSetup, { preset: 'publication', symbolMm: mm });
    expect(r.scale * 44).toBeGreaterThan(mm * 0.97);
    expect(r.scale * 44).toBeLessThanOrEqual(mm + 1e-9);
    expect(r.overlaps).toBe(0);
  });

  it('RT equipment at 183 mm: requested symbol size, no element-label overlaps', () => {
    const r = renderSetupSvg(tidySetup(rtEquipmentFixture()), { preset: 'publication' });
    expect(r.scale * 44).toBeGreaterThan(5.5 * 0.97);
    expect(r.overlaps).toBe(0);
  });

  it('reports when the symbols had to be drawn smaller to fit the width', () => {
    const r = renderSetupSvg(exampleSetup, { preset: 'publication', widthMm: 89 });
    expect(r.scale * 44).toBeLessThan(5.5 * 0.97);
    expect(r.warnings.some((w) => w.startsWith('Symbols drawn at'))).toBe(true);
  });
});
