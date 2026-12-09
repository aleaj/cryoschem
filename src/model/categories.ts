/**
 * Category colours (Setup.categories): an optional display colour per palette category, built-in or user-defined
 * palette group decoration only (the canvas colours come from tags, model/tags.ts). Pure helpers, Setup → Setup.
 * Not a hardware change in the diff.
 */
import { BUILTIN_CATEGORIES } from '../library/componentTypes';
import type { CategoryDef, Setup } from './types';

/**
 * Colours offered in the UI: the Okabe–Ito palette (Okabe & Ito, "Color Universal Design", 2008), which stays
 * distinguishable for the common colour-vision deficiencies. Its yellow (#f0e442) is left out: too light for
 * thin strokes on a white canvas.
 */
export const CATEGORY_SWATCHES: { name: string; color: string }[] = [
  { name: 'Orange', color: '#e69f00' },
  { name: 'Sky blue', color: '#56b4e9' },
  { name: 'Bluish green', color: '#009e73' },
  { name: 'Blue', color: '#0072b2' },
  { name: 'Vermillion', color: '#d55e00' },
  { name: 'Reddish purple', color: '#cc79a7' },
];

const HEX_RE = /^#[0-9a-f]{6}$/;

/** "#ABC" / "#AABBCC" → "#aabbcc"; undefined if not a hex colour. */
export function normalizeColor(c: string): string | undefined {
  const s = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return HEX_RE.test(s) ? s : undefined;
}

export const isBuiltinCategory = (name: string) => (BUILTIN_CATEGORIES as readonly string[]).includes(name);

/** Colour of a category, or undefined. */
export function categoryColor(setup: Pick<Setup, 'categories'>, name: string): string | undefined {
  return setup.categories?.find((c) => c.name === name)?.color;
}

const byName = (a: CategoryDef, b: CategoryDef) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Store a sorted, non-empty list, or drop the field. */
function withList(setup: Setup, list: CategoryDef[]): Setup {
  const out: Setup = { ...setup, categories: [...list].sort(byName) };
  if (!list.length) delete out.categories;
  return out;
}

/**
 * Set (or with `color` undefined, remove) the colour of a category. Returns the same object when nothing
 * changes. Throws for an empty name or an invalid colour (validate before calling inside a state updater).
 */
export function setCategoryColor(setup: Setup, name: string, color: string | undefined): Setup {
  const n = name.trim();
  if (!n) throw new Error('Category name is empty.');
  const list = setup.categories ?? [];
  if (color === undefined) {
    if (!list.some((c) => c.name === n)) return setup;
    return withList(setup, list.filter((c) => c.name !== n));
  }
  const col = normalizeColor(color);
  if (!col) throw new Error(`"${color}" is not a colour of the form #rrggbb.`);
  if (list.some((c) => c.name === n && c.color === col)) return setup;
  return withList(setup, [...list.filter((c) => c.name !== n), { name: n, color: col }]);
}

/** Every category name in use: built-ins (in palette order), then user categories of custom types and coloured ones (sorted). */
export function allCategories(setup: Pick<Setup, 'categories' | 'customTypes'>): string[] {
  const builtin: string[] = [...BUILTIN_CATEGORIES];
  const extra = new Set<string>();
  (setup.customTypes ?? []).forEach((t) => { if (!builtin.includes(t.category)) extra.add(t.category); });
  (setup.categories ?? []).forEach((c) => { if (!builtin.includes(c.name)) extra.add(c.name); });
  return [...builtin, ...[...extra].sort((a, b) => a.localeCompare(b))];
}

/** Why a rename cannot be done (readable), or undefined if it can. */
export function renameCategoryProblem(setup: Setup, from: string, to: string): string | undefined {
  const t = to.trim();
  if (isBuiltinCategory(from)) return `"${from}" is a built-in category and cannot be renamed.`;
  if (!t) return 'The new name is empty.';
  if (!(setup.customTypes ?? []).some((d) => d.category === from) && !setup.categories?.some((c) => c.name === from)) {
    return `There is no category "${from}".`;
  }
  return undefined;
}

/**
 * Rename a user category: every custom type in it moves to `to`, and its colour goes along. Renaming onto an
 * existing category merges the two; the target keeps its own colour if it has one. Throws if not allowed
 * (renameCategoryProblem). Returns the same object for a no-op rename.
 */
export function renameCategory(setup: Setup, from: string, to: string): Setup {
  const problem = renameCategoryProblem(setup, from, to);
  if (problem) throw new Error(problem);
  const t = to.trim();
  if (t === from) return setup;
  const types = setup.customTypes?.map((d) => (d.category === from ? { ...d, category: t } : d));
  let out: Setup = types ? { ...setup, customTypes: types } : setup;
  const fromColor = categoryColor(setup, from);
  if (fromColor !== undefined) {
    out = setCategoryColor(out, from, undefined);
    if (categoryColor(out, t) === undefined) out = setCategoryColor(out, t, fromColor);
  }
  return out;
}

/** Relative luminance (WCAG 2) of "#rrggbb". */
function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG contrast ratio of a colour against white (1…21). Used to warn about colours too light for thin lines. */
export function contrastOnWhite(hex: string): number {
  const c = normalizeColor(hex);
  return c ? 1.05 / (luminance(c) + 0.05) : 1;
}
