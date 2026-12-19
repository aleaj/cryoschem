/**
 * Text form of a setup diff (model/diff.ts), grouped by line: for `npm run diff` (scripts/diff.ts), git workflows and
 * pull-request comments. Pure: the same two setups always give the same text. Layout-only moves are not changes
 * (diff.ts ignores them), so they never appear here.
 */
import { typeOf } from '../library/registry';
import { diffSetups, type DefinitionChange, type FieldChange, type SetupDiff } from './diff';
import { partName } from './resolve';
import type { Connection, Instance, ParamDef, Setup } from './types';

/** A value as short text ("∅" when absent). */
export const fmtValue = (v: unknown) => (v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** One entry per changed parameter, with its label and unit (e.g. "Attenuation: 20 dB → 23 dB"). Shared with the inspector. */
export function paramChanges(before: unknown, after: unknown, defs: ParamDef[]) {
  const b = (before ?? {}) as Record<string, unknown>, a = (after ?? {}) as Record<string, unknown>;
  const shown = (x: unknown) => fmtValue(x === '' || x === null ? undefined : x); // an empty value is no value
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => shown(b[k]) !== shown(a[k])).map((k) => {
    const def = defs.find((p) => p.key === k);
    const v = (x: unknown) => (x === undefined || x === '' ? '∅' : `${fmtValue(x)}${def?.unit ? ` ${def.unit}` : ''}`);
    return { key: `params.${k}`, name: def?.label ?? k, before: v(b[k]), after: v(a[k]) };
  });
}

/** True when the diff holds any hardware change. */
export function hasChanges(d: SetupDiff): boolean {
  return Object.keys(d.components).length + Object.keys(d.connections).length + Object.keys(d.definitions ?? {}).length > 0;
}

export type DiffMark = '+' | '-' | '~';
/** One change: `name` says what ("isolator ISO-2 (4 K)"), `detail` how a changed one differs ("Attenuation 20 dB → 23 dB"). */
export interface DiffItem {
  mark: DiffMark; name: string; detail?: string;
  /** The element or wire in the newer setup (added or changed ones), for the app to select it. */
  ref?: { kind: 'component' | 'connection'; id: string };
}
export interface DiffGroup { title: string; items: DiffItem[] }

export const OTHER_GROUP = 'Other';
export const DEFINITIONS_GROUP = 'Definitions';

/** Elements shown by what they are: "isolator ISO-2" (type name, then label or id; the type is left out when the name already starts with it). */
function elementName(inst: Instance, setup: Setup): string {
  const name = inst.label || inst.id;
  const type = typeOf(inst.type, setup)?.name.toLowerCase() ?? inst.type;
  return name.toLowerCase().startsWith(type) ? name : `${type} ${name}`;
}

const stageLabel = (setup: Setup, id: string) => setup.stages.find((s) => s.id === id)?.label ?? id;

/** Short text of a changed element field (before → after), in the words the inspector uses. */
function fieldText(f: FieldChange, before: Setup, after: Setup, inst: Instance): string[] {
  const part = (s: Setup, id: unknown) => (typeof id === 'string' ? partName({ part: id } as Instance, s) ?? id : fmtValue(id));
  switch (f.field) {
    case 'params':
      return paramChanges(f.before, f.after, typeOf(inst.type, after)?.params ?? []).map((c) => `${c.name} ${c.before} → ${c.after}`);
    case 'part': return [`part ${part(before, f.before)} → ${part(after, f.after)}`];
    case 'stage': return [`stage ${stageLabel(before, String(f.before))} → ${stageLabel(after, String(f.after))}`];
    case 'line': return [`line ${before.lines.find((l) => l.id === f.before)?.label ?? fmtValue(f.before)} → ${after.lines.find((l) => l.id === f.after)?.label ?? fmtValue(f.after)}`];
    case 'flip': return [`flip ${f.before ? 'yes' : 'no'} → ${f.after ? 'yes' : 'no'}`];
    case 'terminatedPorts': return [`50 Ω terminated ports ${list(f.before)} → ${list(f.after)}`];
    case 'catalogue part': return [`catalogue part: ${f.before} → ${f.after}`];
    case 'serial': case 'label': return [`${f.field} ${fmtValue(f.before)} → ${fmtValue(f.after)}`];
    case 'portLabels': return ['port names changed'];
    case 'measured': return ['measured data changed'];
    case 'attachments': return ['attachments changed'];
    case 'notes': return ['notes changed'];
    default: return [`${f.field} ${fmtValue(f.before)} → ${fmtValue(f.after)}`];
  }
}
const list = (v: unknown) => (Array.isArray(v) && v.length ? v.join(', ') : '∅');

