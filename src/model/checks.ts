/**
 * Setup checks shown in the editor ("electrical rule check"): the problems of `validateSetup` (ids, references, wires,
 * overlaps) plus design rules that a file can break while still loading fine:
 *
 * - open RF port: an RF port with no wire, no 50 Ω termination and not hidden. Ports that are often left open on
 *   purpose are skipped: room-temperature instruments, sample / device pads, spare switch throws, the RT side of a line
 *   terminal, the pump port of a parametric amplifier, and the cold end of a line: the one open port of an element of a
 *   line in the coldest stage whose other ports are wired (it goes to a sample that is not drawn).
 * - line without RT element: a line (Setup.lines) whose elements are all below the top stage.
 * - directional element wired backwards: an isolator or amplifier on a line with a signal direction (input, drive,
 *   flux, pump: away from RT; output: towards RT) whose output port is the one the line's RT end reaches without going
 *   through the element (signal paths: through a switch only com ↔ throw; at RT only through this line's elements and
 *   those of no line). Elements in a loop that reaches both ports are not judged. Direction comes from the wiring (the
 *   ports the simulation uses), not from `flip`, which only changes the drawing.
 *
 * Pure: Setup → Check[], errors first. Each check names the elements and wires it refers to, so the UI can select them.
 */
import { typeOf } from '../library/registry';
import { isWired, typePortsOf } from './resolve';
import type { ComponentType, Instance, Line, Setup } from './types';
import { validateSetup } from './validate';

export type CheckRule = 'validate' | 'open-port' | 'line-rt' | 'direction';

export interface Check {
  level: 'error' | 'warning';
  rule: CheckRule;
  /** What the check is about, for display: an element's label (else its id), "wire w1", "line "In 1"", "setup". */
  subject: string;
  /** Short plain message; says what to do where there is a clear fix. */
  message: string;
  /** Ids of the elements it refers to (first = the one to select). */
  elements: string[];
  /** Ids of the wires it refers to. */
  wires: string[];
}

/** Line roles whose signal runs from room temperature down into the fridge. */
const DOWN_ROLES: ReadonlySet<Line['role']> = new Set(['input', 'drive', 'flux', 'pump']);

const elementName = (c: Instance | undefined, id: string) => (c?.label?.trim() ? c.label.trim() : id);

/** Port ids that are commonly left open on purpose, per built-in type; `true` = every port of the type. */
const OPEN_OK: Record<string, true | ReadonlySet<string>> = {
  device: true,                     // unused pads of a sample / chip
  terminal: new Set(['rt']),        // RT side: equipment above is often not drawn
  paramp: new Set(['pump']),        // pump may come in through a coupler on the signal port
};

/** Ports of an element that may stay open without a warning. */
function openAllowed(c: Instance, t: ComponentType): (port: string) => boolean {
  if (t.category === 'RT instruments') return () => true;
  if (t.custom) {
    // Custom sample-like types (but not custom terminations) may have unused pads.
    if (t.category === 'Termination & sample' && t.sim.kind !== 'termination') return () => true;
    return () => false;
  }
  if (c.type === 'switch') return (p) => p !== 'com'; // spare throws
  const ok = OPEN_OK[c.type];
  if (ok === true) return () => true;
  return ok ? (p) => ok.has(p) : () => false;
}

/** Two-port with a signal direction that matters (isolators, amplifiers). Reciprocal parts (attenuators, filters) are not. */
function directional(t: ComponentType): t is ComponentType & { flow: [string, string] } {
  if (!t.flow) return false;
  return t.sim.kind === 'amplifier' || t.id === 'isolator' || t.id === 'isolator2' || (!!t.custom && t.category === 'Non-reciprocal');
}

/** Port id with its display name when that differs, e.g. "2" or "3 (readout)". */
function displayPort(c: Instance, setup: Setup, id: string): string {
  const own = c.portLabels?.[id]?.trim();
  if (own) return own === id ? id : `${id} (${own})`;
  const def = typePortsOf(c, setup).find((p) => p.id === id)?.label;
  return def && def !== id ? `${id} (${def})` : id;
}

