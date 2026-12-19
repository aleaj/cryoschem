/**
 * Offered when a Touchstone file is dropped on the empty canvas: create a component type with the file's N RF ports,
 * a catalogue part holding the file as vendor data, and one element at the drop point (library/fromTouchstone.ts).
 * Nothing changes until "Create" (one undo step). Same look as the other small dialogs (dsf-*).
 */
import { useState } from 'react';
import { createFromTouchstone, fileStem, touchstoneLayoutText } from '../library/fromTouchstone';
import { allCategories } from '../model/categories';
import { formatFreqRange } from '../model/touchstoneAttach';
import type { Setup } from '../model/types';

export interface TouchstoneTypeRequest {
  fileName: string;
  text: string;
  nPorts: number;
  points: number;
  fMinHz: number;
  fMaxHz: number;
  refNote?: string;
  /** Drop point, flow coordinates. */
  at: { x: number; y: number };
}

interface Props {
  setup: Setup;
  req: TouchstoneTypeRequest;
  update: (fn: (s: Setup) => Setup) => void;
  onDone: (instId: string, text: string) => void;
  onClose: () => void;
}

export function TouchstoneTypeDialog({ setup, req, update, onDone, onClose }: Props) {
  const categories = allCategories(setup);
  const [name, setName] = useState(() => fileStem(req.fileName));
  const [category, setCategory] = useState('Custom');
  const [newCat, setNewCat] = useState(() => !categories.includes('Custom'));
  const [error, setError] = useState<string>();

  const input = () => ({ fileName: req.fileName, text: req.text, nPorts: req.nPorts, name, category, at: req.at });
  const create = () => {
    const r = createFromTouchstone(setup, input());
    if ('error' in r) { setError(r.error); return; }
    const inp = input();
    update((s) => { const q = createFromTouchstone(s, inp); return 'error' in q ? s : q.setup; });
    onDone(r.instId, `Created the type "${name.trim()}" (${req.nPorts} RF port${req.nPorts > 1 ? 's' : ''}), a part holding ${req.fileName} as its vendor S-parameters, and one element.`);
  };

  return (
    <div className="dsf-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dsf-dialog" role="dialog" aria-label="New component type from a Touchstone file"
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <h3>New component type from {req.fileName}</h3>
        <p className="small muted">
          {req.nPorts}-port data, {req.points} point{req.points > 1 ? 's' : ''}, {formatFreqRange(req.fMinHz, req.fMaxHz)}.
          Creates a component type with {req.nPorts} RF port{req.nPorts > 1 ? 's' : ''} ({touchstoneLayoutText(req.nPorts)}), a catalogue
          part that holds the file as its vendor S-parameters (used by the simulation), and one element here. Ports, symbol
          and parameters can be changed later in the type editor.
        </p>
        {req.refNote && <p className="small muted">Note: {req.refNote}</p>}
        <label className="small">Type name
          <input value={name} autoFocus spellCheck={false} style={{ width: '100%', boxSizing: 'border-box' }}
            onChange={(e) => { setName(e.target.value); setError(undefined); }}
            onKeyDown={(e) => { if (e.key === 'Enter') create(); }} />
        </label>
        <label className="small">Category
          <select value={newCat ? '__new__' : category} onChange={(e) => {
            if (e.target.value === '__new__') { setNewCat(true); setCategory(''); } else { setNewCat(false); setCategory(e.target.value); }
          }}>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="__new__">New category…</option>
          </select>
          {newCat && (
            <input value={category} placeholder="Custom" aria-label="New category name" spellCheck={false}
              onChange={(e) => setCategory(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} />
          )}
        </label>
        {error && <div className="error small">{error}</div>}
        <div className="dsf-actions">
          <button className="tbtn primary" disabled={!name.trim()} onClick={create}>Create</button>
          <button className="tbtn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