function connText(c: Connection, setup: Setup): string {
  const end = (r: Connection['from']) => {
    const inst = setup.components.find((x) => x.id === r.component);
    return `${inst ? inst.label || inst.id : r.component}:${r.port}`;
  };
  return `wire ${end(c.from)} – ${end(c.to)}`;
}

function connFieldText(f: FieldChange, before: Setup, after: Setup, id: string): string {
  const cable = (s: Setup, id: unknown) => (typeof id === 'string' ? s.cables.find((x) => x.id === id)?.name ?? id : '∅');
  switch (f.field) {
    case 'ends': {
      const old = before.connections.find((x) => x.id === id);
      return `was ${old ? connText(old, before).replace(/^wire /, '') : String(f.before)}`;
    }
    case 'cable part': return `cable ${cable(before, f.before)} → ${cable(after, f.after)}`;
    case 'cable definition': return `cable ${cable(after, f.before)} edited: ${f.after}`;
    case 'cable notes': return 'cable notes changed';
    default: return `${f.field} ${fmtValue(f.before)} → ${fmtValue(f.after)}`;
  }
}

function defItem(d: DefinitionChange, before: Setup, after: Setup): { name: string; detail?: string } {
  const names: Record<DefinitionChange['what'], string> = { 'custom type': 'custom type', cable: 'cable type', line: 'line', stage: 'stage' };
  const used = d.what === 'custom type'
    ? after.components.filter((c) => c.type === d.id).length || before.components.filter((c) => c.type === d.id).length
    : 0;
  const name = `${names[d.what]} ${d.name}${used ? ` (${used} element${used === 1 ? '' : 's'})` : ''}`;
  return d.kind === 'changed' ? { name, detail: d.details.join('; ') } : { name };
}

/**
 * The diff as groups: one per line (in the order of Setup.lines, then lines only the old version had), "Other" for
 * elements and wires without a line, and "Definitions" for custom types, cable types, lines and stages.
 * A wire belongs to the line of its first end that has one. Items keep the setup's element order: added and
 * changed ones as in `after`, removed ones (from `before`) after them.
 */
export function diffGroups(before: Setup, after: Setup, diff: SetupDiff = diffSetups(before, after)): DiffGroup[] {
  const groups = new Map<string, DiffItem[]>();
  const lineIds = [...after.lines.map((l) => l.id), ...before.lines.filter((l) => !after.lines.some((x) => x.id === l.id)).map((l) => l.id)];
  const lineTitle = (id: string | undefined) => (id ? after.lines.find((l) => l.id === id)?.label ?? before.lines.find((l) => l.id === id)?.label ?? id : OTHER_GROUP);
  const add = (line: string | undefined, item: DiffItem) => {
    const key = line && lineIds.includes(line) ? line : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  };
  const lineOfConn = (c: Connection, s: Setup) =>
    [c.from.component, c.to.component].map((id) => s.components.find((x) => x.id === id)?.line).find(Boolean);

  for (const inst of after.components) {
    const d = diff.components[inst.id];
    if (!d) continue;
    const stage = `(${stageLabel(after, inst.stage)})`;
    if (d.kind === 'added') {
      const p = partName(inst, after);
      add(inst.line, { mark: '+', name: `${elementName(inst, after)} ${stage}${p ? `, ${p}` : ''}`, ref: { kind: 'component', id: inst.id } });
    } else if (d.kind === 'changed') {
      const bits = (d.fields ?? []).flatMap((f) => fieldText(f, before, after, inst));
      add(inst.line, { mark: '~', name: elementName(inst, after), detail: bits.join('; '), ref: { kind: 'component', id: inst.id } });
    }
  }
  for (const inst of before.components) {
    if (diff.components[inst.id]?.kind === 'removed') add(inst.line, { mark: '-', name: `${elementName(inst, before)} (${stageLabel(before, inst.stage)})` });
  }

  const ac = new Map(after.connections.map((c) => [c.id, c]));
  for (const c of after.connections) {
    const d = diff.connections[c.id];
    if (!d) continue;
    const ref = { kind: 'connection' as const, id: c.id };
    if (d.kind === 'added') add(lineOfConn(c, after), { mark: '+', name: connText(c, after), ref });
    else if (d.kind === 'changed') {
      const bits = (d.fields ?? []).map((f) => connFieldText(f, before, after, c.id));
      add(lineOfConn(c, after), { mark: '~', name: connText(c, after), detail: bits.join('; '), ref });
    }
  }
  for (const c of before.connections) {
    if (diff.connections[c.id]?.kind === 'removed' && !ac.has(c.id)) add(lineOfConn(c, before), { mark: '-', name: connText(c, before) });
  }

  const out: DiffGroup[] = [];
  for (const id of lineIds) if (groups.has(id)) out.push({ title: lineTitle(id), items: groups.get(id)! });
  if (groups.has('')) out.push({ title: OTHER_GROUP, items: groups.get('')! });
  const defs = Object.values(diff.definitions ?? {});
  if (defs.length) {
    const mark = (k: DefinitionChange['kind']): DiffMark => (k === 'added' ? '+' : k === 'removed' ? '-' : '~');
    out.push({ title: DEFINITIONS_GROUP, items: defs.map((d) => ({ mark: mark(d.kind), ...defItem(d, before, after) })) });
  }
  return out;
}

