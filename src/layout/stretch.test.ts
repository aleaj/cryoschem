import { describe, expect, it } from 'vitest';
import { cooldown18 } from '../examples/cooldown18';
import { renderSetupSvg } from '../render/exportSvg';
import { portPosition } from './geometry';
import type { PortRef, Setup } from '../model/types';
const pp = (s: Setup, r: PortRef) => { const c = s.components.find((x) => x.id === r.component); return c && portPosition(c, r.port, s); };
import { stretchGaps } from './stretch';

const total = (s: typeof cooldown18) => s.stages.reduce((a, x) => a + x.height, 0);

describe('stretchGaps (fill the page height)', () => {
  it('adds the requested height, keeps x and the order of elements', () => {
    const s = stretchGaps(cooldown18, 300);
    expect(total(s)).toBeCloseTo(total(cooldown18) + 300, -1);
    s.components.forEach((c, i) => {
      const o = cooldown18.components[i];
      expect(c.position.x).toBe(o.position.x);
      expect(c.position.y).toBeGreaterThanOrEqual(o.position.y);
    });
    expect(stretchGaps(cooldown18, 0)).toBe(cooldown18);
  });

  it('keeps aligned ports aligned (horizontal wires stay horizontal)', () => {
    const s = stretchGaps(cooldown18, 400);
    for (const w of cooldown18.connections) {
      const a0 = pp(cooldown18, w.from), b0 = pp(cooldown18, w.to);
      if (!a0 || !b0 || Math.abs(a0.y - b0.y) > 0.05) continue;
      const a1 = pp(s, w.from)!, b1 = pp(s, w.to)!;
      expect(Math.abs(a1.y - b1.y)).toBeLessThan(0.11);
    }
  });

  it('keeps the export text size and is on by default', () => {
    const on = renderSetupSvg(cooldown18, { preset: 'detailed', paper: 'A3', orientation: 'landscape' });
    const off = renderSetupSvg(cooldown18, { preset: 'detailed', paper: 'A3', orientation: 'landscape', fillHeight: false });
    expect(on.textPt).toBeCloseTo(off.textPt, 6);
    expect(on.svg).not.toBe(off.svg);
  });
});
