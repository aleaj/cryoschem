/**
 * Upgrades of setup files written by older versions, applied on load (parseSetup). Pure: Setup → Setup; returns
 * the setup itself when nothing needs changing, so current files load unchanged.
 *
 * DC pins (one port per wire). Before, DC wiring used one 'dc-pair' port per twisted pair:
 *   - breakout (dcbreakout) and RT connector with per-pair ports (dcconnector): p1…pN
 *   - DC coil (dccoil): pair
 *   - DC current / voltage sources: out1…outN (one per channel)
 * Now every wire has its own 'dc-pin' port: pair k ↔ pins pin(2k − 1), pin(2k); coil pair ↔ a, b; source channel n
 * ↔ out{n}p (+), out{n}n (−). A wire between two old pair ports becomes two wires (first members together, second
 * members together; the first keeps the wire id, the second gets "<id>-2"; both keep the cable). A wire between an
 * old pair port and any other port (e.g. a 'dc-pair' port of a custom type) goes to the first pin only, with a
 * note on the connection (cable.notes) saying that the second wire is not drawn.
 */
import { typeOf } from '../library/registry';
import { effectiveParams } from './resolve';
import type { Connection, Instance, PortRef, Setup } from './types';

/** New pin ports for an old pair port of `inst`, or undefined if the port is not a legacy pair port. */
function legacyPins(inst: Instance, port: string, setup: Setup): [string, string] | undefined {
  const t = typeOf(inst.type, setup);
  if (!t || t.custom) return undefined;
  const ids = new Set(t.ports(effectiveParams(inst, setup)).map((p) => p.id));
  if (ids.has(port)) return undefined; // the port still exists: nothing to migrate
  let pins: [string, string] | undefined;
  let m: RegExpMatchArray | null;
  if ((inst.type === 'dcbreakout' || inst.type === 'dcconnector') && (m = /^p(\d+)$/.exec(port))) {
    const k = Number(m[1]);
    pins = [`pin${2 * k - 1}`, `pin${2 * k}`];
  } else if (inst.type === 'dccoil' && port === 'pair') {
    pins = ['a', 'b'];
  } else if ((inst.type === 'dccurrentsource' || inst.type === 'dcvoltagesource') && (m = /^out(\d+)$/.exec(port))) {
    pins = [`out${m[1]}p`, `out${m[1]}n`];
  }
  return pins && ids.has(pins[0]) && ids.has(pins[1]) ? pins : undefined;
}

/** Apply all upgrades (currently: DC pair ports → pins). */
export function migrateSetup(setup: Setup): Setup {
  const byId = new Map(setup.components.map((c) => [c.id, c]));
  const pinsOf = (r: PortRef) => {
    const c = byId.get(r.component);
    return c ? legacyPins(c, r.port, setup) : undefined;
  };
  const taken = new Set(setup.connections.map((w) => w.id));
  let changed = false;
  const connections: Connection[] = [];
  for (const w of setup.connections) {
    const a = pinsOf(w.from), b = pinsOf(w.to);
    if (!a && !b) { connections.push(w); continue; }
    changed = true;
    const end = (r: PortRef, pins: [string, string] | undefined, i: 0 | 1): PortRef => (pins ? { ...r, port: pins[i] } : r);
    if (a && b) {
      let id2 = `${w.id}-2`;
      for (let n = 3; taken.has(id2); n++) id2 = `${w.id}-${n}`;
      taken.add(id2);
      connections.push({ ...w, from: end(w.from, a, 0), to: end(w.to, b, 0) });
      connections.push({ ...w, id: id2, from: end(w.from, a, 1), to: end(w.to, b, 1) });
    } else {
      const old = a ? w.from : w.to, pins = (a ?? b)!;
      const note = `Migrated from twisted-pair port ${old.port} of ${old.component}: now wired to pin ${pins[0]} only; `
        + `the second wire (${pins[1]}) is not drawn [check].`;
      const notes = w.cable?.notes ? `${w.cable.notes} ${note}` : note;
      connections.push({ ...w, from: end(w.from, a, 0), to: end(w.to, b, 0), cable: { ...(w.cable ?? {}), notes } });
    }
  }
  return changed ? { ...setup, connections } : setup;
}
