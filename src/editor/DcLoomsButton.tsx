import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

/** Toolbar button with a small popover form: number of looms and twisted pairs per loom. */
export function DcLoomsButton({ onInsert }: { onInsert: (looms: number, pairs: number) => void }) {
  const [open, setOpen] = useState(false);
  const [looms, setLooms] = useState(2);
  const [pairs, setPairs] = useState(12);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', key, true); };
  }, [open]);

  const valid = Number.isInteger(looms) && looms >= 1 && looms <= 20 && Number.isInteger(pairs) && pairs >= 1 && pairs <= 200;
  return (
    <div className="popwrap" ref={ref}>
      <button className={`tbtn${open ? ' on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}
        title="Insert twisted-pair DC looms: a breakout box at the top stage, a thermal anchor at every stage below, a breakout at the bottom"><Icon name="looms" />DC looms…</button>
      {open && (
        <form className="popover" aria-label="Insert DC looms" onSubmit={(e) => { e.preventDefault(); if (valid) { onInsert(looms, pairs); setOpen(false); } }}>
          <div className="pop-title">Insert twisted-pair DC looms</div>
          <label className="field"><span className="flabel">Number of looms</span>
            <input type="number" min={1} max={20} step={1} value={looms} autoFocus onChange={(e) => setLooms(Number(e.target.value))} /></label>
          <label className="field"><span className="flabel">Twisted pairs per loom</span>
            <input type="number" min={1} max={200} step={1} value={pairs} onChange={(e) => setPairs(Number(e.target.value))} /></label>
          <div className="hint">One column per loom, placed right of the existing elements. Cable material is left unspecified.</div>
          <div className="btnrow">
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
            <button type="submit" className="primary" disabled={!valid}>Insert</button>
          </div>
        </form>
      )}
    </div>
  );
}
