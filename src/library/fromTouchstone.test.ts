// Component type from a Touchstone file. Synthetic data, fake names.
import { describe, expect, it } from 'vitest';
import { nodeHeight, nodeWidth } from '../layout/geometry';
import { dataPortOrder, partOf } from '../model/resolve';
import type { Setup } from '../model/types';
import { validateSetup } from '../model/validate';
import { elementModel } from '../sim/generic';
import { createFromTouchstone, fileStem, touchstoneLayoutText, touchstoneTypePorts } from './fromTouchstone';
import { typeOf } from './registry';

const base: Setup = {
  schema: 'cryoschem/setup@1', id: 's', name: 's', lines: [], connections: [], cables: [], parts: [], components: [], files: {},
  stages: [
    { id: 'RT', label: 'RT', temperature: '300 K', height: 200 },
    { id: '4K', label: '4 K', temperature: '4 K', height: 200 },
  ],
};

// 2-port, RI, |S21| = 0.5, S12 = 0.1, Touchstone 1.
const S2P = '# GHz S RI R 50\n4 0 0 0.5 0 0.1 0 0 0\n8 0 0 0.5 0 0.1 0 0 0\n';
// 3-port Touchstone 2, S31 = 0.3 (row 3, column 1), S13 = 0.7.
const TS3 = ['[Version] 2.1', '# GHz S RI R 50', '[Number of Ports] 3', '[Number of Frequencies] 1', '[Network Data]',
  '5 0 0 0 0 0.7 0', '0 0 0 0 0 0', '0.3 0 0 0 0 0', '[End]', ''].join('\n');

const make = (s: Setup, over: Partial<Parameters<typeof createFromTouchstone>[1]> = {}) =>
  createFromTouchstone(s, { fileName: 'Fake LNA_SN1.s2p', text: S2P, nPorts: 2, name: 'Fake LNA_SN1', category: 'Custom', at: { x: 300, y: 250 }, ...over });

describe('createFromTouchstone', () => {
  it('adds a 2-port type with flow, a part holding the file and one element centred on the drop point', () => {
    const r = make(base);
    if ('error' in r) throw new Error(r.error);
    const s = r.setup;
    expect(r).toMatchObject({ typeId: 'fake-lna_sn1', partId: 'fake-lna_sn1', instId: 'fake-lna_sn1' });
    expect(s.customTypes).toEqual([{
      id: 'fake-lna_sn1', name: 'Fake LNA_SN1', category: 'Custom', symbol: 'device', params: [], sim: { kind: 'none' },
      ports: [{ id: '1', side: 'top' }, { id: '2', side: 'bottom' }], flow: ['1', '2'],
      description: '2-port made from the Touchstone file Fake LNA_SN1.s2p. The simulation uses the part\'s data.',
    }]);
    expect(s.parts).toEqual([{ id: 'fake-lna_sn1', type: 'fake-lna_sn1', model: 'Fake LNA_SN1', touchstone: 'parts/fake-lna_sn1/Fake LNA_SN1.s2p', notes: 'Vendor S-parameters from Fake LNA_SN1.s2p.' }]);
    expect(s.files['parts/fake-lna_sn1/Fake LNA_SN1.s2p']).toBe(S2P);
    const inst = s.components[0];
    expect(inst).toMatchObject({ id: 'fake-lna_sn1', type: 'fake-lna_sn1', part: 'fake-lna_sn1', stage: '4K' });
    expect(inst.position.x + nodeWidth(inst, s) / 2).toBeCloseTo(300, 0);
    expect(inst.position.y + nodeHeight(inst, s) / 2).toBeCloseTo(250, 0);
    expect(validateSetup(s).filter((p) => p.level === 'error')).toEqual([]);
    expect(base.customTypes).toBeUndefined(); // input untouched
  });

  it('gives the simulation the part\'s data, data port k on port "k" (2-port along the flow)', () => {
    const r = make(base);
    if ('error' in r) throw new Error(r.error);
    const inst = r.setup.components[0];
    expect(partOf(inst, r.setup)?.touchstone).toBe('parts/fake-lna_sn1/Fake LNA_SN1.s2p');
    expect(dataPortOrder(inst, r.setup, 2)).toEqual(['1', '2']);
    const m = elementModel(inst, r.setup)!;
    expect(m.source).toBe('vendor');
    expect(m.ports).toEqual(['1', '2']);
    expect(m.at(6e9)[1][0].re).toBeCloseTo(0.5, 12); // S21
    expect(m.at(6e9)[0][1].re).toBeCloseTo(0.1, 12); // S12
  });

  it('makes an N-port from a Touchstone 2 file under a .ts name', () => {
    const r = createFromTouchstone(base, { fileName: 'coupler.ts', text: TS3, nPorts: 3, name: 'Coupler X', category: 'My parts', at: { x: 100, y: 50 } });
    if ('error' in r) throw new Error(r.error);
    const inst = r.setup.components[0];
    expect(inst.stage).toBe('RT');
    expect(typeOf(inst.type, r.setup)?.category).toBe('My parts');
    const m = elementModel(inst, r.setup)!;
    expect(m.source).toBe('vendor');
    expect(m.at(5e9)[2][0].re).toBeCloseTo(0.3, 12); // S31
    expect(m.at(5e9)[0][2].re).toBeCloseTo(0.7, 12); // S13
    expect(validateSetup(r.setup).filter((p) => p.level === 'error')).toEqual([]);
  });

  it('picks unused ids and refuses an empty name', () => {
    const r1 = make(base);
    if ('error' in r1) throw new Error(r1.error);
    const r2 = make(r1.setup);
    if ('error' in r2) throw new Error(r2.error);
    expect(r2).toMatchObject({ typeId: 'fake-lna_sn1-2', partId: 'fake-lna_sn1-2', instId: 'fake-lna_sn1-2' });
    expect(Object.keys(r2.setup.files)).toEqual(['parts/fake-lna_sn1/Fake LNA_SN1.s2p', 'parts/fake-lna_sn1-2/Fake LNA_SN1.s2p']);
    expect(make(base, { name: '  ' })).toEqual({ error: 'The type name is empty.' });
    expect(make(base, { nPorts: 0 })).toMatchObject({ error: expect.stringMatching(/port count/) });
    expect(make(base, { name: '50 Ω termination' })).not.toHaveProperty('error'); // name shared with a built-in: own id
  });
});

describe('touchstoneTypePorts', () => {
  it('lays out 1, 3 and N ports', () => {
    expect(touchstoneTypePorts(1)).toEqual({ ports: [{ id: '1', side: 'top' }] });
    expect(touchstoneTypePorts(3).ports.map((p) => p.side)).toEqual(['top', 'bottom', 'right']);
    const p5 = touchstoneTypePorts(5);
    expect(p5.flow).toBeUndefined();
    expect(p5.ports.map((p) => `${p.id}:${p.side}:${p.offset}`)).toEqual(['1:top:0.25', '2:top:0.5', '3:top:0.75', '4:bottom:0.3333333333333333', '5:bottom:0.6666666666666666']);
    expect(touchstoneLayoutText(5)).toBe('ports 1–3 on top, 4–5 at the bottom, left to right');
  });
  it('takes the type name from the file name', () => {
    expect(fileStem('amp_SN12.s2p')).toBe('amp_SN12');
    expect(fileStem('x.ts')).toBe('x');
    expect(fileStem('noext')).toBe('noext');
  });
});
