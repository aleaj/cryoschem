import { describe, expect, it } from 'vitest';
import { SETUP_SCHEMA, type Instance, type Setup } from '../model/types';
import { cornerDragScale, nodeBox, scaleAnchored } from './geometry';

const mk = (c: Partial<Instance> = {}): Setup => ({
  schema: SETUP_SCHEMA, id: 't', name: 't', stages: [{ id: 'RT', label: 'RT', temperature: '300 K', height: 2000 }],
  lines: [], connections: [], parts: [], cables: [], files: {},
  components: [{ id: 'c', type: 'circulator', stage: 'RT', position: { x: 100, y: 200 }, ...c }],
});

describe('corner scaling', () => {
  it('keeps the opposite corner fixed, for any rotation and anchor', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const s = mk({ rotation: rotation || undefined });
        const b0 = nodeBox(s.components[0], s);
        const t = scaleAnchored(s, 'c', 2, fx, fy);
        const b1 = nodeBox(t.components[0], t);
        expect(b1.width).toBeCloseTo(2 * b0.width);
        expect(b1.x + fx * b1.width).toBeCloseTo(b0.x + fx * b0.width, 1);
        expect(b1.y + fy * b1.height).toBeCloseTo(b0.y + fy * b0.height, 1);
      }
    }
  });
  it('clamps, drops scale 1 and returns the same object when unchanged', () => {
    const s = mk();
    expect(scaleAnchored(s, 'c', 1, 0, 0)).toBe(s);
    expect(scaleAnchored(s, 'c', 9, 0, 0).components[0].scale).toBe(3);
    expect(scaleAnchored(scaleAnchored(s, 'c', 2, 0, 0), 'c', 1, 0, 0).components[0]).not.toHaveProperty('scale');
  });
  it('projects the pointer on the diagonal', () => {
    expect(cornerDragScale(1, 44, 44, 1, 1, 0, 0)).toBeCloseTo(1);
    expect(cornerDragScale(1, 44, 44, 1, 1, 44, 44)).toBeCloseTo(2);
    expect(cornerDragScale(1, 44, 44, -1, -1, -22, -22)).toBeCloseTo(1.5);
    expect(cornerDragScale(1, 44, 44, 1, 1, 10, 10, 0.25)).toBe(1.25);
    expect(cornerDragScale(1, 44, 44, 1, 1, -400, -400)).toBe(0.5);
  });
});
