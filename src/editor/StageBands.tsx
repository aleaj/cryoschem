/**
 * Temperature-stage bands as a screen-space background layer (not React Flow nodes), so the canvas is unbounded
 * to the left, right and bottom: every band spans the full visible width at any pan / zoom, the last stage (MXC)
 * continues downward without end, and the top of the first stage (RT) is the top edge of the fridge.
 * Positions come from the stored stage heights (model/resolve.ts stageTop, same as stageAt / tidy / export).
 * Stage names stay visible while panning: they stick to the left edge of the view and, within their band,
 * to the top edge.
 */
import { useViewportStore } from '@xyflow/react';
import { memo } from 'react';
import type { Stage } from '../model/types';
import { useTheme, type Theme } from './theme';

/**
 * Band fill from warm (first stage) to cold (last stage): hue 35° → 212°, low saturation; light on the light theme,
 * dark (same hues) on the dark theme so light symbols and wires stay readable.
 */
export function bandFill(i: number, n: number, theme: Theme = 'light'): string {
  const t = n > 1 ? i / (n - 1) : 0;
  const hue = 35 + (212 - 35) * t;
  const sat = theme === 'dark' ? 22 - 4 * t : 55 - 10 * t;
  const light = theme === 'dark' ? 11 + 3 * t : 97 - 5 * t;
  return `hsl(${hue.toFixed(0)} ${sat.toFixed(0)}% ${light.toFixed(1)}%)`;
}

/** Height of the sticky label (px): two lines, or one line ("RT · 300 K") when the band is thin on screen. */
const LABEL_H = 38;
const LABEL_H1 = 20;

export const StageBands = memo(function StageBands({ stages }: { stages: Stage[] }) {
  const [, ty, k] = useViewportStore((s) => s.transform);
  const viewH = useViewportStore((s) => s.height);
  const { theme } = useTheme();
  let top = 0;
  const bands = stages.map((s, i) => {
    const y0 = ty + top * k;
    const last = i === stages.length - 1;
    const y1 = last ? Math.max(viewH, y0) + 1 : ty + (top + s.height) * k;
    top += s.height;
    return { s, i, y0, y1, last };
  });
  return (
    <div className="stage-layer" aria-hidden>
      {bands.map(({ s, i, y0, y1 }) => {
        if (y1 < 0 || y0 > viewH) return null;
        const bandH = y1 - y0;
        const compact = bandH < LABEL_H + 12;
        const h = compact ? LABEL_H1 : LABEL_H;
        const pad = compact ? Math.max(0, Math.min(6, (bandH - h) / 2)) : 8;
        const labelTop = Math.min(Math.max(y0 + pad, 8), y1 - h - (compact ? pad : 0));
        return (
          <div key={s.id} className={`stage-band${i === 0 ? ' first' : ''}`}
            style={{ top: y0, height: Math.max(0, y1 - y0), background: bandFill(i, stages.length, theme) }}>
            {bandH >= 14 && (
              <div className={compact ? 'stage-label compact' : 'stage-label'} style={{ top: labelTop - y0 }}>
                <div className="stage-name">{s.label}</div>
                {s.temperature && <div className="stage-temp">{s.temperature}</div>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
});
