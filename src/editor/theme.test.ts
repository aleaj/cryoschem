import { describe, expect, it } from 'vitest';
import { isThemePref, nextThemePref, resolveTheme } from './theme';
import { PLOT, toLightColor, traceColor } from './plotColors';

describe('theme', () => {
  it('cycles light → dark → system → light', () => {
    expect(nextThemePref('light')).toBe('dark');
    expect(nextThemePref('dark')).toBe('system');
    expect(nextThemePref('system')).toBe('light');
  });
  it('resolves "system" from the system setting', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
  it('accepts only the three settings', () => {
    expect(['light', 'dark', 'system', 'auto', null, undefined].map(isThemePref)).toEqual([true, true, true, false, false, false]);
  });
});

describe('plot colours', () => {
  it('keeps trace colours on light and lightens them on dark', () => {
    expect(traceColor('#2563eb', 'light')).toBe('#2563eb');
    expect(traceColor('#2563EB', 'dark')).toBe('#60a5fa');
    expect(traceColor('#123456', 'dark')).toBe('#123456');
  });
  it('maps every dark plot colour back to its light colour (copied plots are light)', () => {
    for (const k of Object.keys(PLOT.dark) as (keyof typeof PLOT.dark)[]) expect(toLightColor(PLOT.dark[k])).toBe(PLOT.light[k]);
    for (const c of ['#2563eb', '#dc2626', '#059669', '#9333ea', '#d97706', '#0891b2', '#7c3aed', '#94a3b8']) {
      expect(toLightColor(traceColor(c, 'dark'))).toBe(c);
    }
    expect(toLightColor('none')).toBe('none');
  });
});
