import { SETUP_SCHEMA, type Setup } from './types';
import { migrateSetup } from './migrate';

/**
 * Deterministic JSON for git-friendly diffs:
 *  - object keys sorted
 *  - components / connections / parts / cables / customTypes sorted by id
 *  - positions rounded to 0.1 canvas units (tidy layout may place a node off the 5 px grid so that ports line up)
 *  - customTypes omitted when empty (files without custom types are unchanged)
 *  - tags (Setup.tags, and the tag id lists of elements and wires) sorted, omitted when empty
 *  - terminated ports of an element (Instance.terminatedPorts) sorted, duplicates dropped, omitted when empty
 *  - categories (category colours) and materials (wire colours) sorted by name, omitted when empty
 *  - attachments keep their order (the order the user attached them); PDFs are files in datasheets/, only their path is stored
 * Stages and lines keep their order (it is meaningful), as do ports and params inside a custom type.
 */
export function serializeSetup(setup: Setup): string {
  const norm: Setup = {
    ...setup,
    components: [...setup.components]
      .map((c) => ({
        ...c, tags: c.tags?.length ? [...c.tags].sort() : undefined, position: { x: round1(c.position.x), y: round1(c.position.y) },
        // Layout transform: omitted at its default (rotation 0, scale 1) so untransformed files are unchanged.
        rotation: c.rotation ? c.rotation : undefined,
        scale: c.scale !== undefined && c.scale !== 1 ? Math.round(c.scale * 1000) / 1000 : undefined,
        terminatedPorts: c.terminatedPorts?.length ? [...new Set(c.terminatedPorts)].sort() : undefined,
      }))
      .sort(byId),
    connections: [...setup.connections].map((c) => ({ ...c, tags: c.tags?.length ? [...c.tags].sort() : undefined })).sort(byId),
    parts: [...setup.parts].sort(byId),
    cables: [...setup.cables].sort(byId),
    customTypes: setup.customTypes?.length ? [...setup.customTypes].sort(byId) : undefined,
    categories: setup.categories?.length ? [...setup.categories].sort(byName) : undefined,
    tags: setup.tags?.length ? [...setup.tags].sort(byName) : undefined,
    materials: setup.materials?.length ? [...setup.materials].sort(byName) : undefined,
  };
  return JSON.stringify(sortKeys(norm), null, 2) + '\n';
}

export function parseSetup(text: string): Setup {
  const raw = JSON.parse(text);
  if (raw?.schema !== SETUP_SCHEMA) throw new Error(`Unsupported file: expected schema "${SETUP_SCHEMA}", got "${raw?.schema}"`);
  // Files from older versions are upgraded on load (model/migrate.ts); current files come back unchanged.
  return migrateSetup({ parts: [], cables: [], files: {}, lines: [], connections: [], ...raw } as Setup);
}

/** Round to 0.1 canvas units (and normalise -0). */
const round1 = (v: number) => Math.round(v * 10) / 10 + 0;

export const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Recursively sort object keys and drop undefined values (arrays keep their order). */
export function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as object).sort()
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}
