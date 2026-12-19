/**
 * Consistency check of a setup document, for files edited outside the app (by hand or by an agent): ids, references
 * (types, parts, cables, stages, lines, tags) and wires (ports must exist on the element's type). Used by
 * `npm run check` (scripts/check.ts). Errors make the file wrong; warnings point at things that are probably
 * unintended but load fine.
 */
import { nodeBox } from '../layout/geometry';
import { typeOf } from '../library/registry';
import { parseNoiseData } from '../sim/noiseData';
import { stageAt, typePortsOf } from './resolve';
import { checkTouchstone } from './touchstoneAttach';
import type { Setup } from './types';

export interface Problem { level: 'error' | 'warning'; where: string; message: string }

/**
 * checkTouchstone results per file key, with the text they were computed from. The editor checks the setup on every
 * edit (model/checks.ts) and parsing a large file takes milliseconds; Setup.files keeps the same strings across edits.
 */
const tsCache = new Map<string, { text: string; result: ReturnType<typeof checkTouchstone> }>();
function checkTouchstoneCached(key: string, text: string): ReturnType<typeof checkTouchstone> {
  const hit = tsCache.get(key);
  if (hit && hit.text === text) return hit.result;
  const result = checkTouchstone(key, text, []);
  tsCache.set(key, { text, result });
  if (tsCache.size > 200) tsCache.delete(tsCache.keys().next().value!);
  return result;
}

