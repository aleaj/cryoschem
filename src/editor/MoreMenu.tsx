import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';

/** `group`: a small heading is drawn above the first item of each group (items of one group are adjacent). */
export interface MoreItem { label: ReactNode; title: string; onClick: () => void; group?: string }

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
            <Fragment key={i}>
              {it.group && it.group !== items[i - 1]?.group && <div className="menu-head" role="presentation">{it.group}</div>}
              {!it.group && i > 0 && items[i - 1].group && <div className="menu-sep" role="separator" />}
              <button role="menuitem" className="menuitem" title={it.title} onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
