import { describe, expect, it } from 'vitest';
import { exampleSetup } from '../examples/example';
import { fitPadding, stageLabelRoom } from './fitPadding';

const px = (s: string) => Number(s.replace('px', ''));

describe('fitPadding', () => {
  it('a computer keeps the 150 px label room and 140 px for element text', () => {
    expect(fitPadding(exampleSetup.stages, false)).toEqual({ top: '36px', bottom: '48px', left: '150px', right: '140px' });
  });

  it('a phone (390 px wide) leaves most of the width to the drawing, without hiding it under the stage labels', () => {
    const p = fitPadding(exampleSetup.stages, true);
    const left = px(p.left), right = px(p.right);
    expect(left).toBeGreaterThanOrEqual(stageLabelRoom(exampleSetup.stages));
    expect(390 - left - right).toBeGreaterThan(220);
  });

  it('long stage names get more room on a computer too', () => {
    const stages = [{ id: 'MXC', label: 'Mixing chamber plate', temperature: '~10 mK', height: 100 }];
    expect(px(fitPadding(stages, false).left)).toBeGreaterThan(150);
    expect(stageLabelRoom(stages)).toBeGreaterThan(stageLabelRoom(exampleSetup.stages));
  });
});
