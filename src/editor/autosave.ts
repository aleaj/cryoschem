/**
 * Autosave of the current setup in this browser: IndexedDB (quota typically a sizeable share of free disk space),
 * so that setups with embedded PDFs fit. localStorage (~5 MB) is the fallback when IndexedDB is unavailable, and
 * the previous storage place: a setup found there under `cryoschem:autosave` is loaded once and then moved over.
 *
 * Stored value: the serialised setup text (model/serialize.ts), the same as a saved file.
 */
export const AUTOSAVE_KEY = 'cryoschem:autosave';
const DB_NAME = 'cryoschem';
const STORE = 'autosave';
const DB_KEY = 'current';

let dbPromise: Promise<IDBDatabase | undefined> | undefined;

function openDb(): Promise<IDBDatabase | undefined> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') { resolve(undefined); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
        req.onblocked = () => resolve(undefined);
      } catch { resolve(undefined); }
    });
  }
  return dbPromise;
}

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    if (!db) { reject(new Error('IndexedDB is not available')); return; }
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  }));
}

/** The autosaved setup text, or undefined. IndexedDB first, then the old localStorage key. Never throws. */
export async function loadAutosave(): Promise<string | undefined> {
  try {
    const v = await idb<unknown>('readonly', (s) => s.get(DB_KEY));
    if (typeof v === 'string' && v) return v;
  } catch { /* fall through to localStorage */ }
  try { return localStorage.getItem(AUTOSAVE_KEY) ?? undefined; } catch { return undefined; }
}

export type SaveResult = { ok: true; where: 'indexeddb' | 'localstorage' } | { ok: false; error: string };

/**
 * Save the setup text. IndexedDB if possible (then the old localStorage copy is removed, so it cannot shadow a newer
 * IndexedDB value nor take up the 5 MB); localStorage otherwise. Never throws.
 */
export async function saveAutosave(text: string): Promise<SaveResult> {
  try {
    await idb('readwrite', (s) => s.put(text, DB_KEY));
    try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* ignore */ }
    return { ok: true, where: 'indexeddb' };
  } catch (e) {
    try { localStorage.setItem(AUTOSAVE_KEY, text); return { ok: true, where: 'localstorage' }; }
    catch (e2) { return { ok: false, error: (e2 as Error)?.message || (e as Error)?.message || 'storage unavailable' }; }
  }
}

/** Another value in the same IndexedDB store (e.g. the recent-files list, editor/recentFiles.ts). Rejects without IndexedDB. */
export const getStored = <T>(key: string) => idb<T | undefined>('readonly', (s) => s.get(key));
export const putStored = (key: string, value: unknown) => idb<unknown>('readwrite', (s) => s.put(value, key)).then(() => undefined);
