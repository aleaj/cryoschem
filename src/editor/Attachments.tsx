/**
 * PDF attachments of an element (inspector body): its part's documents and its own, each with open / download /
 * remove and a move between part and unit. "Attach PDF…" and dropping a file on the list are the alternatives to
 * dropping a PDF on the element on the canvas. The files are stored in the project's datasheets/ folder through the
 * local server (datasheetApi.ts); the setup keeps only the path. Every setup change is one undo step.
 */
import { useEffect, useState, type DragEvent } from 'react';
import {
  addAttachment, elementAttachments, formatBytes, isPdf, isStored, moveAttachment, pdfBytes, removeAttachment, type AttachTarget,
} from '../model/attachments';
import type { Attachment, Instance, Setup } from '../model/types';
import { checkFile, datasheetServer, datasheetUrl, dirFor, fetchStored, NEEDS_SERVER, storePdf, type FileStatus } from './datasheetApi';

type Update = (fn: (s: Setup) => Setup, coalesce?: string) => void;

function pickFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = true;
    i.onchange = () => resolve(Array.from(i.files ?? []));
    i.click();
  });
}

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

/** Read files and sort them into PDFs (by the %PDF header, not the name) and others. */
export async function readPdfs(files: File[]): Promise<{ ok: { name: string; bytes: Uint8Array }[]; bad: string[] }> {
  const ok: { name: string; bytes: Uint8Array }[] = [], bad: string[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (isPdf(bytes)) ok.push({ name: f.name, bytes }); else bad.push(f.name);
  }
  return { ok, bad };
}

/**
 * Validate files, store the PDFs in the datasheets folder and attach them to `where` in one undo step.
 * `message` is for the user; `attached` lists "name (size)".
 */
export async function attachFilesTo(update: Update, where: AttachTarget, files: File[]): Promise<{ ok: boolean; attached: string[]; message?: string }> {
  if (!(await datasheetServer(true))) return { ok: false, attached: [], message: `${NEEDS_SERVER} Not attached.` };
  const { ok, bad } = await readPdfs(files);
  const atts: Attachment[] = [], errs: string[] = [];
  for (const f of ok) {
    try {
      const r = await storePdf(dirFor(where), f.name, f.bytes);
      atts.push({ file: r.file, name: f.name, bytes: r.bytes, sha256: r.sha256 });
    } catch (e) { errs.push((e as Error).message); }
  }
  if (atts.length) update((s) => atts.reduce((acc, a) => addAttachment(acc, where, a), s));
  const msgs = [...errs];
  if (bad.length) msgs.push(`Not a PDF (no %PDF header), not attached: ${bad.join(', ')}.`);
  return { ok: !msgs.length, attached: atts.map((a) => `${a.name} (${formatBytes(a.bytes)})`), message: msgs.join(' ') || undefined };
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
  const [over, setOver] = useState(false);
  const [server, setServer] = useState<boolean>();
  useEffect(() => { let live = true; datasheetServer().then((v) => { if (live) setServer(v); }); return () => { live = false; }; }, []);
  const status = useStatus([...onPart, ...onUnit].filter(isStored).map((a) => a.file));
  const partT: AttachTarget | undefined = part ? { kind: 'part', id: part.id } : undefined;
  const unitT: AttachTarget = { kind: 'unit', id: inst.id };
  const defaultT = partT ?? unitT;
  const nUsing = part ? setup.components.filter((c) => c.part === part.id).length : 0;

  const add = async (files: File[]) => {
    if (!files.length) return;
    const r = await attachFilesTo(update, defaultT, files);
    setMsg(r.message);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setOver(false);
    void add(Array.from(e.dataTransfer.files));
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
      <div className={`attdrop${over ? ' over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setOver(true); }}
        onDragLeave={() => setOver(false)} onDrop={onDrop}>
        <button onClick={async () => add(await pickFiles('application/pdf,.pdf'))} disabled={server === false}>Attach PDF…</button>{' '}
        or drop a PDF here or on the element. Goes to {partT ? 'the part (datasheets describe the model)' : 'this unit'}; stored in the datasheets folder (toolbar: Datasheets…), the setup keeps the relative path.
      </div>
      {server === false && <div className="error small">{NEEDS_SERVER}</div>}
      {msg && <div className="error small">{msg}</div>}
    </div>
  );
}
