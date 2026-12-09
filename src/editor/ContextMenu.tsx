import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface MenuItem {
  label: string;
  action: () => void;
  danger?: boolean;
  /** A submenu: the item opens a flyout with this content instead of running `action`. `close` closes the whole menu. */
  submenu?: (close: () => void) => ReactNode;
  /** Colour chip shown before the label (submenu items): a colour, or null for "no colour". */
  chip?: string | null;
}
export interface MenuState {
  x: number;   // client coordinates
  y: number;
  title?: string;
  items: MenuItem[];
}

/**
 * Small context menu at the cursor. Closes on a click outside, Escape, wheel (zoom/scroll), window resize
 * or blur. The caller also closes it when the viewport moves.
 */
export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const wheel = (e: Event) => { if (!(e.target as Element | null)?.closest?.('.ctxflyout')) onClose(); }; // flyouts may scroll
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('wheel', wheel, { capture: true, passive: true });
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('wheel', wheel, { capture: true });
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  // Keep the menu inside the window.
  const left = Math.min(menu.x, window.innerWidth - 190);
  const top = Math.min(menu.y, window.innerHeight - 30 - 28 * menu.items.length);
  return (
    <div ref={ref} className="ctxmenu" style={{ left, top }} onContextMenu={(e) => e.preventDefault()} role="menu">
      {menu.title && <div className="ctxtitle">{menu.title}</div>}
      {menu.items.map((it) => it.submenu
        ? <SubmenuItem key={it.label} item={it} onClose={onClose} />
        : (
          <button key={it.label} role="menuitem" className={it.danger ? 'ctxdanger' : undefined}
            onClick={() => { onClose(); it.action(); }}>{it.label}</button>
        ))}
    </div>
  );
}

/** Item with a flyout to its right; flips to the left / shifts up when it would leave the window. */
function SubmenuItem({ item, onClose }: { item: MenuItem; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: boolean; dy: number }>({ left: false, dy: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!open || !el) return;
    const wrap = el.parentElement!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const left = wrap.right + r.width + 8 > window.innerWidth && wrap.left - r.width - 4 >= 0;
    const dy = Math.min(0, window.innerHeight - 8 - (wrap.top + r.height));
    setPlace((p) => (p.left === left && p.dy === dy ? p : { left, dy }));
  }, [open]);
  return (
    <div className="ctxsub" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button role="menuitem" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {item.chip !== undefined && <span className={`chip${item.chip ? '' : ' none'}`} style={item.chip ? { background: item.chip } : undefined} />}
        <span className="ctxsub-label">{item.label}</span><span className="ctxsub-caret" aria-hidden>▸</span>
      </button>
      {open && (
        <div ref={box} className="ctxflyout" role="menu" style={place.left ? { right: '100%', top: place.dy } : { left: '100%', top: place.dy }}>
          {item.submenu!(onClose)}
        </div>
      )}
    </div>
  );
}