/** One line of counts, e.g. "elements: 1 added, 2 changed · wires: 1 removed · definitions: 1 changed". */
export function diffSummary(diff: SetupDiff): string {
  const count = (rec: Record<string, { kind: string }>) => {
    const n = { added: 0, removed: 0, changed: 0 };
    for (const v of Object.values(rec)) n[v.kind as keyof typeof n]++;
    return (['added', 'removed', 'changed'] as const).filter((k) => n[k]).map((k) => `${n[k]} ${k}`).join(', ');
  };
  const parts = ([['elements', diff.components], ['wires', diff.connections], ['definitions', diff.definitions ?? {}]] as const)
    .map(([name, rec]) => [name, count(rec)] as const).filter(([, t]) => t);
  return parts.length ? parts.map(([n, t]) => `${n}: ${t}`).join(' · ') : 'No hardware changes.';
}

export interface DiffTextOptions {
  /** Markdown for pull-request comments (default: plain text). */
  markdown?: boolean;
  /** Names of the two compared versions, shown in the heading (e.g. file names or a git revision). */
  names?: [string, string];
}

/**
 * The diff of two setups as text, grouped by line. Plain text:
 *
 *     elements: 1 added, 1 changed
 *
 *     Out 3
 *       + isolator ISO-2 (4 K)
 *       ~ attenuator A3 changed: Attenuation 20 dB → 23 dB
 *
 * "+" added, "-" removed, "~" changed. Ends with a newline. With nothing changed: "No hardware changes."
 */
export function formatDiff(before: Setup, after: Setup, opts: DiffTextOptions = {}): string {
  const diff = diffSetups(before, after);
  const groups = diffGroups(before, after, diff);
  const summary = diffSummary(diff);
  const [nb, na] = opts.names ?? [];
  const lines: string[] = [];
  if (opts.markdown) {
    lines.push('### Setup changes');
    if (nb && na) lines.push('', `\`${nb}\` → \`${na}\``);
    lines.push('', summary);
    const word = { '+': 'added', '-': 'removed', '~': 'changed' } as const;
    for (const g of groups) {
      lines.push('', `**${g.title}**`, '');
      for (const it of g.items) lines.push(`- **${word[it.mark]}**: ${it.name}${it.detail ? ` — ${it.detail}` : ''}`);
    }
  } else {
    if (nb && na) lines.push(`${nb} → ${na}`);
    lines.push(summary);
    for (const g of groups) {
      lines.push('', g.title);
      for (const it of g.items) lines.push(`  ${it.mark} ${it.name}${it.mark === '~' ? ' changed' : ''}${it.detail ? `: ${it.detail}` : ''}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
