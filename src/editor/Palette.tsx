import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type Ref } from 'react';
import { mergeLibrary, parseComponentLibrary, libraryFromSetup, serializeComponentLibrary, type MergeResult } from '../library/componentLibrary';
import { allTypes, removeCustomType, slugifyTypeId, upsertCustomType } from '../library/registry';
import {
  allCategories, categoryColor, isBuiltinCategory, renameCategory, renameCategoryProblem, setCategoryColor,
} from '../model/categories';
import type { ComponentType, Setup } from '../model/types';
import { SymbolSvg } from '../symbols/Symbol';
import { CategoryColorPicker } from './CategoryColorPicker';
import { ComponentEditor, draftFromBuiltin, draftFromCustom, newDraft, type EditorInit } from './ComponentEditor';
import { Icon } from './icons';
import './componentEditor.css';

export const DND_MIME = 'application/x-cryoschem-type';

interface Props {
  setup: Setup;
  update: (fn: (s: Setup) => Setup, coalesce?: string) => void;
  /** Click or Enter on an item adds one in the middle of the view (also for touch screens without drag and drop). */
  onAdd?: (typeId: string) => void;
}

type Notice = { kind: 'info' | 'error'; title: string; lines?: string[] } | null;
type Menu =
  | { kind: 'type'; x: number; y: number; type: ComponentType }
  | { kind: 'group'; x: number; y: number; cat: string }
  | null;

const COLLAPSED_KEY = 'cryoschem:palette:collapsed';

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function pickTextFile(accept: string): Promise<{ name: string; text: string } | undefined> {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; resolve(f ? { name: f.name, text: await f.text() } : undefined); };
    i.click();
  });
}

/** "type:foo" → "type foo" for the import summary. */
const keyText = (k: string) => { const i = k.indexOf(':'); return i < 0 ? k : `${k.slice(0, i)} ${k.slice(i + 1)}`; };

function importSummary(name: string, r: MergeResult): Notice {
  const renamed = Object.entries(r.renamed);
  const renamedKeys = new Set(renamed.map(([k, v]) => `${k.slice(0, k.indexOf(':'))}:${v}`));
  const plainAdded = r.added.filter((k) => !renamedKeys.has(k));
  const lines: string[] = [];
  if (plainAdded.length) lines.push(`Added (${plainAdded.length}): ${plainAdded.map(keyText).join(', ')}`);
  if (renamed.length) lines.push(`Added under a new id, because the id was taken by a different definition (${renamed.length}): ${renamed.map(([k, v]) => `${keyText(k)} → ${v}`).join(', ')}`);
  if (r.skipped.length) lines.push(`Skipped, identical to an existing entry (${r.skipped.length}): ${r.skipped.map(keyText).join(', ')}`);
  if (r.keptColours.length) {
    lines.push(`Kept the existing colour of ${r.keptColours.length} categor${r.keptColours.length === 1 ? 'y' : 'ies'}: ${r.keptColours.map((c) => `${c.category} (kept ${c.kept}, file has ${c.imported})`).join(', ')}`);
  }
  if (!lines.length) lines.push('The file contains no custom types, parts or cables.');
  return { kind: 'info', title: `Imported ${name}`, lines };
}

function loadCollapsed(): Set<string> {
  try { const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []); }
  catch { return new Set(); }
}

const matches = (t: ComponentType, q: string) =>
  [t.name, t.category, t.id, t.description ?? ''].some((s) => s.toLowerCase().includes(q));

