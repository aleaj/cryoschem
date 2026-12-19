/**
 * Touchstone files (.sNp, or Touchstone 2 under any name, e.g. .ts) dropped or picked for a part (vendor / datasheet
 * data, Part.touchstone) or a physical unit (its measurement, Instance.measured). Pure helpers, Setup → Setup; the
 * browser side is editor/fileDrop.ts.
 *
 * Unlike PDFs, Touchstone data are text stored in the setup itself (Setup.files, keyed by
 * "parts/<part-id>/<name>" or "measured/<unit-id>/<name>"), so attaching one needs no local server.
 * A file is validated before it is stored: the port count comes from [Number of Ports] (Touchstone 2) or from the
 * name (version 1, .sNp; sim/touchstone.ts), the data must parse and fit that port count, and a port count that differs from the element's RF ports is reported (the
 * simulation maps data ports to the element's ports in order; see sim/generic.ts dataModel).
 */
import { isTouchstone2, type Network, parseTouchstone, portsFromFilename, touchstoneShapeProblem } from '../sim/touchstone';
import { fileUsed, isPdf, type AttachTarget } from './attachments';
import { dataPortOrder, rfPortsOf } from './resolve';
import type { Instance, Setup } from './types';

export type DroppedKind = 'pdf' | 'touchstone' | 'other';

/** True for a Touchstone v1 file name: *.s1p, *.s2p, … *.s12p (any case). */
export function isTouchstoneName(name: string): boolean {
  return portsFromFilename(name) !== undefined;
}

/** How many leading bytes classifyFile needs to recognise a Touchstone 2 file (comment lines before [Version]). */
export const CLASSIFY_HEAD_BYTES = 65536;

/**
 * What a dropped file is: a PDF by its header (%PDF, not the name, as for attachments), a Touchstone file by its
 * name (*.sNp), or a Touchstone 2 file by its first non-comment line ([Version]) under any name (the spec suggests
 * .ts, which is also TypeScript, so the content decides), else other. `head` = the first bytes of the file
 * (at least 4; CLASSIFY_HEAD_BYTES to recognise Touchstone 2 after long comment headers).
 */
export function classifyFile(name: string, head: Uint8Array): DroppedKind {
  if (isPdf(head)) return 'pdf';
  if (isTouchstoneName(name)) return 'touchstone';
  if (isTouchstone2(new TextDecoder().decode(head))) return 'touchstone';
  return 'other';
}

export type TouchstoneCheck =
  | { ok: true; nPorts: number; points: number; fMinHz: number; fMaxHz: number; /** Port-count warning, if any. */ mismatch?: string;
    /** How the reference impedance is handled, when it is not a plain 50 Ω (renormalised, or used as 50 Ω). */ refNote?: string }
  | { ok: false; error: string };

/** "4–8 GHz", "250 kHz–1.2 GHz". */
export function formatFreqRange(f0: number, f1: number): string {
  const one = (f: number) => {
    const [d, u] = f >= 1e9 ? [1e9, 'GHz'] : f >= 1e6 ? [1e6, 'MHz'] : f >= 1e3 ? [1e3, 'kHz'] : [1, 'Hz'];
    return `${Number((f / d).toPrecision(4))} ${u}`;
  };
  return f0 === f1 ? one(f0) : `${one(f0)}–${one(f1)}`;
}

/**
 * Validate a Touchstone file for an element whose RF ports are `rfPorts` (ids in the type's order). `orderFor(n)` =
 * the element ports that data ports 1..n map to in the simulation (model/resolve.ts dataPortOrder; default: the RF
 * ports in order). Returns the port count and frequency range, and a warning when the port count does not match
 * the element's RF ports or some data ports cannot be mapped.
 */
