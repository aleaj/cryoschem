/**
 * Vertical stretch for export: add `extra` canvas units of height to a setup by widening the empty horizontal gaps
 * between elements (and the stage bands around them). Elements whose boxes overlap vertically form one rigid band
 * and move together, so ports that were aligned stay aligned and vertical wires stay straight. x is never changed.
 * Pure: returns a new setup (the input is not changed). Layout only.
 */
import type { Setup } from '../model/types';
import { nodeBox } from './geometry';

export function stretchGaps(setup: Setup, extra: number): Setup {
  if (!(extra > 0) || !setup.components.length) return setup;
  const boxes = setup.components.map((c) => nodeBox(c, setup));
  const stageBottom = setup.stages.reduce((a, s) => a + s.height, 0);
  const top = Math.min(0, ...boxes.map((b) => b.y));
  const bottom = Math.max(stageBottom, ...boxes.map((b) => b.y + b.height));
  // Occupied intervals (merged), then the empty gaps between them inside [top, bottom].
  const iv = boxes.map((b) => [b.y, b.y + b.height] as [number, number]).sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of iv) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]);
  }
  const gaps: [number, number][] = [];
  let y = top;
  for (const [a, b] of merged) { if (a > y) gaps.push([y, a]); y = Math.max(y, b); }
  if (bottom > y) gaps.push([y, bottom]);
  const empty = gaps.reduce((s, [a, b]) => s + (b - a), 0);
  if (empty <= 0) return setup;
  const k = extra / empty;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  /** Shift of an old y: k × the empty length above it (rounded, so a rigid band gets one shift). */
  const shift = (v: number) => {
    let e = 0;
    for (const [a, b] of gaps) { if (v <= a) break; e += Math.min(v, b) - a; }
    return r1(k * e);
  };
  const map = (v: number) => v + shift(v);
  let acc = 0;
  const stages = setup.stages.map((s) => {
    const t0 = acc, t1 = acc + s.height;
    acc = t1;
    const h = map(t1) - map(t0);
    return { ...s, height: r1(h) };
  });
  return {
    ...setup,
    stages,
    components: setup.components.map((c) => ({ ...c, position: { x: c.position.x, y: r1(c.position.y + shift(c.position.y)) } })),
  };
}
