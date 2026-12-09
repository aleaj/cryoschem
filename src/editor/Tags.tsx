/**
 * Tags UI (model/tags.ts): the "Tags" flyout of the element and wire right-click menus, the colour chip, and the
 * tags panel of the setup inspector (list, rename, recolour, delete, count, highlight filter).
 */
import { useState } from 'react';
import { CATEGORY_SWATCHES } from '../model/categories';
import {
  allTagged, assignTag, createTag, deleteTag, recolourTag, renameTag, tagCount, tagProblem, toggleTag, type TagTargets,
} from '../model/tags';
import type { Setup, TagDef } from '../model/types';
import { CategoryColorPicker } from './CategoryColorPicker';
import { Icon } from './icons';

type Update = (fn: (s: Setup) => Setup, coalesce?: string) => void;

export const TagChip = ({ color }: { color: string }) => <span className="chip" style={{ background: color }} />;

/** Name + colour form that creates a tag. `onCreate` runs the (single) undo step. */
function NewTagForm({ setup, onCreate, submitLabel }: {
  setup: Setup; onCreate: (name: string, color: string) => void; submitLabel: string;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(CATEGORY_SWATCHES[0].color);
  const problem = name.trim() ? tagProblem(setup, name) : undefined;
  const submit = () => { if (name.trim() && !problem) onCreate(name.trim(), color); };
  return (
    <form className="tagform" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input value={name} placeholder="Tag name (person, experiment…)" aria-label="New tag name" autoFocus onChange={(e) => setName(e.target.value)} />
      <CategoryColorPicker value={color} allowNone={false} label="Tag colour" onChange={(c) => c && setColor(c)} />
      {problem && <div className="error">{problem}</div>}
      <button type="submit" className="sm" disabled={!name.trim() || !!problem}>{submitLabel}</button>
    </form>
  );
}

/** Flyout content of "Tags" in the right-click menus: checklist of existing tags, and "New tag…". */
export function TagSubmenu({ setup, targets, update, close }: {
  setup: Setup; targets: TagTargets; update: Update; close: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const tags = setup.tags ?? [];
  const n = (targets.components?.size ?? 0) + (targets.connections?.size ?? 0);
  const has = (t: TagDef) => {
    const items = [...setup.components.filter((c) => targets.components?.has(c.id)), ...setup.connections.filter((c) => targets.connections?.has(c.id))];
    return allTagged(setup, t.id, targets) ? 'all' : items.some((x) => x.tags?.includes(t.id)) ? 'some' : 'none';
  };
  return (
    <>
      {tags.length === 0 && <div className="hint">No tags yet. Create one to mark who or what {n > 1 ? 'these' : 'this'} belong{n > 1 ? '' : 's'} to.</div>}
      {tags.map((t) => {
        const st = has(t);
        return (
          <button key={t.id} role="menuitemcheckbox" aria-checked={st === 'all' ? true : st === 'some' ? 'mixed' : false}
            onClick={() => { update((s) => toggleTag(s, t.id, targets)); close(); }}>
            <TagChip color={t.color} />
            <span style={{ marginLeft: 6, flex: 1 }}>{t.name}</span>
            <span className="tagcheck" aria-hidden>{st === 'all' ? <Icon name="check" size={12} /> : st === 'some' ? '–' : ''}</span>
          </button>
        );
      })}
      <button role="menuitem" aria-expanded={creating} onClick={() => setCreating((c) => !c)}>＋ New tag… {creating ? '▾' : ''}</button>
      {creating && (
        <NewTagForm setup={setup} submitLabel={`Create and assign${n > 1 ? ` to ${n}` : ''}`}
          onCreate={(name, color) => {
            update((s) => {
              if (tagProblem(s, name)) return s;
              const r = createTag(s, name, color);
              return assignTag(r.setup, r.id, targets);
            });
            close();
          }} />
      )}
    </>
  );
}

function TagRow({ setup, tag, update, filter, setFilter }: {
  setup: Setup; tag: TagDef; update: Update; filter: string | null; setFilter: (id: string | null) => void;
}) {
  const [name, setName] = useState(tag.name);
  const [err, setErr] = useState<string | undefined>();
  const count = tagCount(setup, tag.id);
  const commit = () => {
    const t = name.trim();
    if (t === tag.name) { setErr(undefined); setName(tag.name); return; }
    const p = tagProblem(setup, t, tag.id);
    if (p) { setErr(p); return; }
    setErr(undefined);
    update((s) => (tagProblem(s, t, tag.id) ? s : renameTag(s, tag.id, t)));
  };
  const on = filter === tag.id;
  return (
    <div className="tagrow">
      <label className="tagcolor" title="Change colour" style={{ background: tag.color }}>
        <input type="color" value={tag.color} aria-label={`Colour of tag ${tag.name}`}
          onChange={(e) => update((s) => recolourTag(s, tag.id, e.target.value), `tagcolor:${tag.id}`)} />
      </label>
      <input className="tagname" value={name} aria-label={`Name of tag ${tag.name}`} onChange={(e) => { setName(e.target.value); setErr(undefined); }}
        onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setName(tag.name); setErr(undefined); } }} />
      <span className="n" title={`${count.components} element(s), ${count.connections} wire(s)`}>
        {count.components}<span className="muted"> el</span> {count.connections}<span className="muted"> w</span>
      </span>
      <button className={`icon-btn${on ? ' on' : ''}`} aria-pressed={on} title={on ? 'Stop highlighting' : 'Highlight: dim everything without this tag (view only)'}
        onClick={() => setFilter(on ? null : tag.id)}><Icon name="search" size={14} /></button>
      <button className="icon-btn" title="Delete tag (removed from all elements and wires)" aria-label={`Delete tag ${tag.name}`}
        onClick={() => { if (on) setFilter(null); update((s) => deleteTag(s, tag.id)); }}><Icon name="trash" size={14} /></button>
      {err && <div className="error tagerr">{err}</div>}
    </div>
  );
}

/** Body of the "Tags" section of the setup inspector. */
export function TagsPanel({ setup, update, filter, setFilter }: {
  setup: Setup; update: Update; filter: string | null; setFilter: (id: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const tags = setup.tags ?? [];
  return (
    <>
      {tags.length === 0 && <div className="hint">Tags mark parts of the setup as belonging to a person or an experiment. Right-click an element or a wire and choose Tags.</div>}
      {tags.map((t) => <TagRow key={t.id} setup={setup} tag={t} update={update} filter={filter} setFilter={setFilter} />)}
      {adding
        ? <NewTagForm setup={setup} submitLabel="Create tag" onCreate={(name, color) => {
            update((s) => (tagProblem(s, name) ? s : createTag(s, name, color).setup));
            setAdding(false);
          }} />
        : <button className="sm" onClick={() => setAdding(true)}>＋ New tag</button>}
      {filter && <div className="hint">Highlighting “{tags.find((t) => t.id === filter)?.name}”: elements and wires without it are dimmed. View only, not saved.</div>}
      <div className="hint">Tagged elements are drawn in the colour of their first tag (by name); wires in their tag colour, which wins over the cable-material colour.</div>
    </>
  );
}