export function checkTouchstone(name: string, text: string, rfPorts: string[], orderFor: (n: number) => string[] = (n) => rfPorts.slice(0, n)): TouchstoneCheck {
  const v2 = isTouchstone2(text);
  const byName = portsFromFilename(name);
  if (!v2 && !byName) {
    return { ok: false, error: `${name}: the number of ports comes from the file name, *.s1p, *.s2p, … (e.g. rename a .snp file to .s2p for 2-port data). Touchstone 2 files (first line [Version] 2.0 or 2.1) give it in [Number of Ports] and may have any name.` };
  }
  let net: Network;
  try { net = parseTouchstone(text, v2 ? undefined : byName); } catch (e) { return { ok: false, error: `${name}: ${(e as Error).message}.` }; }
  const n = net.nPorts;
  if (v2 && byName && byName !== n) {
    return { ok: false, error: `${name}: [Number of Ports] is ${n}, but the file name says ${byName} ports (.s${byName}p). Rename the file or check its content.` };
  }
  const shape = touchstoneShapeProblem(text, n);
  if (shape) return { ok: false, error: `${name}: ${shape}` };
  const f = net.freqHz;
  const out: TouchstoneCheck = { ok: true, nPorts: n, points: f.length, fMinHz: f[0], fMaxHz: f[f.length - 1] };
  const ref = referenceNote(net);
  if (ref) out.refNote = ref;
  const m = rfPorts.length;
  const order = orderFor(n);
  const ignored = Array.from({ length: n }, (_, k) => k + 1).filter((k) => !rfPorts.includes(order[k - 1]));
  const unmapped = rfPorts.filter((p) => !order.includes(p));
  if (m === 0) {
    out.mismatch = `${name} has ${n} port${n > 1 ? 's' : ''}, but this element has no RF ports: the simulation will not use the file.`;
  } else if (n !== m || ignored.length || unmapped.length) {
    const map = Array.from({ length: n }, (_, k) => `${k + 1} → ${rfPorts.includes(order[k]) ? order[k] : '(none)'}`).join(', ');
    const tail = [
      unmapped.length ? `RF ports without data (${unmapped.join(', ')}) are treated as matched loads.` : '',
      ignored.length ? `Data port${ignored.length > 1 ? 's' : ''} ${ignored.join(', ')} ${ignored.length > 1 ? 'are' : 'is'} ignored.` : '',
    ].filter(Boolean).join(' ');
    out.mismatch = `${name} has ${n} port${n > 1 ? 's' : ''}; this element has ${m} RF port${m > 1 ? 's' : ''} (${rfPorts.join(', ')}). `
      + `The simulation maps the file's ports as ${map}. ${tail}`;
  }
  return out;
}

/**
 * Reference impedance note for a parsed file, or undefined for plain 50 Ω data. The simulation treats all data as
 * referred to 50 Ω (sim/generic.ts dataModel).
 */
export function referenceNote(net: Network): string | undefined {
  if (net.portRefs) return `per-port reference resistances ${net.portRefs.map((r) => `${r}`).join(' / ')} Ω ([Reference]); the data were renormalised to ${net.z0} Ω.`;
  if (net.z0 !== 50) return `reference resistance ${net.z0} Ω; the simulation uses the data as if referred to 50 Ω (not renormalised).`;
  return undefined;
}

/** RF port ids of the element the file is for (DC pins and buses excluded). */
export const elementRfPorts = (inst: Instance, setup: Setup) => rfPortsOf(inst, setup);

/** checkTouchstone for an element of a setup, with the simulation's port mapping. */
export const checkTouchstoneFor = (name: string, text: string, inst: Instance, setup: Setup) =>
  checkTouchstone(name, text, rfPortsOf(inst, setup), (n) => dataPortOrder(inst, setup, n));

/** Key in Setup.files for a Touchstone file of a part or unit. */
export function touchstoneKey(t: AttachTarget, name: string): string {
  return t.kind === 'part' ? `parts/${t.id}/${name}` : `measured/${t.id}/${name}`;
}

/** The Setup.files key of the target's current Touchstone data (part: vendor data; unit: measurement), if any. */
export function currentTouchstone(setup: Setup, t: AttachTarget): string | undefined {
  return t.kind === 'part' ? setup.parts.find((p) => p.id === t.id)?.touchstone : setup.components.find((c) => c.id === t.id)?.measured?.file;
}

/**
 * Store `text` under `key` and make it the target's Touchstone data (part: `touchstone`; unit: `measured.file`,
 * keeping the measurement's date / temperature / notes). The data it replaces is dropped from Setup.files unless
 * something else still refers to it. Returns the same setup if the target does not exist. Never throws.
 */
export function setTouchstone(setup: Setup, t: AttachTarget, key: string, text: string): Setup {
  const prev = currentTouchstone(setup, t);
  let out: Setup;
  if (t.kind === 'part') {
    if (!setup.parts.some((p) => p.id === t.id)) return setup;
    out = { ...setup, parts: setup.parts.map((p) => (p.id === t.id ? { ...p, touchstone: key } : p)) };
  } else {
    if (!setup.components.some((c) => c.id === t.id)) return setup;
    out = { ...setup, components: setup.components.map((c) => (c.id === t.id ? { ...c, measured: { ...(c.measured ?? {}), file: key } } : c)) };
  }
  const files = { ...out.files, [key]: text };
  if (prev && prev !== key && !fileUsed(out, prev)) delete files[prev];
  return { ...out, files };
}
