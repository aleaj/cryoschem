import { type ReactNode, useEffect, useRef, useState } from 'react';

export interface MoreItem { label: ReactNode; title: string; onClick: () => void }

/** Small toolbar menu for actions used rarely (keeps the toolbar on one row). */
export function MoreMenu({ items, label = 'More' }: { items: MoreItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div className="popwrap" ref={ref}>
      <button className={`tbtn${open ? ' on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" title={label}>{label} ▾</button>
      {open && (
        <div className="popover menu" role="menu">
          {items.map((it, i) => (
            <button key={i} role="menuitem" className="menuitem" title={it.title} onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
