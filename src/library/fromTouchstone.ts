/**
 * New component type from a Touchstone file (dropped on the empty canvas, editor/TouchstoneTypeDialog.tsx). Pure,
 * Setup → Setup, one call = one undo step. Creates:
 *  - a custom type with N RF ports (N from the file) and no generic simulation model (sim: none), symbol "device"
 *    (a box with a terminal per port; the user can change it in the type editor);
 *  - a catalogue part of that type holding the file as its vendor Touchstone data (Part.touchstone + Setup.files);
 *  - one element of that part, centred on the drop point, in the stage under it (as a palette drop).
 * Port layout (touchstoneTypePorts): 1 port on top; 2 ports "1" top → "2" bottom with flow [1, 2] like the built-in
 * two-ports (signal down the fridge); 3 ports: 1 top, 2 bottom, 3 right; 4 or more: ports 1…⌈N/2⌉ on top and the rest
 * on the bottom, numbered left to right. Data port k maps to port "k" (model/resolve.ts dataPortOrder).
 */
import { nodeHeight, nodeWidth } from '../layout/geometry';
import { stageAt } from '../model/resolve';
import { setTouchstone, touchstoneKey } from '../model/touchstoneAttach';
import type { CustomTypeDef, Instance, Part, PortDef, Setup } from '../model/types';
import { slugifyTypeId, uniqueId, upsertCustomType, validateCustomType } from './registry';

/** Ports of a type made from N-port data (see the file comment) and its signal flow (2 ports only). */
export function touchstoneTypePorts(n: number): { ports: PortDef[]; flow?: [string, string] } {
  if (n === 1) return { ports: [{ id: '1', side: 'top' }] };
  if (n === 2) return { ports: [{ id: '1', side: 'top' }, { id: '2', side: 'bottom' }], flow: ['1', '2'] };
  if (n === 3) return { ports: [{ id: '1', side: 'top' }, { id: '2', side: 'bottom' }, { id: '3', side: 'right' }] };
  const top = Math.ceil(n / 2), bottom = n - top;
  return {
    ports: Array.from({ length: n }, (_, i) => {
      const onTop = i < top, k = onTop ? i : i - top, count = onTop ? top : bottom;
      return { id: String(i + 1), side: onTop ? 'top' : 'bottom', offset: (k + 1) / (count + 1) } as PortDef;
    }),
  };
}

/** The layout of touchstoneTypePorts in words, for the dialog. */
export function touchstoneLayoutText(n: number): string {
  if (n === 1) return 'port 1 on top';
  if (n === 2) return 'port 1 on top, port 2 at the bottom, signal flow 1 → 2 (like the other two-ports)';
  if (n === 3) return 'port 1 on top, 2 at the bottom, 3 on the right';
  const top = Math.ceil(n / 2);
  return `ports 1–${top} on top, ${top + 1}–${n} at the bottom, left to right`;
}

/** "amp_SN12.s2p" → "amp_SN12"; "x.ts" → "x". */
export const fileStem = (name: string) => name.replace(/\.[^.]*$/, '') || name;

export interface FromTouchstoneInput {
  /** Dropped file name (becomes the Setup.files key parts/<part>/<fileName>). */
  fileName: string;
  /** File content (already validated: model/touchstoneAttach.ts checkTouchstone). */
  text: string;
  /** Port count of the file. */
  nPorts: number;
  /** Type name (and the part's model). */
  name: string;
  category: string;
  /** Drop point (flow coordinates): the element is centred on it. */
  at: { x: number; y: number };
}

export type FromTouchstoneResult = { setup: Setup; typeId: string; partId: string; instId: string } | { error: string };

/** Add type, part and element (see the file comment). Never throws: invalid input gives { error }. */
export function createFromTouchstone(setup: Setup, o: FromTouchstoneInput): FromTouchstoneResult {
  const name = o.name.trim(), category = o.category.trim() || 'Custom';
  if (!name) return { error: 'The type name is empty.' };
  if (!(Number.isInteger(o.nPorts) && o.nPorts >= 1)) return { error: `Invalid port count ${o.nPorts}.` };
  const typeId = slugifyTypeId(name, setup);
  const { ports, flow } = touchstoneTypePorts(o.nPorts);
  const def: CustomTypeDef = {
    id: typeId, name, category, symbol: 'device', ports, params: [], sim: { kind: 'none' },
    description: `${o.nPorts}-port made from the Touchstone file ${o.fileName}. The simulation uses the part's data.`,
  };
  if (flow) def.flow = flow;
  const errs = validateCustomType(def, setup);
  if (errs.length) return { error: errs.join(' ') };

  const partId = uniqueId(typeId, (id) => setup.parts.some((p) => p.id === id));
  const instId = uniqueId(typeId, (id) => setup.components.some((c) => c.id === id));
  const part: Part = { id: partId, type: typeId, model: name, notes: `Vendor S-parameters from ${o.fileName}.` };
  let out = upsertCustomType(setup, def);
  out = { ...out, parts: [...out.parts, part] };
  out = setTouchstone(out, { kind: 'part', id: partId }, touchstoneKey({ kind: 'part', id: partId }, o.fileName), o.text);
  const inst: Instance = { id: instId, type: typeId, part: partId, stage: '', position: { x: 0, y: 0 } };
  inst.position = { x: Math.round(o.at.x - nodeWidth(inst, out) / 2), y: Math.round(o.at.y - nodeHeight(inst, out) / 2) };
  inst.stage = stageAt(o.at.y, out);
  return { setup: { ...out, components: [...out.components, inst] }, typeId, partId, instId };
}
