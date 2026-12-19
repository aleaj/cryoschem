/** Keyboard and mouse shortcuts (opened with "?" or More ▾ → Keyboard shortcuts). Keep in step with App.tsx. */
import { useEffect } from 'react';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC ? '⌘' : 'Ctrl';

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  { title: 'Edit', rows: [
    [[`${MOD}+Z`], 'Undo'],
    [[`${MOD}+Shift+Z`, `${MOD}+Y`], 'Redo'],
    [[`${MOD}+C`, `${MOD}+X`, `${MOD}+V`], 'Copy, cut, paste elements (paste goes to the mouse pointer)'],
    [[`${MOD}+D`], 'Duplicate the selection'],
    [[`${MOD}+F`], 'Find an element (label, serial number, part, type, line)'],
    [['Delete', 'Backspace'], 'Delete the selected elements or wire'],
  ] },
  { title: 'Selected elements', rows: [
    [['← ↑ → ↓', 'Shift+arrow'], 'Move 5 px / 20 px'],
    [['R', 'Shift+R'], 'Rotate 90° clockwise / counter-clockwise'],
    [['H', 'V'], 'Mirror left ↔ right / top ↔ bottom'],
  ] },
  { title: 'File', rows: [
    [[`${MOD}+S`], 'Save'],
    [[`${MOD}+Shift+S`], 'Save as…'],
  ] },
  { title: 'Palette', rows: [
    [['Click', 'Enter'], 'Add the component in the middle of the view (or drag it onto a stage)'],
    [['Enter'], 'In the palette search: add the first match'],
  ] },
  { title: 'Canvas', rows: [
    [['Drag'], 'Pan (on empty canvas); move elements'],
    [['Scroll'], 'Zoom'],
    [['Shift+drag'], 'Select with a box'],
    [[`${MAC ? '⌘' : 'Ctrl'}+click`], 'Add to or remove from the selection'],
    [['Port → port'], 'Drag from one port to another to connect them'],
    [['Right-click'], 'Menu for an element, a wire or the canvas'],
    [['Esc'], 'Leave simulation; close menus and dialogs'],
    [['?'], 'This list'],
  ] },
];

export function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  return (
    <div className="dsf-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dsf-dialog keys-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <div className="keys-head"><h3>Keyboard shortcuts</h3><button className="xd-close" onClick={onClose} aria-label="Close" title="Close (Esc)">×</button></div>
        <div className="keys-grid">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              <table><tbody>
                {g.rows.map(([keys, what]) => (
                  <tr key={what}><td className="keys">{keys.map((k, i) => <span key={k}>{i > 0 && <span className="muted"> or </span>}<kbd>{k}</kbd></span>)}</td><td>{what}</td></tr>
                ))}
              </tbody></table>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