export function validateSetup(s: Setup): Problem[] {
  const out: Problem[] = [];
  const err = (where: string, message: string) => out.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => out.push({ level: 'warning', where, message });

  const need = <T>(name: string, v: T[] | undefined) => {
    if (!Array.isArray(v)) { err('setup', `"${name}" must be an array`); return []; }
    return v;
  };
  const stages = need('stages', s.stages), components = need('components', s.components);
  const connections = need('connections', s.connections), parts = need('parts', s.parts), cables = need('cables', s.cables);
  const lines = need('lines', s.lines);
  if (typeof s.id !== 'string' || !s.id) err('setup', 'missing "id"');
  if (typeof s.name !== 'string') err('setup', 'missing "name"');

  const dup = (kind: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) { if (seen.has(id)) err(`${kind} ${id}`, 'duplicate id'); seen.add(id); }
    return seen;
  };
  const stageIds = dup('stage', stages.map((x) => x.id));
  stages.forEach((st) => {
    if (!(st.height > 0)) err(`stage ${st.id}`, 'height must be > 0');
    const tk = st.temperatureK;
    if (tk !== undefined && !(typeof tk === 'number' && Number.isFinite(tk) && tk > 0)) err(`stage ${st.id}`, 'temperatureK must be a number > 0 (kelvin)');
  });
  const compIds = dup('element', components.map((c) => c.id));
  dup('wire', connections.map((w) => w.id));
  const partById = new Map(parts.map((p) => [p.id, p]));
  dup('part', parts.map((p) => p.id));
  const cableIds = dup('cable', cables.map((c) => c.id));
  const lineIds = dup('line', lines.map((l) => l.id));
  const tagIds = dup('tag', (s.tags ?? []).map((t) => t.id));
  const files = s.files ?? {};
  /** A Touchstone file in Setup.files: present and readable (ports from [Number of Ports] for Touchstone 2, else from the name, *.sNp). */
  const checkTs = (at: string, field: string, key: string) => {
    const t = files[key];
    if (t === undefined) { err(at, `${field}: no "${key}" in files`); return; }
    const r = checkTouchstoneCached(key, t);
    if (!r.ok) err(at, `${field}: ${r.error}`);
  };
  dup('custom type', (s.customTypes ?? []).map((t) => t.id));

  for (const p of parts) {
    if (!typeOf(p.type, s)) err(`part ${p.id}`, `unknown type "${p.type}"`);
    if (p.touchstone) checkTs(`part ${p.id}`, 'touchstone', p.touchstone);
  }

  const portIds = new Map<string, Set<string>>();
  for (const c of components) {
    const at = `element ${c.id}`;
    const t = typeOf(c.type, s);
    if (!t) { err(at, `unknown type "${c.type}" (npm run check -- --types lists them)`); continue; }
    portIds.set(c.id, new Set(typePortsOf(c, s).map((p) => p.id)));
    if (!c.position || !Number.isFinite(c.position.x) || !Number.isFinite(c.position.y)) { err(at, 'position must be {x, y} numbers'); continue; }
    if (!stageIds.has(c.stage)) err(at, `unknown stage "${c.stage}" (stages: ${[...stageIds].join(', ')})`);
    else {
      const b = nodeBox(c, s);
      const inStage = stageAt(b.y + b.height / 2, s);
      if (inStage !== c.stage) warn(at, `stage is "${c.stage}" but it is drawn in "${inStage}" (y = ${c.position.y})`);
    }
    if (c.part) {
      const p = partById.get(c.part);
      if (!p) err(at, `unknown part "${c.part}"`);
      else if (p.type !== c.type) warn(at, `part "${c.part}" is a "${p.type}", the element is a "${c.type}"`);
    }
    if (c.line && !lineIds.has(c.line)) err(at, `unknown line "${c.line}"`);
    for (const tg of c.tags ?? []) if (!tagIds.has(tg)) err(at, `unknown tag "${tg}"`);
    for (const h of c.hiddenPorts ?? []) if (!portIds.get(c.id)!.has(h)) warn(at, `hiddenPorts: no port "${h}"`);
    for (const k of Object.keys(c.portLabels ?? {})) if (!portIds.get(c.id)!.has(k)) warn(at, `portLabels: no port "${k}"`);
    if (c.terminatedPorts !== undefined && !Array.isArray(c.terminatedPorts)) err(at, 'terminatedPorts must be an array of port ids');
    else {
      const seen = new Set<string>();
      for (const p of c.terminatedPorts ?? []) {
        if (seen.has(p)) warn(at, `terminatedPorts: port "${p}" listed twice`);
        seen.add(p);
        const d = typePortsOf(c, s).find((x) => x.id === p);
        if (!d) warn(at, `terminatedPorts: no port "${p}"`);
        else if (d.kind && d.kind !== 'rf') err(at, `terminatedPorts: port "${p}" is not an RF port (a 50 Ω termination needs one)`);
      }
    }
    if (c.measured) {
      if (!c.measured.file && !c.measured.noiseFile) warn(at, 'measured: neither "file" nor "noiseFile" is set');
      if (c.measured.file) checkTs(at, 'measured.file', c.measured.file);
      if (c.measured.noiseFile) {
        const t = files[c.measured.noiseFile];
        if (t === undefined) err(at, `measured.noiseFile: no "${c.measured.noiseFile}" in files`);
        else { try { parseNoiseData(t); } catch (e) { err(at, `measured.noiseFile: ${(e as Error).message}`); } }
      }
    }
  }
  // A port with a 50 Ω termination takes no wire (checked below, per wire end).
  const terminated = new Set(components.flatMap((c) => (Array.isArray(c.terminatedPorts) ? c.terminatedPorts.map((p) => `${c.id}.${p}`) : [])));

  const used = new Map<string, string>();
  const pairs = new Set<string>();
  for (const w of connections) {
    const at = `wire ${w.id}`;
    let ok = true;
    for (const end of [w.from, w.to]) {
      if (!end || typeof end.component !== 'string' || typeof end.port !== 'string') { err(at, 'ends must be {component, port}'); ok = false; continue; }
      if (!compIds.has(end.component)) { err(at, `no element "${end.component}"`); ok = false; continue; }
      const ports = portIds.get(end.component);
      if (ports && !ports.has(end.port)) { err(at, `element "${end.component}" has no port "${end.port}" (ports: ${[...ports].join(', ')})`); ok = false; }
    }
    if (!ok) continue;
    const a = `${w.from.component}.${w.from.port}`, b = `${w.to.component}.${w.to.port}`;
    if (a === b) { err(at, 'connects a port to itself'); continue; }
    const key = [a, b].sort().join(' ');
    if (pairs.has(key)) warn(at, `duplicate of another wire ${a} – ${b}`);
    pairs.add(key);
    for (const e of [a, b]) {
      if (used.has(e)) warn(at, `port ${e} already has wire ${used.get(e)}`);
      else used.set(e, w.id);
      if (terminated.has(e)) err(at, `port ${e} has a 50 Ω termination (terminatedPorts) and a wire: remove one of them`);
    }
    if (w.cable?.part && !cableIds.has(w.cable.part)) err(at, `unknown cable "${w.cable.part}"`);
    for (const tg of w.tags ?? []) if (!tagIds.has(tg)) err(at, `unknown tag "${tg}"`);
  }

  // Overlapping element boxes (drawn on top of each other).
  const boxes = components.filter((c) => portIds.has(c.id) && c.position).map((c) => ({ id: c.id, ...nodeBox(c, s) }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i], q = boxes[j];
      if (p.x < q.x + q.width - 1 && q.x < p.x + p.width - 1 && p.y < q.y + q.height - 1 && q.y < p.y + p.height - 1) {
        warn(`element ${p.id}`, `overlaps element ${q.id}`);
      }
    }
  }
  return out;
}
