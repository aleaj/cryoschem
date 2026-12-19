/**
 * Padding for "fit all elements in view": room on the left for the sticky stage labels (editor/StageBands.tsx), which
 * stay at the left edge of the view at any zoom, and on the right for the element text next to the symbols.
 * A phone keeps the label room but only a small right margin, so the drawing gets most of the narrow screen.
 */
import type { Stage } from '../model/types';
import { textWidth } from '../render/text';

/**
 * Width (px) the stage labels take from the left edge of the canvas: 12 px inset, 3 px border, 8 + 9 px padding
 * (.stage-label) around the widest label, as two lines (name 14 px, temperature) or one line (thin band: name 12.5 px,
 * 6 px gap, temperature). Text is estimated from Helvetica widths, +10 % for the bold UI font.
 */
export function stageLabelRoom(stages: Stage[]): number {
  let w = 0;
  for (const s of stages) {
    const temp = s.temperature ? textWidth(s.temperature, 10.5) * 1.05 : 0;
    const twoLines = Math.max(textWidth(s.label, 14) * 1.1, temp);
    const oneLine = textWidth(s.label, 12.5) * 1.1 + (temp ? 6 + temp : 0);
    w = Math.max(w, twoLines, oneLine);
  }
  return Math.ceil(12 + 3 + 17 + w);
}

/**
 * React Flow fitView padding. On a computer the left side keeps at least the earlier 150 px. `sheet`: on a phone the
 * details sheet opens over the lower part of the canvas (at most 58 %, .app.compact .sheet), so fit above it.
 */
export function fitPadding(stages: Stage[], compact: boolean, sheet = false) {
  const left = stageLabelRoom(stages) + 10;
  return compact
    ? { top: '24px', bottom: sheet ? '60%' : '56px', left: `${left}px`, right: '24px' } as const
    : { top: '36px', bottom: '48px', left: `${Math.max(150, left)}px`, right: '140px' } as const;
}
