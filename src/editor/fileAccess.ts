/**
 * Saving and opening setup files. In Chromium browsers (Edge, Chrome) the File System Access API gives a real
 * "Save as" dialog and a file handle, so Save can write back to the same file. Elsewhere (Firefox, Safari) Save as
 * asks for a file name and downloads; Open uses a plain file input.
 */

/** The parts of the File System Access API used here (not in TypeScript's DOM lib for all browsers). */
interface PickerType { description: string; accept: Record<string, string[]> }
interface FsWindow {
  showSaveFilePicker?: (o: { suggestedName?: string; types?: PickerType[] }) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (o: { types?: PickerType[]; multiple?: boolean }) => Promise<FileSystemFileHandle[]>;
}
interface WritableHandle {
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  queryPermission?(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

const JSON_TYPES: PickerType[] = [{ description: 'CryoSchem setup (JSON)', accept: { 'application/json': ['.json'] } }];
const fsWin = () => window as unknown as FsWindow;

/** True when the browser can save to a chosen file and write to it again later. */
export const canSaveToFile = () => typeof fsWin().showSaveFilePicker === 'function';

/** The file the current setup was opened from or last saved to. `handle` only with the File System Access API. */
export interface SetupFile { name: string; handle?: FileSystemFileHandle }

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export function downloadText(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Ask for permission on a handle if not granted yet (asking needs a click). False when refused. */
export async function ensurePermission(handle: FileSystemFileHandle, mode: 'read' | 'readwrite' = 'readwrite'): Promise<boolean> {
  const h = handle as unknown as WritableHandle;
  if (!h.queryPermission || (await h.queryPermission({ mode })) === 'granted') return true;
  return !!h.requestPermission && (await h.requestPermission({ mode })) === 'granted';
}

/** Write to a file handle, asking for write permission if the browser has not granted it yet. */
export async function writeToHandle(handle: FileSystemFileHandle, text: string): Promise<void> {
  if (!(await ensurePermission(handle))) throw new Error(`No permission to write ${handle.name}.`);
  const w = await (handle as unknown as WritableHandle).createWritable();
  await w.write(text);
  await w.close();
}

const withJson = (name: string) => (/\.json$/i.test(name) ? name : `${name}.json`);

/**
 * "Save as": choose name (and, with the File System Access API, folder) and write. Returns the file, or undefined
 * when cancelled. Without the API the file is downloaded under the chosen name (no handle).
 */
export async function saveAs(suggestedName: string, text: string): Promise<SetupFile | undefined> {
  const pick = fsWin().showSaveFilePicker;
  if (pick) {
    let handle: FileSystemFileHandle;
    try { handle = await pick({ suggestedName: withJson(suggestedName), types: JSON_TYPES }); }
    catch (e) { if (isAbort(e)) return undefined; throw e; }
    await writeToHandle(handle, text);
    return { name: handle.name, handle };
  }
  const name = window.prompt('Save as (file name; the browser saves it to its download folder):', withJson(suggestedName));
  if (!name?.trim()) return undefined;
  downloadText(withJson(name.trim()), text);
  return { name: withJson(name.trim()) };
}

/** Open a JSON file; with the File System Access API also returns its handle (so Save can write back). */
export async function openJsonFile(): Promise<(SetupFile & { text: string }) | undefined> {
  const pick = fsWin().showOpenFilePicker;
  if (pick) {
    let handles: FileSystemFileHandle[];
    try { handles = await pick({ types: JSON_TYPES, multiple: false }); }
    catch (e) { if (isAbort(e)) return undefined; throw e; }
    const file = await handles[0].getFile();
    return { name: file.name, handle: handles[0], text: await file.text() };
  }
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.json';
    i.onchange = async () => { const f = i.files?.[0]; resolve(f ? { name: f.name, text: await f.text() } : undefined); };
    i.click();
  });
}
