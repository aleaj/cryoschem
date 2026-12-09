/**
 * "Datasheets folder…" dialog: shows the absolute folder where attached PDFs are stored and lets the user change it
 * (any folder on the PC, e.g. a shared lab drive). A browser cannot give a real path from a folder dialog, so the
 * path is typed or pasted; the server checks it (absolute, exists or creatable, writable) and saves it.
 * Attachments keep paths relative to this folder, so setups work with any location.
 */
import { useEffect, useState } from 'react';
import { datasheetFolder, NEEDS_SERVER, setDatasheetFolder, type FolderInfo } from './datasheetApi';

export function DatasheetsFolderDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<FolderInfo | null | undefined>(undefined); // undefined = loading, null = no server
  const [text, setText] = useState('');
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { void datasheetFolder().then((i) => { setInfo(i ?? null); if (i) setText(i.root); }); }, []);

  const apply = async (folder: string | null) => {
    setBusy(true); setErr(undefined);
    const r = await setDatasheetFolder(folder);
    setBusy(false);
    if ('error' in r) { setErr(r.error); return; }
    onClose();
  };

  return (
    <div className="dsf-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dsf-dialog" role="dialog" aria-label="Datasheets folder">
        <h3>Datasheets folder</h3>
        {info === undefined && <p className="muted">Checking the local server…</p>}
        {info === null && <p className="error">{NEEDS_SERVER}</p>}
        {info && <>
          <p className="small muted">Attached PDFs are stored here, not in the setup file (which keeps paths relative to this folder, so colleagues
            can use another location, e.g. a shared drive). Existing files are not moved: copy the folder content when you change it.</p>
          <label className="small">Absolute path of the folder
            <input value={text} onChange={(e) => setText(e.target.value)} disabled={info.locked || busy} spellCheck={false}
              placeholder="D:\lab\datasheets  or  /data/datasheets" style={{ width: '100%', boxSizing: 'border-box' }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !info.locked) void apply(text); }} />
          </label>
          <div className="small muted">
            {info.source === 'env' ? 'Set by the environment variable CRYOSCHEM_DATASHEETS (cannot be changed here).'
              : info.source === 'config' ? 'From cryoschem.config.json in the project folder.' : `Default: ${info.defaultRoot}`}
          </div>
          {err && <div className="error small">{err}</div>}
          <div className="dsf-actions">
            <button className="tbtn primary" disabled={info.locked || busy || !text.trim() || text.trim() === info.root} onClick={() => void apply(text)}>Use this folder</button>
            <button className="tbtn" disabled={info.locked || busy || info.source === 'default'} onClick={() => void apply(null)}>Reset to default</button>
            <button className="tbtn" onClick={onClose}>Close</button>
          </div>
        </>}
        {info === null && <div className="dsf-actions"><button className="tbtn" onClick={onClose}>Close</button></div>}
      </div>
    </div>
  );
}
