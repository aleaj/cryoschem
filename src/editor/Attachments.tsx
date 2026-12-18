/**
 * PDF attachments of an element (inspector body): its part's documents and its own, each with open / download /
 * read values / remove and a move between part and unit. "Attach PDF…" and dropping a file on the list are the
 * alternatives to dropping a PDF on the element on the canvas (fileDrop.ts; a Touchstone file dropped here becomes the
 * unit's measured S-parameters, as on the canvas). The files are stored in the project's datasheets/ folder through
 * the local server (datasheetApi.ts); the setup keeps only the path. Every setup change is one undo step.
 */
import { useEffect, useState } from 'react';
import { elementAttachments, formatBytes, isStored, moveAttachment, pdfBytes, removeAttachment, type AttachTarget } from '../model/attachments';
import type { Attachment, Instance, Setup } from '../model/types';
import { checkFile, datasheetServer, datasheetUrl, dirFor, fetchStored, NEEDS_SERVER, storePdf, type FileStatus } from './datasheetApi';
import { DropZone } from './DropZone';
import { dropFiles, pickFiles } from './fileDrop';
import { openPdfFill, PDF_TEXT_AVAILABLE } from './pdfFillStore';

type Update = (fn: (s: Setup) => Setup, coalesce?: string) => void;

/** Where to open / download an attachment: the served file, or a blob URL for an embedded legacy PDF. */
function urlOf(setup: Setup, a: Attachment): { url: string; revoke: boolean } | undefined {
  if (isStored(a)) return { url: datasheetUrl(a.file), revoke: false };
  const bytes = pdfBytes(setup.files[a.file]);
  return bytes ? { url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' })), revoke: true } : undefined;
}

async function openPdf(setup: Setup, a: Attachment, download: boolean) {
  if (isStored(a)) {
    const s = await checkFile(a.file);
    if (s.state === 'missing') { alert(`file not found: ${a.file}`); return; }
    if (s.state === 'unknown') { alert(`Cannot reach the local server to read ${a.file}. ${NEEDS_SERVER}`); return; }
  }
  const u = urlOf(setup, a);
  if (!u) { alert(`The file of "${a.name}" is missing from this setup.`); return; }
  if (download) {
    const el = document.createElement('a');
    el.href = u.url; el.download = a.name;
    el.click();
  } else window.open(u.url, '_blank', 'noopener');
  if (u.revoke) setTimeout(() => URL.revokeObjectURL(u.url), 60_000);
}

/** File status of the stored attachments (HEAD requests; re-run when the list of paths changes). */
function useStatus(files: string[]): Record<string, FileStatus> {
  const [st, setSt] = useState<Record<string, FileStatus>>({});
  const key = files.join('\n');
  useEffect(() => {
    let live = true;
    (async () => {
      if (!files.length || !(await datasheetServer())) return;
      const out: Record<string, FileStatus> = {};
      await Promise.all(files.map(async (f) => { out[f] = await checkFile(f); }));
      if (live) setSt(out);
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return st;
}

export function AttachmentList({ setup, inst, update }: { setup: Setup; inst: Instance; update: Update }) {
  const part = inst.part ? setup.parts.find((p) => p.id === inst.part) : undefined;
  const { part: onPart, unit: onUnit } = elementAttachments(inst, setup);
  const [msg, setMsg] = useState<string>();
  const [server, setServer] = useState<boolean>();
  useEffect(() => { let live = true; datasheetServer().then((v) => { if (live) setServer(v); }); return () => { live = false; }; }, []);
  const status = useStatus([...onPart, ...onUnit].filter(isStored).map((a) => a.file));
  const partT: AttachTarget | undefined = part ? { kind: 'part', id: part.id } : undefined;
  const unitT: AttachTarget = { kind: 'unit', id: inst.id };
  const defaultT = partT ?? unitT;
  const nUsing = part ? setup.components.filter((c) => c.part === part.id).length : 0;

  const add = (files: File[]) => dropFiles({ setup, update, instId: inst.id, files, pdfTo: defaultT, touchstoneTo: unitT });

  /** Read values from an attached PDF (review dialog; nothing changes until confirmed there). */
  const readValues = async (a: Attachment, from: AttachTarget) => {
    const bytes = isStored(a) ? await fetchStored(a.file) : pdfBytes(setup.files[a.file]);
    if (!bytes) { setMsg(`Cannot read ${a.name}: file not found (${a.file}).`); return; }
    setMsg(undefined);
    openPdfFill({ instId: inst.id, files: [{ name: a.name, bytes }], attachedTo: from });
  };

  /** Move: store a copy in the other owner's folder, then switch the entry (the old file stays; delete by hand). */
  const move = async (from: AttachTarget, to: AttachTarget, a: Attachment) => {
    if (!isStored(a)) { update((s) => moveAttachment(s, from, to, a.file)); return; }
    const bytes = await fetchStored(a.file);
    if (!bytes) { setMsg(`Cannot move: file not found: ${a.file}`); return; }
    try {
      const r = await storePdf(dirFor(to), a.name, bytes);
      update((s) => moveAttachment(s, from, to, a.file, r.file, r.sha256));
      setMsg(undefined);
    } catch (e) { setMsg((e as Error).message); }
  };

  const row = (a: Attachment, from: AttachTarget) => {
    const st = isStored(a) ? status[a.file] : undefined;
    const missing = st?.state === 'missing';
    const changed = st?.state === 'ok' && a.sha256 && st.sha256 && st.sha256 !== a.sha256;
    return (
      <li key={`${from.kind}:${a.file}`} style={{ flexWrap: 'wrap' }}>
        <span className="aname" title={isStored(a) ? `${a.name}\n${a.file}` : `${a.name} (embedded in the setup file)`}>{a.name}</span>
        <span className="asize">{formatBytes(a.bytes)}</span>
        <button onClick={() => void openPdf(setup, a, false)} disabled={missing} title="Open in a new tab">Open</button>
        <button onClick={() => void openPdf(setup, a, true)} disabled={missing} title="Download">↓</button>
        {PDF_TEXT_AVAILABLE && <button onClick={() => void readValues(a, from)} disabled={missing}
          title="Read the serial number, model and parameter values from this PDF's text; you review and tick each one before anything changes">Read values…</button>}
        {from.kind === 'unit' && partT && (
          <button onClick={() => void move(from, partT, a)} disabled={missing} title="Move to the catalogue part (shared by every element of this part)">→ part</button>
        )}
        {from.kind === 'part' && (
          <button onClick={() => void move(from, unitT, a)} disabled={missing} title="Move to this physical unit only">→ unit</button>
        )}
        <button className="xbtn" onClick={() => update((s) => removeAttachment(s, from, a.file))} title="Remove from the setup (Undo restores it; the file stays in the datasheets folder)">×</button>
        <div className="small muted" style={{ flexBasis: '100%', wordBreak: 'break-all' }}>{a.file}</div>
        {missing && <div className="error small" style={{ flexBasis: '100%' }}>file not found: {a.file}</div>}
        {changed && <div className="error small" style={{ flexBasis: '100%' }}>The file on disk differs from the one attached (checksum).</div>}
        {!isStored(a) && <div className="small muted" style={{ flexBasis: '100%' }}>Embedded in the setup file; it moves to datasheets/ when the local server is running.</div>}
      </li>
    );
  };

  return (
    <div>
      {part && onPart.length > 0 && <>
        <div className="small muted">Part {part.manufacturer ? `${part.manufacturer} ` : ''}{part.model}{nUsing > 1 ? ` (shared by ${nUsing} elements)` : ''}</div>
        <ul className="attlist">{onPart.map((a) => row(a, partT!))}</ul>
      </>}
      {onUnit.length > 0 && <>
        {part && <div className="small muted">This unit</div>}
        <ul className="attlist">{onUnit.map((a) => row(a, unitT))}</ul>
      </>}
      <DropZone className="attdrop" onFiles={add}>{(run) => <>
        <button onClick={async () => run(await pickFiles('application/pdf,.pdf'))} disabled={server === false}>Attach PDF…</button>{' '}
        <span title={`Stored in the datasheets folder (More ▾ → Datasheets folder…); the setup keeps the relative path.${PDF_TEXT_AVAILABLE ? ' After attaching, values read from the PDF are offered for review.' : ''} A Touchstone file (.s2p …) dropped here or on the element becomes this unit's measured S-parameters.`}>
          or drop a PDF here. Goes to {partT ? 'the part' : 'this unit'}{PDF_TEXT_AVAILABLE ? '; values found in it are offered for review' : ''}.</span>
      </>}</DropZone>
      {server === false && <div className="error small">{NEEDS_SERVER}</div>}
      {msg && <div className="error small">{msg}</div>}
    </div>
  );
}
