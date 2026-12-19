/** Find an element by label, serial number, part, type, line, tag or notes (Ctrl+F). Search: model/find.ts. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { findElements } from '../model/find';
import type { Setup } from '../model/types';
import { Icon } from './icons';

const SHOWN = 12;

export function FindBox({ setup, onPick, onClose }: { setup: Setup; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [k, setK] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => findElements(setup, q, SHOWN), [setup, q]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setK(0); }, [q]);
  const pick = (i: number) => { const h = hits[i]; if (h) onPick(h.id); };
  return (
    <div className="findbox" role="search" onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // Esc from anywhere in the box (also a focused result); Ctrl+F again goes back to the input, not the browser's find.
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); input.current?.focus(); input.current?.select(); }
      }}>
      <label className="findbox-input">
        <Icon name="search" />
        <input ref={input} value={q} placeholder="Find: label, s/n, part, type, line…" aria-label="Find an element"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setK((x) => Math.max(0, Math.min(x + 1, hits.length - 1))); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setK((x) => Math.max(x - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); pick(k); }
          }} />
        <button className="findbox-x" onClick={onClose} aria-label="Close" title="Close (Esc)">×</button>
      </label>
      {q.trim() && (
        <div className="findbox-list" role="listbox">
          {hits.length === 0 && <div className="findbox-none">No element matches.</div>}
          {hits.map((h, i) => (
            <button key={h.id} role="option" aria-selected={i === k} className={i === k ? 'on' : undefined}
              onMouseEnter={() => setK(i)} onClick={() => pick(i)}>
              <b>{h.title}</b><span>{h.detail}</span>
            </button>
          ))}
          {hits.length === SHOWN && <div className="findbox-none">More matches: type more to narrow down.</div>}
        </div>
      )}
    </div>
  );
}
