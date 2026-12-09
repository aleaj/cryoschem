import { describe, expect, it } from 'vitest';
import { parseTouchstone, portsFromFilename } from './touchstone';
import { cascade2, flatTwoPort } from './network';
import { abs, cplx, dB } from './complex';

describe('touchstone', () => {
  it('parses a 2-port DB file with S11 S21 S12 S22 column order and MHz units', () => {
    const txt = `! test\n# MHz S DB R 50\n1000 -20 0 -3 10 -40 0 -25 0\n2000 -21 0 -6 20\n  -41 0 -26 0\n`;
    const n = parseTouchstone(txt, 2);
    expect(n.freqHz).toEqual([1e9, 2e9]);
    expect(dB(n.s[0][1][0])).toBeCloseTo(-3, 6);  // S21
    expect(dB(n.s[0][0][1])).toBeCloseTo(-40, 6); // S12
    expect(dB(n.s[1][1][1])).toBeCloseTo(-26, 6); // S22 (wrapped line)
  });
  it('parses RI 1-port', () => {
    const n = parseTouchstone('# GHz S RI R 50\n5 0.1 -0.2\n', 1);
    expect(n.s[0][0][0].re).toBeCloseTo(0.1);
    expect(n.s[0][0][0].im).toBeCloseTo(-0.2);
  });
  it('stops at 2-port noise block', () => {
    const n = parseTouchstone('# GHz S MA R 50\n4 0 0 1 0 0 0 0 0\n5 0 0 1 0 0 0 0 0\n4 1 0.1 0 50\n', 2);
    expect(n.freqHz.length).toBe(2);
  });
  it('reads port count from extension', () => {
    expect(portsFromFilename('hemt_SN12.S2P')).toBe(2);
    expect(portsFromFilename('x.txt')).toBeUndefined();
  });
});

describe('cascade', () => {
  it('matched attenuators add in dB', () => {
    const c = cascade2(flatTwoPort(-20, true), flatTwoPort(-10, true));
    expect(dB(c[1][0])).toBeCloseTo(-30, 9);
  });
  it('includes mismatch between reflecting elements', () => {
    const g = cplx(0.5);
    const thru = cplx(Math.sqrt(0.75));
    const a: any = [[g, thru], [thru, g]];
    const c = cascade2(a, a);
    // |S21| = 0.75 / |1 − 0.25|
    expect(abs(c[1][0])).toBeCloseTo(0.75 / 0.75, 9);
  });
});