export function Palette({ setup, update, onAdd }: Props) {
  const types = useMemo(() => allTypes(setup), [setup]);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  // Any number of categories: built-ins in their order, then user categories (sorted). Empty groups are hidden.
  const groups = useMemo(() => allCategories(setup)
    .map((cat) => ({ cat, color: categoryColor(setup, cat), items: types.filter((t) => t.category === cat && (!q || matches(t, q))) }))
    .filter((g) => g.items.length), [types, setup, q]);
  const nCustom = setup.customTypes?.length ?? 0;

  const [collapsed, setCollapsed] = useState(loadCollapsed);
  useEffect(() => { try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed].sort())); } catch { /* ignore */ } }, [collapsed]);
  const toggle = (cat: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(cat)) n.delete(cat); else n.add(cat); return n; });

  const [notice, setNotice] = useState<Notice>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [editing, setEditing] = useState<EditorInit | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const outside = (e: Event) => { if (!menuRef.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', outside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', key);
    };
  }, [menu]);

  const place = (e: ReactMouseEvent, w: number, h: number) => ({
    x: Math.max(4, Math.min(e.clientX, window.innerWidth - w - 8)), y: Math.max(4, Math.min(e.clientY, window.innerHeight - h - 8)),
  });
  const openTypeMenu = (e: ReactMouseEvent, type: ComponentType) => {
    e.preventDefault(); e.stopPropagation();
    setMenu({ kind: 'type', ...place(e, 190, 110), type });
  };
  const openGroupMenu = (e: ReactMouseEvent, cat: string) => {
    e.preventDefault(); e.stopPropagation();
    setMenu({ kind: 'group', ...place(e, 236, 230), cat });
  };

  const customDef = (id: string) => setup.customTypes?.find((d) => d.id === id);

  const doImport = async () => {
    const f = await pickTextFile('.json,application/json');
    if (!f) return;
    try {
      const lib = parseComponentLibrary(f.text);
      const result = mergeLibrary(setup, lib);
      if (result.added.length) update(() => result.setup);
      setNotice(importSummary(f.name, result));
    } catch (err) {
      setNotice({ kind: 'error', title: `Could not import ${f.name}`, lines: [(err as Error).message] });
    }
  };

  const doExport = () => download('components.json', serializeComponentLibrary(libraryFromSetup(setup)));

  const doDuplicate = (id: string) => {
    const def = customDef(id);
    if (!def) return;
    const name = `${def.name} (copy)`;
    const copy = { ...def, id: slugifyTypeId(name, setup), name };
    try {
      upsertCustomType(setup, copy); // validate before touching the document
      update((s) => { try { return upsertCustomType(s, { ...copy, id: slugifyTypeId(name, s) }); } catch { return s; } });
      setNotice({ kind: 'info', title: `Duplicated "${def.name}" as "${copy.id}".` });
    } catch (err) {
      setNotice({ kind: 'error', title: 'Could not duplicate', lines: [(err as Error).message] });
    }
  };

  const doDelete = (id: string) => {
    try {
      removeCustomType(setup, id); // throws a readable message if the type is in use
      update((s) => { try { return removeCustomType(s, id); } catch { return s; } });
      setNotice({ kind: 'info', title: `Deleted type "${id}" (Undo restores it).` });
    } catch (err) {
      setNotice({ kind: 'error', title: 'Could not delete', lines: [(err as Error).message] });
    }
  };

  /** Set or clear a category colour. `coalesce`: colour-input drags merge into one undo step. */
  const setColour = (cat: string, color: string | undefined, coalesce?: string) =>
    update((s) => { try { return setCategoryColor(s, cat, color); } catch { return s; } }, coalesce);

  const doRename = (from: string, to: string): string | undefined => {
    const problem = renameCategoryProblem(setup, from, to);
    if (problem) return problem;
    const t = to.trim();
    update((s) => (renameCategoryProblem(s, from, t) ? s : renameCategory(s, from, t)));
    setCollapsed((c) => { if (!c.has(from)) return c; const n = new Set(c); n.delete(from); n.add(t); return n; });
    setNotice({ kind: 'info', title: `Renamed category "${from}" to "${t}" (Undo restores it).` });
    return undefined;
  };

  return (
    <aside className="palette" aria-label="Component palette">
      <div className="pal-head">
        <div className="panel-title">Components</div>
        <div className="pal-actions">
          <button className="sm" onClick={() => setEditing(newDraft(setup))} title="Define a new component type"><Icon name="plus" size={14} />New type</button>
          <button className="sm" onClick={doImport} title="Merge custom types, parts, cables and category colours from a component library or setup file (.json)"><Icon name="import" size={14} />Import</button>
          {nCustom > 0 && <button className="sm" onClick={doExport}
            title={nCustom ? 'Download the custom types, their parts, all cable parts and the colours of their categories as components.json' : 'No custom types in this setup to export'}><Icon name="export" size={14} />Export</button>}
        </div>
        <label className="pal-search">
          <Icon name="search" size={14} />
          <input type="search" value={query} placeholder="Search components" aria-label="Search components"
            onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
              // Enter adds the first match (search, Enter, search, Enter … builds a line without the mouse).
              else if (e.key === 'Enter' && onAdd && q && groups[0]) { e.preventDefault(); onAdd(groups[0].items[0].id); }
            }} />
        </label>
      </div>

      <div className="pal-scroll">
        {notice && (
          <div className={`pal-notice ${notice.kind}`} role="status">
            <button className="pal-x" onClick={() => setNotice(null)} title="Dismiss" aria-label="Dismiss"><Icon name="clear" size={12} /></button>
            <div className="pal-notice-title">{notice.title}</div>
            {notice.lines?.map((l, i) => <div key={i} className="pal-notice-line">{l}</div>)}
          </div>
        )}

        {groups.length === 0 && <div className="pal-empty">No component matches “{query}”.</div>}

        {groups.map(({ cat, color, items }) => {
          const open = !!q || !collapsed.has(cat);
          return (
            <section key={cat} className={`pcat${open ? '' : ' closed'}`}>
              <div className="pcat-head" onContextMenu={(e) => openGroupMenu(e, cat)}>
                <button className="pcat-toggle" onClick={() => toggle(cat)} aria-expanded={open} title={open ? 'Collapse' : 'Expand'} disabled={!!q}>
                  <Icon name="chevron" size={12} className="icon chev" />
                  {color && <span className="chip" style={{ background: color }} />}
                  <span className="pcat-name">{cat}</span>
                  <span className="pcat-count">{items.length}</span>
                </button>
                <button className="pcat-more" onClick={(e) => openGroupMenu(e, cat)} title="Category colour and name" aria-label={`Options for category ${cat}`}><Icon name="more" size={14} /></button>
              </div>
              {open && (
                <div className="pgrid">
                  {items.map((t) => (
                    <div key={t.id} className={`pitem${t.custom ? ' pal-custom' : ''}${color ? ' coloured' : ''}`} draggable
                      style={color ? ({ '--sym-ink': color } as CSSProperties) : undefined}
                      title={`${t.name}${t.custom ? ` (custom type "${t.id}")` : ''}${t.description ? `\n${t.description}` : ''}\nDrag onto a stage, or click to add it in the middle of the view · right-click for options`}
                      role={onAdd ? 'button' : undefined} tabIndex={onAdd ? 0 : undefined}
                      onClick={onAdd ? () => onAdd(t.id) : undefined}
                      onKeyDown={onAdd ? (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onAdd(t.id); } } : undefined}
                      onDragStart={(e) => { e.dataTransfer.setData(DND_MIME, t.id); e.dataTransfer.effectAllowed = 'move'; }}
                      onContextMenu={(e) => openTypeMenu(e, t)}>
                      <span className="psym"><SymbolSvg symbol={t.symbol} svg={t.svg} size={26} portCount={t.ports({}).length} /></span>
                      <span className="pal-name">{t.name}</span>
                      {t.custom && <span className="pal-tag">custom</span>}
                      {t.custom && (
                        <button className="pal-edit" title="Edit, duplicate or delete" draggable={false} aria-label={`Options for ${t.name}`}
                          onMouseDown={(e) => e.stopPropagation()} onClick={(e) => openTypeMenu(e, t)}><Icon name="more" size={14} /></button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
        <div className="phint">Drag onto a temperature stage, or click to add · right-click a component or a group for options</div>
      </div>

      {menu?.kind === 'type' && (
        <div ref={menuRef} className="menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <div className="menu-title">{menu.type.name}</div>
          {menu.type.custom ? (
            <>
              <button role="menuitem" onClick={() => { const d = customDef(menu.type.id); if (d) setEditing(draftFromCustom(d, setup)); setMenu(null); }}><Icon name="edit" size={14} />Edit…</button>
              <button role="menuitem" onClick={() => { doDuplicate(menu.type.id); setMenu(null); }}><Icon name="new" size={14} />Duplicate</button>
              <button role="menuitem" className="danger" onClick={() => { doDelete(menu.type.id); setMenu(null); }}><Icon name="trash" size={14} />Delete</button>
            </>
          ) : (
            <button role="menuitem" onClick={() => { setEditing(draftFromBuiltin(menu.type, setup)); setMenu(null); }}><Icon name="edit" size={14} />Customise a copy…</button>
          )}
        </div>
      )}

      {menu?.kind === 'group' && (
        <GroupMenu key={menu.cat} boxRef={menuRef} x={menu.x} y={menu.y} cat={menu.cat} color={categoryColor(setup, menu.cat)}
          nTypes={types.filter((t) => t.category === menu.cat).length}
          onColour={(c, coalesce) => setColour(menu.cat, c, coalesce)}
          onRename={(to) => { const err = doRename(menu.cat, to); if (!err) setMenu(null); return err; }} />
      )}

      {editing && (
        <ComponentEditor setup={setup} init={editing} onClose={() => setEditing(null)}
          onSave={(def, originalId, catColour) => {
            update((s) => {
              try {
                let base = s;
                if (originalId && originalId !== def.id) {
                  // Renamed (only possible while unused): replace in place to keep the stored order.
                  base = { ...s, customTypes: (s.customTypes ?? []).map((d) => (d.id === originalId ? def : d)) };
                }
                let out = upsertCustomType(base, def);
                // The category colour chosen in the editor is part of the same undo step.
                if (catColour !== undefined) out = setCategoryColor(out, def.category, catColour ?? undefined);
                return out;
              } catch { return s; }
            });
            setEditing(null);
            setCollapsed((c) => { if (!c.has(def.category)) return c; const n = new Set(c); n.delete(def.category); return n; });
            setNotice({ kind: 'info', title: `Saved type "${def.name}" (${def.id}) in "${def.category}".` });
          }} />
      )}
    </aside>
  );
}

/** Group (category) menu: colour swatches + custom colour, rename (user categories). */
const GroupMenu = ({ boxRef, x, y, cat, color, nTypes, onColour, onRename }: {
  boxRef: Ref<HTMLDivElement>; x: number; y: number; cat: string; color?: string; nTypes: number;
  onColour: (c: string | undefined, coalesce?: string) => void; onRename: (to: string) => string | undefined;
}) => {
  const [name, setName] = useState(cat);
  const [err, setErr] = useState<string>();
  const builtin = isBuiltinCategory(cat);
  return (
    <div ref={boxRef} className="menu group-menu" style={{ left: x, top: y }} role="dialog" aria-label={`Category ${cat}`}>
      <div className="menu-title">{cat} <span className="muted">· {nTypes} type{nTypes === 1 ? '' : 's'}{builtin ? ' · built-in' : ''}</span></div>
      <div className="menu-sec">
        <div className="menu-label">Colour on the canvas</div>
        <CategoryColorPicker value={color} onChange={(c, live) => onColour(c, live ? `catcolor:${cat}` : undefined)} />
      </div>
      {!builtin && (
        <form className="menu-sec" onSubmit={(e) => { e.preventDefault(); setErr(onRename(name)); }}>
          <div className="menu-label">Rename category</div>
          <div className="row">
            <input value={name} onChange={(e) => { setName(e.target.value); setErr(undefined); }} aria-label="New category name" />
            <button type="submit" className="sm" disabled={!name.trim() || name.trim() === cat}>Rename</button>
          </div>
          <div className="hint">Moves every custom type of this category; an existing name merges the two.</div>
          {err && <div className="error">{err}</div>}
        </form>
      )}
    </div>
  );
};


