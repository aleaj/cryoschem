/**
 * Cable labels once per run. Consecutive wires with the same cable label through one element (e.g. the segments of a
 * DC loom from RT through the thermal anchors to the base, or one coax type through a chain of attenuators) repeat the
 * same text on every segment. Only the top-most segment of such a run keeps its label: a wire is "repeated" when a
 * wire with the same label meets it at a pass-through element and lies higher (warmer stage, then smaller y, then id).
 * Pass-through: exactly two wires of that label end on the element, one coming from above it and one leaving below.
 * At fan-outs (a VNA or switch feeding several lines, a sample chip fed by several) every wire keeps its label.
 * Used by the canvas and the exporter, so both draw the same labels.
 */
import type { Connection, Setup } from './types';

/** "Cable name · 1.2 m", "1.2 m" (length only), or undefined (no cable set). */
export function cableLabelText(c: Connection, s: Setup): string | undefined {
  const cab = s.cables.find((x) => x.id === c.cable?.part);
  const len = c.cable?.lengthM;
  if (!cab) return len ? `${len} m` : undefined;
  return cab.name + (len ? ` · ${len} m` : '');
}

/** Ids of wires whose cable label repeats the label of the segment above them (not drawn). */
export function repeatedCableLabels(s: Setup): Set<string> {
  const stageIdx = new Map(s.stages.map((st, i) => [st.id, i]));
  const comp = new Map(s.components.map((c) => [c.id, c]));
  const label = new Map<string, string>();
  const rank = new Map<string, [number, number, string]>();
  const at = new Map<string, string[]>();
  for (const w of s.connections) {
    const t = cableLabelText(w, s);
    if (!t) continue;
    label.set(w.id, t);
    const ends = [comp.get(w.from.component), comp.get(w.to.component)];
    rank.set(w.id, [
      Math.min(...ends.map((c) => (c ? stageIdx.get(c.stage) ?? Infinity : Infinity))),
      Math.min(...ends.map((c) => c?.position?.y ?? Infinity)),
      w.id,
    ]);
    for (const e of [w.from.component, w.to.component]) (at.get(e) ?? at.set(e, []).get(e)!).push(w.id);
  }
  const higher = (a: string, b: string) => {
    const [p, q] = [rank.get(a)!, rank.get(b)!];
    return p[0] !== q[0] ? p[0] < q[0] : p[1] !== q[1] ? p[1] < q[1] : p[2] < q[2];
  };
  const byId = new Map(s.connections.map((w) => [w.id, w]));
  /** Height of an element: stage index, then y (smaller = higher). */
  const level = (id: string): [number, number] => { const c = comp.get(id); return [c ? stageIdx.get(c.stage) ?? Infinity : Infinity, c?.position?.y ?? 0]; };
  const out = new Set<string>();
  for (const [id, t] of label) {
    const w = byId.get(id)!;
    const ends = w.from.component === w.to.component ? [w.from.component] : [w.from.component, w.to.component];
    const through = (e: string) => {
      const same = (at.get(e) ?? []).filter((o) => label.get(o) === t);
      if (same.length !== 2 || !same.some((o) => o !== id && higher(o, id))) return false;
      // The far ends of the two wires: one above the element, one below.
      const here = level(e);
      const far = same.map((o) => { const x = byId.get(o)!; return level(x.from.component === e ? x.to.component : x.from.component); });
      const cmp = (a: [number, number], b: [number, number]) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]);
      return cmp(far[0], here) * cmp(far[1], here) < 0;
    };
    if (ends.some(through)) out.add(id);
  }
  return out;
}
