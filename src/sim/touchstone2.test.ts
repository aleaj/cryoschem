// Touchstone 2.0 / 2.1 parsing. All files are small, hand-written and synthetic (no device data).
import { describe, expect, it } from 'vitest';
import { type Complex, cplx } from './complex';
import { isTouchstone2, parseTouchstone, renormalise, RENORM_Z0, touchstone2Ports, touchstonePorts } from './touchstone';

const close = (a: Complex, b: Complex, d = 9) => {
  expect(a.re).toBeCloseTo(b.re, d);
  expect(a.im).toBeCloseTo(b.im, d);
};
const closeM = (a: Complex[][], b: Complex[][], d = 9) => a.forEach((row, i) => row.forEach((v, j) => close(v, b[i][j], d)));

/** v2 header + body; `kw` = extra keyword lines before [Network Data]. */
const v2 = (ports: number, kw: string[], data: string[], opt = '# GHz S RI R 50', tail = '[End]') =>
  ['! synthetic test file', '[Version] 2.1', opt, `[Number of Ports] ${ports}`, ...kw, '[Network Data]', ...data, tail, ''].join('\n');

// 2-port, RI: S11 = 0.1+0.2j, S21 = 0.5−0.1j, S12 = 0.01+0.02j, S22 = 0.3.
const S11 = '0.1 0.2', S21 = '0.5 -0.1', S12 = '0.01 0.02', S22 = '0.3 0';
const TWO_21_12 = v2(2, ['[Two-Port Data Order] 21_12', '[Number of Frequencies] 2'], [`4 ${S11} ${S21} ${S12} ${S22}`, `5 ${S11} ${S21} ${S12} ${S22}`]);
const TWO_12_21 = v2(2, ['[Two-Port Data Order] 12_21', '[Number of Frequencies] 2'], [`4 ${S11} ${S12} ${S21} ${S22}`, `5 ${S11} ${S12} ${S21} ${S22}`]);

describe('Touchstone 2: detection and port count', () => {
  it('recognises [Version] as the first non-comment line, in any case', () => {
    expect(isTouchstone2(TWO_21_12)).toBe(true);
    expect(isTouchstone2('! c\n\n[VERSION] 2.0\n')).toBe(true);
    expect(isTouchstone2('# GHz S RI R 50\n4 0 0\n')).toBe(false);
    expect(isTouchstone2('export const x = 1;\n')).toBe(false);
    expect(touchstone2Ports(TWO_21_12)).toBe(2);
    expect(touchstonePorts('amp.ts', TWO_21_12)).toBe(2);
    expect(touchstonePorts('amp.s3p', '# GHz S RI\n')).toBe(3);
    expect(touchstonePorts('amp.ts', '# GHz S RI\n')).toBeUndefined();
  });
});

