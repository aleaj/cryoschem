/**
 * 50 Ω terminations mounted directly on a port (Instance.terminatedPorts), instead of a `termination` element and a
 * wire. Only RF ports can be terminated, and a port with a wire cannot be: the wire wins (the termination is then
 * neither drawn nor simulated) and model/validate.ts reports the conflict.
 */
import { isWired, typePortsOf } from './resolve';
import type { Instance, Setup } from './types';

/** Why a port cannot take a 50 Ω termination, or undefined when it can. */
export function terminationBlocker(inst: Instance, portId: string, setup: Setup): string | undefined {
  const p = typePortsOf(inst, setup).find((x) => x.id === portId);
  if (!p) return `no port "${portId}"`;
  if (p.kind && p.kind !== 'rf') return 'not an RF port';
  if (isWired(inst, portId, setup)) return 'has a wire';
  return undefined;
}

/** Ports of the instance that carry a termination in effect: listed, RF, existing and without a wire. */
export function terminatedPortIds(inst: Instance, setup: Setup): Set<string> {
  const list = inst.terminatedPorts;
  if (!list?.length) return new Set();
  return new Set(list.filter((id) => !terminationBlocker(inst, id, setup)));
}

/** True if a termination is in effect on this port (see terminatedPortIds). */
export const isTerminated = (inst: Instance, portId: string, setup: Setup): boolean =>
  !!inst.terminatedPorts?.includes(portId) && !terminationBlocker(inst, portId, setup);

/**
 * Put a 50 Ω termination on a port of an element, or take it off. The list stays sorted; empty is stored as absent.
 * Returns `s` itself when nothing changes, or when the port cannot be terminated (see terminationBlocker; removing
 * is always allowed).
 */
export function setPortTerminated(s: Setup, componentId: string, portId: string, on: boolean): Setup {
  const inst = s.components.find((c) => c.id === componentId);
  if (!inst) return s;
  const cur = new Set(inst.terminatedPorts ?? []);
  if (cur.has(portId) === on) return s;
  if (on && terminationBlocker(inst, portId, s)) return s;
  if (on) cur.add(portId); else cur.delete(portId);
  const { terminatedPorts: _, ...rest } = inst;
  const next: Instance = cur.size ? { ...rest, terminatedPorts: [...cur].sort() } : rest;
  return { ...s, components: s.components.map((c) => (c === inst ? next : c)) };
}

/** True if a wire may end on this port (false on a port with a termination in effect). */
export function acceptsWire(s: Setup, componentId: string, portId: string): boolean {
  const inst = s.components.find((c) => c.id === componentId);
  return !inst || !isTerminated(inst, portId, s);
}
