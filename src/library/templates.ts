/**
 * Templates that insert a group of elements into a setup (pure: Setup → Setup).
 */
import { nodeWidth } from '../layout/geometry';
import { stageTop } from '../model/resolve';
import type { CablePart, Connection, Instance, Line, Setup } from '../model/types';
import { uniqueId } from './registry';

const NODE = 44;          // height of every DC-loom element (and width of all but the breakout); positions are top-left corners
const PITCH = 185;        // column pitch (as in the the example setup example), widened for wide breakouts
const LABEL_ROOM = 130;   // text label right of a box (tidy reserves 120) plus a gap
const BREAKOUT_GAP = 90;  // breakout below the last stage's anchor
const FIRST_COL_X = 80;   // column centre used when the setup has no components

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '') || 'x';

/**
 * Insert twisted-pair DC looms (default 2 looms × 12 pairs). Per loom: a new Line (role 'dc', label "DC n"),
 * a breakout box in the first stage (mounted flipped: loom at the bottom, one pin per wire on top, for the RT
 * instruments), a thermal anchor in every following stage and a breakout in the last stage below its anchor
 * (loom on top, pins at the bottom, for the devices), chained by connections that share one twisted-pair CablePart
 * (created once per pair count, reused if present). Cable material and vendor are left unset: they are not known.
 * (The dcconnector type, a plain feedthrough, is still available for setups that want it.)
 *
 * Each loom gets its own column to the right of all existing components; `x` overrides the centre x of the
 * first loom column. Columns are 185 apart, more when the breakout (one port per wire, see dcbreakout) is
 * wider than 185 minus its label. Returns the new setup and the ids of the added components.
 */
export function insertDcLooms(setup: Setup, opts: { looms?: number; pairs?: number; x?: number } = {}): { setup: Setup; added: string[] } {
  const looms = Math.max(0, Math.round(opts.looms ?? 2));
  const pairs = Math.max(1, Math.round(opts.pairs ?? 12));
  const stages = setup.stages;
  if (!stages.length) throw new Error('Cannot insert DC looms: the setup has no temperature stages.');

  const compIds = new Set(setup.components.map((c) => c.id));
  const connIds = new Set(setup.connections.map((c) => c.id));
  const lineIds = new Set(setup.lines.map((l) => l.id));
  const lineLabels = new Set(setup.lines.map((l) => l.label));

  // One shared cable part per pair count.
  const cables = [...setup.cables];
  let cable = cables.filter((c) => c.kind === 'twisted-pair' && c.pairs === pairs).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  if (!cable && looms > 0) {
    const id = uniqueId(`twisted-pair-${pairs}`, (x) => cables.some((c) => c.id === x));
    cable = { id, name: `Twisted-pair loom, ${pairs} pairs`, kind: 'twisted-pair', pairs } satisfies CablePart;
    cables.push(cable);
  }

  // The breakout has one pin per wire on one side, so it is wider than the other loom elements
  // ((2 · pairs + 1) · 12): widen the column pitch so a breakout and its label clear the next column.
  const widthOf = (type: string) => nodeWidth({ id: '', type, stage: '', position: { x: 0, y: 0 }, params: { pairs } }, setup);
  const bw = widthOf('dcbreakout');
  const pitch = Math.max(PITCH, Math.ceil((bw + LABEL_ROOM) / 5) * 5);

  const rightmost = setup.components.length ? Math.max(...setup.components.map((c) => c.position.x + nodeWidth(c, setup) / 2)) : undefined;
  const rightEdge = setup.components.length ? Math.max(...setup.components.map((c) => c.position.x + nodeWidth(c, setup))) : undefined;
  const firstX = opts.x ?? (rightmost === undefined ? FIRST_COL_X
    : Math.max(rightmost + PITCH, Math.ceil((rightEdge! + LABEL_ROOM + bw / 2) / 5) * 5));

  const lines: Line[] = [...setup.lines];
  const components: Instance[] = [...setup.components];
  const connections: Connection[] = [...setup.connections];
  const added: string[] = [];

  let labelN = 1;
  for (let k = 0; k < looms; k++) {
    while (lineLabels.has(`DC ${labelN}`)) labelN++;
    const label = `DC ${labelN}`;
    lineLabels.add(label);
    const lineId = uniqueId(`dc${labelN}`, (x) => lineIds.has(x));
    lineIds.add(lineId);
    lines.push({ id: lineId, label, role: 'dc' });

    const cx = firstX + k * pitch;
    const place = (base: string, type: string, stage: string, y: number, flip = false): string => {
      const id = uniqueId(`${lineId}-${base}`, (x) => compIds.has(x));
      compIds.add(id);
      // Centred on the column axis: the loom ports (offset 0.5) of all elements line up vertically.
      components.push({
        id, type, stage, line: lineId, position: { x: Math.round(cx - widthOf(type) / 2), y: Math.round(y) }, params: { pairs },
        ...(flip ? { flip: true } : {}),
      });
      added.push(id);
      return id;
    };
    const wire = (a: string, ap: string, b: string, bp: string) => {
      const id = uniqueId(`w-${a}.${ap}-${b}.${bp}`, (x) => connIds.has(x));
      connIds.add(id);
      connections.push({ id, from: { component: a, port: ap }, to: { component: b, port: bp }, cable: { part: cable!.id } });
    };

    // Vertical placement: centred in each band; in the last band, anchor + breakout must both fit.
    const centreY = (i: number) => stageTop(stages[i].id, setup) + stages[i].height / 2 - NODE / 2;
    const last = stages.length - 1;
    const lastTop = stageTop(stages[last].id, setup);
    const lastBottom = lastTop + stages[last].height;
    let lastY = centreY(last);
    let breakoutY = lastY + BREAKOUT_GAP;
    if (breakoutY + NODE > lastBottom) {
      lastY = Math.max(lastTop, lastY - (breakoutY + NODE - lastBottom));
      breakoutY = Math.min(lastY + BREAKOUT_GAP, lastBottom - NODE);
    }

    let prev = place(slug(stages[0].id), 'dcbreakout', stages[0].id, last === 0 ? lastY : centreY(0), true);
    let prevPort = 'bus';
    for (let i = 1; i < stages.length; i++) {
      const id = place(slug(stages[i].id), 'thermalanchor', stages[i].id, i === last ? lastY : centreY(i));
      wire(prev, prevPort, id, 'a');
      prev = id; prevPort = 'b';
    }
    const bo = place('breakout', 'dcbreakout', stages[last].id, breakoutY);
    wire(prev, prevPort, bo, 'bus');
  }

  return { setup: { ...setup, lines, components, connections, cables }, added };
}