describe('Touchstone 2: network data', () => {
  it('reads 2-port data in 21_12 and 12_21 order to the same network as version 1', () => {
    const a = parseTouchstone(TWO_21_12), b = parseTouchstone(TWO_12_21);
    const v1 = parseTouchstone(`# GHz S RI R 50\n4 ${S11} ${S21} ${S12} ${S22}\n5 ${S11} ${S21} ${S12} ${S22}\n`, 2);
    expect(a).toEqual(v1);
    expect(b).toEqual(v1);
    close(a.s[0][1][0], cplx(0.5, -0.1)); // S21
    close(a.s[0][0][1], cplx(0.01, 0.02)); // S12
    expect(a.freqHz).toEqual([4e9, 5e9]);
    expect(a.z0).toBe(50);
  });

  it('reads a symmetric 3-port as Full, Upper and Lower to the same matrix', () => {
    // a b c / b d e / c e f, MA format.
    const [a, b, c, d, e, f] = ['0.1 10', '0.5 -20', '0.2 30', '0.15 40', '0.45 -50', '0.05 60'];
    const full = v2(3, ['[Number of Frequencies] 1', '[Matrix Format] Full'], [`2 ${a} ${b} ${c}`, `${b} ${d} ${e}`, `${c} ${e} ${f}`], '# GHz S MA R 50');
    const upper = v2(3, ['[Number of Frequencies] 1', '[Matrix Format] Upper'], [`2 ${a} ${b} ${c}`, `${d} ${e}`, f], '# GHz S MA R 50');
    const lower = v2(3, ['[Number of Frequencies] 1', '[matrix format] lower'], [`2 ${a}`, `${b} ${d}`, `${c} ${e} ${f}`], '# GHz S MA R 50');
    const nf = parseTouchstone(full), nu = parseTouchstone(upper), nl = parseTouchstone(lower);
    closeM(nu.s[0], nf.s[0]);
    closeM(nl.s[0], nf.s[0]);
    expect(nf.s[0][1][2].re).toBeCloseTo(0.45 * Math.cos((-50 * Math.PI) / 180), 12); // S23 = e
    expect(nf.s[0][2][1]).toEqual(nf.s[0][1][2]);
  });

  it('reads 2-port Lower / Upper data as 11, 21, 22', () => {
    const t = v2(2, ['[Two-Port Data Order] 12_21', '[Number of Frequencies] 1', '[Matrix Format] Upper'], [`4 ${S11} ${S21} ${S22}`]);
    const n = parseTouchstone(t);
    close(n.s[0][1][0], cplx(0.5, -0.1));
    close(n.s[0][0][1], cplx(0.5, -0.1));
    close(n.s[0][1][1], cplx(0.3, 0));
  });

  it('allows a frequency point wrapped over any number of lines, comments and case-insensitive keywords', () => {
    const t = [
      '! header comment', '[version] 2.0', '# mhz s db r 50 ! option line', '[NUMBER OF PORTS] 2',
      '[two-port data order] 21_12 ! S11 S21 S12 S22', '[Number of Frequencies] 2', '[Network Data]',
      '1000 -20 0', '  -3 10', '! a comment between wrapped lines', '  -40 0 -25 0',
      '2000 -21 0 -6 20 -41 0 -26 0 ! one line', '[End]', '! trailing comment', '',
    ].join('\r\n');
    const n = parseTouchstone(t);
    expect(n.freqHz).toEqual([1e9, 2e9]);
    expect(20 * Math.log10(Math.hypot(n.s[0][1][0].re, n.s[0][1][0].im))).toBeCloseTo(-3, 9);
    expect(20 * Math.log10(Math.hypot(n.s[1][1][1].re, n.s[1][1][1].im))).toBeCloseTo(-26, 9);
  });

  it('reads a 4-port with one matrix row per line', () => {
    const row = (k: number) => Array.from({ length: 4 }, (_, j) => `${(k * 4 + j) / 100} 0`).join(' ');
    const t = v2(4, ['[Number of Frequencies] 2'], [`1 ${row(0)}`, row(1), row(2), row(3), `2 ${row(0)}`, row(1), row(2), row(3)]);
    const n = parseTouchstone(t);
    expect(n.nPorts).toBe(4);
    expect(n.s[1][2][3].re).toBeCloseTo(0.11, 12); // row 3, column 4 = value 11
  });

  it('skips [Begin Information] … [End Information] and ignores later option lines', () => {
    const t = v2(1, ['[Begin Information]', '[Some Future Keyword] 1 2 3', 'free text 1 2', '[End Information]', '[Number of Frequencies] 1', '# MHz S DB R 75'], ['5 0.1 0.2']);
    const n = parseTouchstone(t);
    expect(n.freqHz).toEqual([5e9]);
    expect(n.z0).toBe(50);
  });

  it('checks a given port count against [Number of Ports]', () => {
    expect(parseTouchstone(TWO_21_12, 2).nPorts).toBe(2);
    expect(() => parseTouchstone(TWO_21_12, 3)).toThrow(/Line 4: \[Number of Ports\] is 2, but 3 ports were expected/);
  });
});

describe('Touchstone 2: [Reference]', () => {
  it('uses equal per-port references as z0 (also over several lines)', () => {
    const t = v2(2, ['[Two-Port Data Order] 21_12', '[Reference]', '75', '75.0', '[Number of Frequencies] 1'], [`4 ${S11} ${S21} ${S12} ${S22}`]);
    const n = parseTouchstone(t);
    expect(n.z0).toBe(75);
    expect(n.portRefs).toBeUndefined();
    close(n.s[0][0][0], cplx(0.1, 0.2), 12);
  });

  it('overrides the option-line R', () => {
    const t = v2(1, ['[Reference] 25', '[Number of Frequencies] 1'], ['4 0.1 0'], '# GHz S RI R 100');
    expect(parseTouchstone(t).z0).toBe(25);
  });

  it('renormalises unequal references to 50 Ω (series resistor, 50 Ω / 25 Ω ports)', () => {
    // Series impedance Z between port 1 (R1) and port 2 (R2): S11 = (Z + R2 − R1)/(Z + R1 + R2),
    // S22 = (Z + R1 − R2)/(Z + R1 + R2), S21 = S12 = 2√(R1 R2)/(Z + R1 + R2).
    const Z = 30, R1 = 50, R2 = 25, D = Z + R1 + R2;
    const s11 = (Z + R2 - R1) / D, s22 = (Z + R1 - R2) / D, s21 = (2 * Math.sqrt(R1 * R2)) / D;
    const t = v2(2, ['[Two-Port Data Order] 12_21', '[Number of Frequencies] 1', `[Reference] ${R1}`, `${R2}`], [`4 ${s11} 0 ${s21} 0 ${s21} 0 ${s22} 0`]);
    const n = parseTouchstone(t);
    expect(n.z0).toBe(RENORM_Z0);
    expect(n.portRefs).toEqual([50, 25]);
    // At 50 Ω on both ports: S11 = S22 = Z/(Z + 100), S21 = 100/(Z + 100).
    closeM(n.s[0], [[cplx(Z / (Z + 100)), cplx(100 / (Z + 100))], [cplx(100 / (Z + 100)), cplx(Z / (Z + 100))]], 12);
  });

  it('renormalisation composes (3-port, non-reciprocal) and is the identity for equal references', () => {
    const S = [
      [cplx(0.1, 0.2), cplx(0.05, -0.3), cplx(0.2, 0.1)],
      [cplx(0.7, 0.1), cplx(-0.2, 0.05), cplx(0.01, 0)],
      [cplx(0.03, 0.02), cplx(0.4, -0.4), cplx(0.3, -0.1)],
    ];
    closeM(renormalise(S, [50, 50, 50], 50), S, 12);
    const direct = renormalise(S, [25, 75, 10], 50);
    const twoStep = renormalise(renormalise(S, [25, 75, 10], 30), [30, 30, 30], 50);
    closeM(direct, twoStep, 12);
  });
});