/** Map validate.ts's `where` ("element X", "wire W", "stage S", "setup", …) to a check. */
function fromProblem(setup: Setup, byId: Map<string, Instance>, p: { level: 'error' | 'warning'; where: string; message: string }): Check {
  const base = { level: p.level, rule: 'validate' as const, message: p.message, elements: [] as string[], wires: [] as string[] };
  if (p.where.startsWith('element ')) {
    const id = p.where.slice('element '.length);
    const other = /^overlaps element (.+)$/.exec(p.message)?.[1];
    const elements = [id, ...(other && byId.has(other) ? [other] : [])];
    const msg = other ? `overlaps ${elementName(byId.get(other), other)}` : p.message;
    return { ...base, subject: elementName(byId.get(id), id), message: msg, elements };
  }
  if (p.where.startsWith('wire ')) {
    const id = p.where.slice('wire '.length);
    const w = setup.connections.find((x) => x.id === id);
    // Ends that exist, so the UI can centre on them when the wire itself is not drawn.
    const ends = w ? [w.from?.component, w.to?.component].filter((x): x is string => typeof x === 'string' && byId.has(x)) : [];
    return { ...base, subject: p.where, wires: [id], elements: [...new Set(ends)] };
  }
  return { ...base, subject: p.where };
}

export function checkSetup(setup: Setup): Check[] {
  const problems = validateSetup(setup);
  const comps = Array.isArray(setup.components) ? setup.components : [];
  const byId = new Map(comps.map((c) => [c.id, c]));
  const out: Check[] = problems.map((p) => fromProblem(setup, byId, p));
  // The design rules need a structurally sound file (arrays present); validate.ts reports the rest.
  if (!Array.isArray(setup.components) || !Array.isArray(setup.connections) || !Array.isArray(setup.stages) || !Array.isArray(setup.lines)) {
    return sortChecks(out);
  }

  // ── open RF ports ──
  for (const c of comps) {
    const t = typeOf(c.type, setup);
    if (!t) continue;
    const allowed = openAllowed(c, t);
    const hidden = new Set(c.hiddenPorts ?? []);
    const terminated = new Set(Array.isArray(c.terminatedPorts) ? c.terminatedPorts : []);
    const open = typePortsOf(c, setup)
      .filter((p) => (!p.kind || p.kind === 'rf') && !allowed(p.id) && !hidden.has(p.id) && !terminated.has(p.id) && !isWired(c, p.id, setup))
      .map((p) => displayPort(c, setup, p.id));
    if (!open.length) continue;
    const one = open.length === 1;
    // Cold end of a line (e.g. an input line's last filter): goes to a sample that is not drawn.
    const coldest = setup.stages[setup.stages.length - 1];
    if (one && c.line && coldest && c.stage === coldest.id && typePortsOf(c, setup).some((p) => (!p.kind || p.kind === 'rf') && isWired(c, p.id, setup))) continue;
    out.push({
      level: 'warning', rule: 'open-port', subject: elementName(c, c.id), elements: [c.id], wires: [],
      message: one
        ? `RF port ${open[0]} is open: connect it, terminate it (50 Ω on the port) or hide the port.`
        : `RF ports ${open.join(', ')} are open: connect them, terminate them (50 Ω on the port) or hide the ports.`,
    });
  }

  const top = setup.stages[0];
  const stageIndex = new Map(setup.stages.map((s, i) => [s.id, i]));
  const depth = (c: Instance) => stageIndex.get(c.stage) ?? setup.stages.length;

  // ── lines without an element at room temperature ──
  const members = new Map<string, Instance[]>();
  for (const c of comps) if (c.line) (members.get(c.line) ?? members.set(c.line, []).get(c.line)!).push(c);
  if (top) {
    for (const l of setup.lines) {
      const m = members.get(l.id);
      if (!m?.length || m.some((c) => c.stage === top.id)) continue;
      const sorted = [...m].sort((a, b) => depth(a) - depth(b) || a.position.y - b.position.y);
      out.push({
        level: 'warning', rule: 'line-rt', subject: `line "${l.label || l.id}"`, elements: sorted.map((c) => c.id), wires: [],
        message: `no element in the top stage (${top.label || top.id}): add a line terminal there and assign it to this line.`,
      });
    }
  }

  // ── directional elements wired against the line's signal direction ──
  if (top) {
    // Port graph: the wires; paths also step through an element, from the port they entered by to its other ports.
    const adj = new Map<string, string[]>();
    const key = (comp: string, port: string) => `${comp}\0${port}`;
    const link = (a: string, b: string) => { (adj.get(a) ?? adj.set(a, []).get(a)!).push(b); };
    for (const w of setup.connections) {
      if (!w?.from || !w?.to) continue;
      const a = key(w.from.component, w.from.port), b = key(w.to.component, w.to.port);
      link(a, b); link(b, a);
    }
    const portsCache = new Map<string, string[]>();
    const portIds = (c: Instance) => {
      let p = portsCache.get(c.id);
      if (!p) { p = typePortsOf(c, setup).map((x) => x.id); portsCache.set(c.id, p); }
      return p;
    };
    // Ports a path entering `port` can leave by. Through a switch only com ↔ throw: a path from one throw to another
    // would make a bypass branch look like a way round the other branch (TWPA bypass between two switches).
    const through = (c: Instance, port: string) =>
      portIds(c).filter((p) => p !== port && (c.type !== 'switch' || port === 'com' || p === 'com'));

    for (const l of setup.lines) {
      const down = DOWN_ROLES.has(l.role);
      if (!down && l.role !== 'output') continue;
      const m = members.get(l.id) ?? [];
      const judged = m.filter((c) => c.stage !== top.id).map((c) => ({ c, t: typeOf(c.type, setup) }))
        .filter((x): x is { c: Instance; t: ComponentType & { flow: [string, string] } } => !!x.t && directional(x.t));
      if (!judged.length) continue;
      const sources = m.filter((c) => c.stage === top.id);
      if (!sources.length) continue;
      // Where paths may go: the cold part and, at RT, this line's elements and those of no line (e.g. an RT amplifier
      // between the terminal and the fridge), but not RT instruments or other lines' elements: those are often shared.
      const passable = (comp: string) => {
        const c = byId.get(comp);
        if (!c) return false;
        if (c.stage !== top.id) return true;
        if (c.line) return c.line === l.id;
        return typeOf(c.type, setup)?.category !== 'RT instruments';
      };
      // Ports a path from the line's RT elements enters by (over a wire), never stepping through `blocked`. A path
      // alternates wire and step through an element, so it cannot turn round inside one (throw → com → throw).
      const reach = (blocked: string) => {
        const entered = new Set<string>(), left = new Set<string>();
        let queue: string[] = [];
        const leave = (n: string) => { if (!left.has(n)) { left.add(n); queue.push(n); } };
        for (const s of sources) for (const p of portIds(s)) leave(key(s.id, p));
        while (queue.length) {
          const now = queue;
          queue = [];
          for (const n of now) {
            for (const x of adj.get(n) ?? []) {
              const [comp, port] = x.split('\0');
              if (entered.has(x) || !passable(comp)) continue;
              entered.add(x);
              if (comp !== blocked) for (const p of through(byId.get(comp)!, port)) leave(key(comp, p));
            }
          }
        }
        return entered;
      };
      for (const { c, t } of judged) {
        const [pin, pout] = t.flow;
        // RT side = the port the line's RT end reaches without going through the element itself. Neither: not
        // connected. Both: the element sits in a loop (e.g. between two circulators); the wiring alone cannot tell.
        const r = reach(c.id);
        const ri = r.has(key(c.id, pin)), ro = r.has(key(c.id, pout));
        if (ri === ro) continue;
        const rtSide = ri ? pin : pout;
        const wrong = down ? rtSide === pout : rtSide === pin;
        if (!wrong) continue;
        const dir = down ? 'signal goes down from RT' : 'signal goes up to RT';
        const which = rtSide === pout ? `its output (port ${displayPort(c, setup, pout)})` : `its input (port ${displayPort(c, setup, pin)})`;
        const wires = setup.connections.filter((w) => (w.from.component === c.id && (w.from.port === pin || w.from.port === pout))
          || (w.to.component === c.id && (w.to.port === pin || w.to.port === pout))).map((w) => w.id);
        out.push({
          level: 'warning', rule: 'direction', subject: elementName(c, c.id), elements: [c.id], wires,
          message: `wired backwards for line "${l.label || l.id}" (${l.role}: ${dir}): ${which} is on the RT side. `
            + `Swap the wires on ports ${displayPort(c, setup, pin)} and ${displayPort(c, setup, pout)}.`,
        });
      }
    }
  }
  return sortChecks(out);
}

/** Errors first; otherwise the order in which they were found. */
function sortChecks(list: Check[]): Check[] {
  return [...list.filter((c) => c.level === 'error'), ...list.filter((c) => c.level !== 'error')];
}

/** "1 error, 2 warnings"; "" when there is nothing. */
export function checkSummary(list: Check[]): string {
  const e = list.filter((c) => c.level === 'error').length, w = list.length - e;
  return [e ? `${e} error${e === 1 ? '' : 's'}` : '', w ? `${w} warning${w === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
}
