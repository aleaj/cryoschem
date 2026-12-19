/**
 * Find elements by text (the editor's find box, Ctrl+F): label, id, type, part (manufacturer, model), serial number,
 * line, stage, tags and notes. Every word of the query must match somewhere (case-insensitive); results are ranked
 * by where the first word matched (label and serial before notes). Dashes match each other (4-8 finds 4–8 GHz), and so do
 * look-alike symbols (µ/μ, Ω/Ω: Unicode NFKC).
 */
import { typeOf } from '../library/registry';
import { partOf } from './resolve';
import type { Instance, Setup } from './types';

export interface FindHit {
  id: string;
  /** What to show: label (or type name) and the field that matched when it is not the label. */
  title: string;
  detail: string;
}

/** Searchable fields of an element, most specific first (the order ranks the hits). */
function fields(c: Instance, s: Setup): { name: string; text: string }[] {
  const t = typeOf(c.type, s);
  const p = partOf(c, s);
  const line = c.line ? s.lines.find((l) => l.id === c.line) : undefined;
  const stage = s.stages.find((st) => st.id === c.stage);
  const tags = (c.tags ?? []).map((id) => s.tags?.find((x) => x.id === id)?.name).filter(Boolean).join(' ');
  return [
    { name: 'label', text: c.label ?? '' },
    { name: 'serial', text: c.serial ? `s/n ${c.serial}` : '' },
    { name: 'id', text: c.id },
    { name: 'part', text: p ? [p.manufacturer, p.model].filter(Boolean).join(' ') : '' },
    { name: 'type', text: t?.name ?? c.type },
    { name: 'line', text: line?.label ?? '' },
    { name: 'stage', text: stage ? `${stage.label} ${stage.temperature}` : c.stage },
    { name: 'tags', text: tags },
    { name: 'notes', text: c.notes ?? '' },
  ].filter((f) => f.text);
}

/** Lower case, NFKC, every dash or minus sign as '-'. */
const norm = (t: string) => t.normalize('NFKC').toLowerCase().replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, '-');

export function findElements(setup: Setup, query: string, limit = 50): FindHit[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: (FindHit & { rank: number; order: number })[] = [];
  setup.components.forEach((c, order) => {
    const fs = fields(c, setup);
    const lower = fs.map((f) => norm(f.text));
    if (!words.every((w) => lower.some((t) => t.includes(w)))) return;
    const rank = lower.findIndex((t) => t.includes(words[0]));
    const t = typeOf(c.type, setup);
    const title = c.label?.trim() || t?.name || c.id;
    const shown = fs[rank];
    const where = [t?.name ?? c.type, setup.stages.find((st) => st.id === c.stage)?.label ?? c.stage].join(', ');
    const detail = shown && shown.name !== 'label' && shown.name !== 'type' && shown.name !== 'stage'
      ? `${where} · ${shown.name === 'serial' || shown.name === 'part' ? shown.text : `${shown.name}: ${shown.text.length > 40 ? `${shown.text.slice(0, 39)}…` : shown.text}`}`
      : where;
    hits.push({ id: c.id, title, detail, rank, order });
  });
  hits.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return hits.slice(0, limit).map(({ id, title, detail }) => ({ id, title, detail }));
}
