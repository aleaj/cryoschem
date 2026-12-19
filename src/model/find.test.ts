import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { findElements } from './find';
import type { Setup } from './types';

describe('findElements', () => {
  it('finds nothing for an empty query', () => {
    expect(findElements(exampleSetup, '  ')).toEqual([]);
  });

  it('matches type names, and every word must match (here type + line)', () => {
    const all = findElements(exampleSetup, 'hemt').map((h) => h.id);
    expect(all).toEqual(expect.arrayContaining(['out1-hemt', 'out2-hemt', 'out3-hemt']));
    expect(findElements(exampleSetup, 'hemt out 2').map((h) => h.id)).toEqual(['out2-hemt']);
  });

  it('ranks label and serial matches before other fields, and shows the field that matched', () => {
    const s: Setup = {
      ...exampleSetup,
      parts: [...exampleSetup.parts, { id: 'p-xyz', type: 'hemt', manufacturer: 'Example Microwave', model: 'XYZ-100' }],
      components: exampleSetup.components.map((c) => (c.id === 'out2-hemt' ? { ...c, serial: '684Q', part: 'p-xyz', notes: 'spare' } : c)),
    };
    expect(findElements(s, '684q')).toEqual([{ id: 'out2-hemt', title: 'HEMT amplifier', detail: 'HEMT amplifier, 4 K · s/n 684Q' }]);
    expect(findElements(s, 'xyz-100')[0].detail).toBe('HEMT amplifier, 4 K · Example Microwave XYZ-100');
    expect(findElements(s, 'spare')[0].detail).toBe('HEMT amplifier, 4 K · notes: spare');
    // "In 1" is a label (terminal), before elements that are only on line In 1.
    expect(findElements(s, 'in 1')[0]).toMatchObject({ id: 'in1-rt', title: 'In 1' });
  });

  it('a hyphen finds an en dash or minus sign, and µ finds μ', () => {
    const s: Setup = {
      ...exampleSetup,
      components: exampleSetup.components.map((c) => (c.id === 'out2-hemt' ? { ...c, label: '4–8 GHz', notes: '−20 dB, 100 μA' } : c)),
    };
    expect(findElements(s, '4-8 ghz').map((h) => h.id)).toContain('out2-hemt');
    expect(findElements(s, '-20 dB').map((h) => h.id)).toEqual(['out2-hemt']);
    expect(findElements(s, '100 µa').map((h) => h.id)).toEqual(['out2-hemt']);
  });

  it('limits the number of hits', () => {
    expect(findElements(exampleSetup, 'a', 5)).toHaveLength(5);
  });
});
