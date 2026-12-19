/**
 * Recently opened or saved setup files, for More ▾ and the empty canvas. Only with the File System Access API
 * (Chromium browsers): the file handles are kept in IndexedDB (editor/autosave.ts store), so a file can be opened
 * again without the file dialog; the browser asks once per visit for permission (or remembers it, if allowed).
 * Other browsers have no handles, so no list.
 */
import { getStored, putStored } from './autosave';
import { ensurePermission, type SetupFile } from './fileAccess';

export interface RecentFile { name: string; handle: FileSystemFileHandle; at: number }

const KEY = 'recent';
export const MAX_RECENT = 8;

const hasHandles = () => typeof window !== 'undefined' && typeof (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker === 'function';

type Same = (a: FileSystemFileHandle, b: FileSystemFileHandle) => Promise<boolean>;
const sameEntry: Same = async (a, b) => { try { return await a.isSameEntry(b); } catch { return false; } };

/** The list with `handle` first (an older entry of the same file dropped), at most MAX_RECENT long. Pure apart from `same`. */
export async function withRecent(list: RecentFile[], handle: FileSystemFileHandle, at: number, same: Same = sameEntry): Promise<RecentFile[]> {
  const rest: RecentFile[] = [];
  for (const r of list) if (!(await same(r.handle, handle))) rest.push(r);
  return [{ name: handle.name, handle, at }, ...rest].slice(0, MAX_RECENT);
}

/** The recent files, newest first; empty without File System Access or IndexedDB. Never throws. */
export async function listRecent(): Promise<RecentFile[]> {
  if (!hasHandles()) return [];
  try {
    const v = await getStored<RecentFile[]>(KEY);
    return Array.isArray(v) ? v.filter((r) => r && r.handle && typeof r.name === 'string') : [];
  } catch { return []; }
}

/** Read-change-write of the list, one at a time (two quick saves must not lose an entry). */
let queue: Promise<void> = Promise.resolve();
const serial = (fn: () => Promise<void>) => (queue = queue.then(fn, fn));

/** Put a file first in the list. Never throws (the list is a convenience). */
export function rememberRecent(handle: FileSystemFileHandle | undefined): Promise<void> {
  if (!handle || !hasHandles()) return Promise.resolve();
  return serial(async () => {
    try { await putStored(KEY, await withRecent(await listRecent(), handle, Date.now())); } catch { /* ignore */ }
  });
}

/** Take a file off the list (moved or deleted, or on request). Never throws. */
export function forgetRecent(handle: FileSystemFileHandle): Promise<void> {
  return serial(async () => {
    try {
      const list = await listRecent();
      const keep: RecentFile[] = [];
      for (const r of list) if (!(await sameEntry(r.handle, handle))) keep.push(r);
      await putStored(KEY, keep);
    } catch { /* ignore */ }
  });
}

/**
 * Read a recent file, asking for permission first (call from a click). Undefined when permission is refused;
 * throws with a readable message when the file is gone (and drops it from the list).
 */
export async function readRecent(r: RecentFile): Promise<(SetupFile & { text: string }) | undefined> {
  // Read only; Save asks for write access when it writes (fileAccess.ts writeToHandle).
  if (!(await ensurePermission(r.handle, 'read'))) return undefined;
  try {
    const file = await r.handle.getFile();
    return { name: file.name, handle: r.handle, text: await file.text() };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') {
      await forgetRecent(r.handle);
      throw new Error(`${r.name} was moved, renamed or deleted; it is removed from the recent files.`);
    }
    throw e;
  }
}
