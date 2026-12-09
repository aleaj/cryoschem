/**
 * Text measurement without a DOM: advance widths of Helvetica (Adobe AFM, units of 1/1000 em).
 * Arial and Arimo/Liberation Sans (the font embedded in the PDF) are metric-compatible with Helvetica,
 * so these widths hold for every font in the export's font-family list. Kerning is ignored.
 */

/** Widths for U+0020 … U+007E. */
const ASCII = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space … /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 0 … ?
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // @ … O
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // P … _
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // ` … o
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // p … ~
];

/** Non-ASCII characters used in labels (Helvetica / Arial widths). */
const EXTRA: Record<string, number> = {
  ' ': 278, 'µ': 556, '°': 400, '±': 584, '·': 278, '×': 584, '÷': 584, 'Ω': 768, 'Δ': 668, 'α': 578,
  'β': 575, 'λ': 500, 'π': 693, '–': 556, '—': 1000, '−': 584, '‘': 222, '’': 222, '“': 333, '”': 333,
  '…': 1000, '≈': 584, '≤': 584, '≥': 584, '→': 1000, '←': 1000, '↑': 500, '↓': 500, '⅜': 834, '½': 834,
  '¹': 333, '²': 333, '³': 333, 'é': 556, 'è': 556, 'ö': 556, 'ü': 556, 'ä': 556, 'Ö': 778, 'Ü': 722, 'Ä': 667,
};

/** Width of one character in em. Unknown characters: digit width (0.556 em), wide scripts 1 em. */
export function charWidthEm(ch: string): number {
  const c = ch.codePointAt(0) ?? 32;
  if (c >= 32 && c <= 126) return ASCII[c - 32] / 1000;
  const w = EXTRA[ch];
  if (w !== undefined) return w / 1000;
  return c >= 0x2e80 ? 1 : 0.556;
}

/** Advance width of `text` at font size `size` (same unit as the result). */
export function textWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += charWidthEm(ch);
  return em * size;
}

/**
 * Greedy word wrap to `maxWidth`. A single word longer than the width is broken by characters
 * (unless `breakWords` is false: then it stays on a line of its own).
 * Explicit "\n" starts a new line.
 */
export function wrapText(text: string, size: number, maxWidth: number, breakWords = true): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const w of words) {
      const cand = line ? `${line} ${w}` : w;
      if (textWidth(cand, size) <= maxWidth) { line = cand; continue; }
      if (line) out.push(line);
      if (!breakWords || textWidth(w, size) <= maxWidth) { line = w; continue; }
      // break an over-long word
      let piece = '';
      for (const ch of w) {
        if (piece && textWidth(piece + ch, size) > maxWidth) { out.push(piece); piece = ''; }
        piece += ch;
      }
      line = piece;
    }
    if (line) out.push(line);
  }
  return out;
}
