/**
 * An inspector area that accepts dropped files (PDFs and Touchstone files, see fileDrop.ts). Highlights while files
 * are dragged over it and shows the result message of the last drop below its content. `children` may be a function
 * receiving `run(files)`, for buttons inside (file pickers) that go the same way and show their result here too.
 */
import { useState, type DragEvent, type ReactNode } from 'react';
import type { DropResult } from './fileDrop';

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types ?? []).includes('Files');

export function DropZone({ onFiles, children, title, className }: {
  onFiles: (files: File[]) => Promise<DropResult>;
  children: ReactNode | ((run: (files: File[]) => void) => ReactNode);
  title?: string;
  className?: string;
}) {
  const [over, setOver] = useState(false);
  const [msg, setMsg] = useState<DropResult>();
  const run = (files: File[]) => { if (files.length) void onFiles(files).then((r) => setMsg(r.text ? r : undefined)); };
  return (
    <div className={`dropzone${over ? ' over' : ''}${className ? ` ${className}` : ''}`} title={title}
      onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault(); e.stopPropagation(); setOver(false);
        run(Array.from(e.dataTransfer.files));
      }}>
      {typeof children === 'function' ? children(run) : children}
      {msg && <div className={`small ${msg.ok ? 'drop-ok' : 'error'}`} onClick={() => setMsg(undefined)} title="Click to dismiss">{msg.text}</div>}
    </div>
  );
}
