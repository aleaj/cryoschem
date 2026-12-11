import { describe, expect, it } from 'vitest';
import { CABLE_PRESETS } from './cables';
import { cableLossDbPerM, cableModelById } from '../sim/cables';
import { defaultMaterialColor } from '../model/materials';

describe('cable presets', () => {
  it('have unique ids, a material colour and an existing catalogue row when one is given', () => {
    expect(new Set(CABLE_PRESETS.map((c) => c.id)).size).toBe(CABLE_PRESETS.length);
    for (const c of CABLE_PRESETS) {
      expect(defaultMaterialColor(c.material!)).toBeDefined();
      if (c.catalog) expect(cableModelById(c.catalog)).toBeDefined();
    }
  });
  it('UT-085 SS-SS reproduces the catalogue (SC-219/50-SS-SS at 5 GHz: 9.4 / 5.9 dB/m)', () => {
    const ss = CABLE_PRESETS.find((c) => c.id === 'ut085-ss-ss')!;
    expect(cableLossDbPerM(ss, 5, 300)!.dB).toBeCloseTo(9.4, 6);
    expect(cableLossDbPerM(ss, 5, 4)!.dB).toBeCloseTo(5.9, 6);
  });
  it('NbTi is lossless at 4 K; Al-Al is taken as lossless everywhere', () => {
    expect(cableLossDbPerM(CABLE_PRESETS.find((c) => c.id === 'ut085-nbti-nbti')!, 6, 4)!.dB).toBe(0);
    const al = CABLE_PRESETS.find((c) => c.id === 'ut085-al-al')!;
    for (const T of [4, 50, 300]) expect(cableLossDbPerM(al, 6, T)!.dB).toBe(0);
  });
});
