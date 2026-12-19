/**
 * Plot colours per theme. Trace colours are chosen for a white background; on the dark theme each is replaced by a
 * lighter colour of the same hue. Copied plots are always light (`toLightPlot`), like every other export.
 */
import type { Theme } from './theme';

type Frame = { bg: string; grid: string; text: string; frame: string; cursor: string; sel: string };
export const PLOT: Record<Theme, Frame> = {
  light: { bg: '#ffffff', grid: '#e2e8f0', text: '#475569', frame: '#cbd5e1', cursor: '#94a3b8', sel: '#2563eb' },
  dark: { bg: '#151b23', grid: '#29323e', text: '#a8b3c2', frame: '#3a4553', cursor: '#7b889b', sel: '#60a5fa' },
};

const DARK_TRACE: Record<string, string> = {
  '#2563eb': '#60a5fa', '#dc2626': '#f87171', '#059669': '#34d399', '#9333ea': '#c084fc', '#d97706': '#fbbf24',
  '#0891b2': '#22d3ee', '#7c3aed': '#a78bfa', '#94a3b8': '#8b98ab',
};

/** Colour of a trace on the given theme (unknown colours are kept). */
export const traceColor = (c: string, theme: Theme) => (theme === 'dark' ? DARK_TRACE[c.toLowerCase()] ?? c : c);

/** Dark-theme colour → its light equivalent, for the frame and the traces. */
const TO_LIGHT = new Map<string, string>([
  ...(Object.keys(PLOT.light) as (keyof Frame)[]).map((k): [string, string] => [PLOT.dark[k], PLOT.light[k]]),
  ...Object.entries(DARK_TRACE).map(([l, d]): [string, string] => [d, l]),
]);

/** Light-theme equivalent of a colour used on the dark theme (other colours are returned unchanged). */
export const toLightColor = (c: string) => TO_LIGHT.get(c.toLowerCase()) ?? c;

/** Recolour a cloned plot SVG drawn on the dark theme to the light theme (fill / stroke attributes). */
export function toLightPlot(svg: Element) {
  for (const el of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    for (const a of ['fill', 'stroke']) {
      const v = el.getAttribute(a);
      if (v) el.setAttribute(a, toLightColor(v));
    }
  }
}