describe('Touchstone 2: noise data', () => {
  it('reads [Noise Data] (frequency unit from the option line, Γopt magnitude/angle, Rn in Ω)', () => {
    const t = v2(2, ['[Two-Port Data Order] 21_12', '[Number of Frequencies] 2', '[Number of Noise Frequencies] 2'],
      [`4000 ${S11} ${S21} ${S12} ${S22}`, `5000 ${S11} ${S21} ${S12} ${S22}`, '[Noise Data]', '4000 0.7 0.5 90 19', '6000 0.9 0.4 -30 20'], '# MHz S RI R 50');
    const n = parseTouchstone(t);
    expect(n.freqHz).toEqual([4e9, 5e9]);
    expect(n.noise).toHaveLength(2);
    expect(n.noise![0].freqHz).toBe(4e9);
    expect(n.noise![0].nfMinDb).toBe(0.7);
    close(n.noise![0].gammaOpt, cplx(0, 0.5), 12);
    expect(n.noise![1].rnOhm).toBe(20);
  });
});

describe('Touchstone 2: errors', () => {
  const err = (t: string) => { try { parseTouchstone(t); } catch (e) { return (e as Error).message; } return 'no error'; };
  const one = (kw: string[], data: string[], opt?: string, tail?: string) => err(v2(1, kw, data, opt, tail));
  const two = (kw: string[], data: string[]) => err(v2(2, kw, data));

  it('reports a wrong number of values per frequency with the line number', () => {
    // Lines: 1 comment, 2 [Version], 3 option, 4 ports, 5 order, 6 count, 7 [Network Data], 8 first point.
    expect(two(['[Two-Port Data Order] 21_12', '[Number of Frequencies] 2'], [`4 ${S11} ${S21} ${S12} 0.3`, `5 ${S11} ${S21} ${S12} ${S22}`]))
      .toBe('Line 8: expected 9 numbers per frequency for a 2-port in RI format, found 8');
    expect(two(['[Two-Port Data Order] 21_12', '[Number of Frequencies] 1'], [`4 ${S11} ${S21} ${S12} ${S22} 1 2`]))
      .toBe('Line 8: expected 9 numbers per frequency for a 2-port in RI format, found 11');
    expect(two(['[Two-Port Data Order] 21_12', '[Number of Frequencies] 1'], [`4 ${S11} ${S21} ${S12}`]))
      .toBe('Line 8: expected 9 numbers per frequency for a 2-port in RI format, found 7 before [End]');
    expect(err(v2(3, ['[Number of Frequencies] 1', '[Matrix Format] Lower'], ['1 0 0', '0 0 0 0 0', '0 0 0 0 0 0'])))
      .toMatch(/^Line 8: expected 13 numbers per frequency for a 3-port in RI format \(Lower matrix\); the frequency point starting here ends in the middle of line 10/);
    expect(one(['[Number of Frequencies] 1'], ['4 0.1 abc'])).toBe('Line 7: "abc" is not a number');
  });

  it('checks counts against [Number of Frequencies] and the frequency order', () => {
    expect(one(['[Number of Frequencies] 3'], ['4 0 0', '5 0 0'])).toBe('Line 5: [Number of Frequencies] is 3, but [Network Data] has 2 frequency points');
    expect(one(['[Number of Frequencies] 2'], ['5 0 0', '4 0 0'])).toBe('Line 8: frequencies must increase: 4 follows 5');
    expect(one([], ['4 0 0'])).toMatch(/\[Number of Frequencies\] is required/);
  });

  it('requires [Two-Port Data Order] for 2 ports only, with a valid value', () => {
    expect(two(['[Number of Frequencies] 1'], [`4 ${S11} ${S21} ${S12} ${S22}`])).toMatch(/^Line 6: a 2-port file needs \[Two-Port Data Order\]/);
    expect(two(['[Two-Port Data Order] 1221', '[Number of Frequencies] 1'], [])).toBe('Line 5: [Two-Port Data Order] must be 12_21 or 21_12, found "1221"');
    expect(one(['[Two-Port Data Order] 12_21'], [])).toMatch(/only allowed in 2-port files/);
  });

  it('checks [Reference]', () => {
    expect(two(['[Two-Port Data Order] 12_21', '[Number of Frequencies] 1', '[Reference] 50'], [`4 ${S11} ${S21} ${S12} ${S22}`]))
      .toBe('Line 7: [Reference] has 1 value; a 2-port file needs 2 (one resistance per port)');
    expect(one(['[Reference] 0', '[Number of Frequencies] 1'], ['4 0 0'])).toMatch(/^Line 5: \[Reference\] value "0" is not a positive resistance/);
    expect(one(['[Reference] 50+5j', '[Number of Frequencies] 1'], ['4 0 0'])).toMatch(/complex references are not part/);
  });

  it('rejects mixed-mode data, other parameters, unknown or repeated keywords and other versions', () => {
    expect(one(['[Mixed-Mode Order] S1'], [])).toMatch(/^Line 5: \[Mixed-Mode Order\]: mixed-mode .* not supported/);
    expect(one(['[Number of Frequencies] 1'], ['4 0 0'], '# GHz Z RI')).toBe('Only S-parameter files are supported (got Z)');
    expect(one(['[Frobnicate] 1'], [])).toBe('Line 5: unknown keyword [Frobnicate] (not part of Touchstone 2.0 / 2.1)');
    expect(one(['[Number of Frequencies] 1', '[Number of Frequencies] 1'], [])).toBe('Line 6: [Number of Frequencies] appears twice (first on line 5)');
    expect(err('[Version] 3.0\n# GHz S RI\n')).toBe('Line 1: [Version] 3.0: only Touchstone 2.0 and 2.1 are supported');
    expect(err('[Version] 2.1\n[Number of Ports] 1\n')).toMatch(/^Line 2: the option line .* must come before \[Number of Ports\]/);
  });

  it('requires [End] and nothing but comments after it', () => {
    expect(one(['[Number of Frequencies] 1'], ['4 0 0'], undefined, '')).toMatch(/No \[End\] line/);
    expect(one(['[Number of Frequencies] 1'], ['4 0 0'], undefined, '[End]\n5 0 0')).toBe('Line 9: text after [End] (line 8): only comments may follow [End]');
  });

  it('checks noise data', () => {
    const base = ['[Two-Port Data Order] 21_12', '[Number of Frequencies] 1'];
    const pt = `4 ${S11} ${S21} ${S12} ${S22}`;
    expect(two([...base, '[Number of Noise Frequencies] 1'], [pt, '[Noise Data]', '4 0.7 0.5 90']))
      .toBe('Line 11: expected 5 numbers per noise frequency (frequency, NFmin in dB, |Γopt|, angle of Γopt in degrees, Rn in Ω), found 4');
    expect(two(base, [pt, '[Noise Data]', '4 0.7 0.5 90 19'])).toMatch(/\[Noise Data\] needs \[Number of Noise Frequencies\]/);
    expect(two([...base, '[Number of Noise Frequencies] 1'], [pt])).toMatch(/there is no \[Noise Data\]/);
    expect(two([...base, '[Number of Noise Frequencies] 2'], [pt, '[Noise Data]', '4 0.7 0.5 90 19']))
      .toMatch(/\[Number of Noise Frequencies\] is 2, but \[Noise Data\] has 1 line$/);
    expect(err(v2(1, ['[Number of Frequencies] 1', '[Number of Noise Frequencies] 1'], ['4 0 0', '[Noise Data]', '4 0.7 0.5 90 19'])))
      .toMatch(/\[Noise Data\] is only allowed in 2-port files/);
  });

  it('rejects keywords in a file that does not start with [Version]', () => {
    expect(() => parseTouchstone('# GHz S RI R 50\n[Number of Ports] 1\n4 0 0\n', 1)).toThrow(/^Line 2: keyword \[Number in a file that does not start with \[Version\]/);
    expect(() => parseTouchstone('# GHz S RI R 50\n4 0 0\n')).toThrow(/number of ports comes from the file name/);
  });
});
