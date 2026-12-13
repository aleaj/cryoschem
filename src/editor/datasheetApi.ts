/**
 * Browser side of the datasheets store (server/datasheets.ts). Without the server (single-file build opened from
 * disk, a static host) `datasheetServer()` is false and attaching is refused with a message; stored paths still show.
 */
import { datasheetApiUrl, datasheetUrl, API_PREFIX, CONFIG_API, candidatePath } from '../model/datasheetPath';
import { embeddedAttachments, pdfBytes, type MigratedFile, type AttachTarget } from '../model/attachments';
import { ownerDir } from '../model/datasheetPath';
import type { Setup } from '../model/types';

export const NEEDS_SERVER = 'Attaching PDFs needs the CryoSchem app (download it from github.com/aleaj/cryoschem/releases) or the local server (npm run serve). This page alone cannot write files.';
const HEADERS = { 'X-CryoSchem': '1' };

let probe: Promise<boolean> | undefined;
/** Is the datasheets store reachable? Cached; `force` re-probes. */
export function datasheetServer(force = false): Promise<boolean> {
  if (!probe || force) {
    probe = fetch(API_PREFIX, { cache: 'no-store' })
      .then(async (r) => r.ok && (await r.json())?.ok === true)
      .catch(() => false);
  }
  return probe;
}

export { datasheetUrl };

export interface FolderInfo { root: string; source: 'env' | 'config' | 'default'; locked: boolean; defaultRoot: string }

/** The folder in use (absolute path on the machine running the server), or undefined without the server. */
export async function datasheetFolder(): Promise<FolderInfo | undefined> {
  try {
    const r = await fetch(API_PREFIX, { cache: 'no-store' });
    const j = r.ok ? await r.json() : undefined;
    return j?.ok === true ? (j as FolderInfo) : undefined;
  } catch { return undefined; }
}

/** Change the folder (null = default). Resolves to the new info or an error message. */
export async function setDatasheetFolder(folder: string | null): Promise<{ info: FolderInfo } | { error: string }> {
  try {
    const r = await fetch(CONFIG_API, { method: 'PUT', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify({ folder }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: j?.error ?? `Server answered ${r.status}` };
    probe = undefined;
    return { info: j as FolderInfo };
  } catch { return { error: NEEDS_SERVER }; }
}

export type FileStatus = { state: 'ok'; bytes: number; sha256?: string } | { state: 'missing' } | { state: 'unknown' };

/** Does the stored file exist (HEAD)? */
export async function checkFile(file: string): Promise<FileStatus> {
  try {
    const r = await fetch(datasheetApiUrl(file), { method: 'HEAD', cache: 'no-store' });
    if (r.status === 404) return { state: 'missing' };
    if (!r.ok) return { state: 'unknown' };
    return { state: 'ok', bytes: Number(r.headers.get('Content-Length') ?? 0), sha256: r.headers.get('X-Sha256') ?? undefined };
  } catch { return { state: 'unknown' }; }
}

/**
 * Store a PDF as `<dir>/<name>`; if a different file has that name, try "name (2).pdf", … The same bytes again
 * reuse the existing file. Throws Error with a readable message.
 */
export async function storePdf(dir: string, name: string, bytes: Uint8Array): Promise<{ file: string; bytes: number; sha256: string }> {
  if (!(await datasheetServer())) throw new Error(NEEDS_SERVER);
  for (let n = 1; n <= 99; n++) {
    const path = candidatePath(dir, name, n);
    let r: Response;
    try { r = await fetch(datasheetApiUrl(path), { method: 'PUT', headers: HEADERS, body: bytes as BlobPart }); }
    catch { throw new Error('Could not reach the local server to store the file.'); }
    if (r.status === 409) continue;
    if (!r.ok) throw new Error(`Server refused ${name}: ${(await r.json().catch(() => ({})))?.error ?? r.status}`);
    const j = await r.json();
    return { file: j.path, bytes: j.bytes, sha256: j.sha256 };
  }
  throw new Error(`Too many files named ${name} in ${dir}.`);
}

/** Bytes of a stored file, or undefined if missing. */
export async function fetchStored(file: string): Promise<Uint8Array | undefined> {
  try {
    const r = await fetch(datasheetUrl(file), { cache: 'no-store' });
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined;
  } catch { return undefined; }
}

/** Store every embedded PDF of the setup in the folder. Returns the mapping for applyMigration() and failures. */
export async function storeEmbedded(setup: Setup): Promise<{ done: Map<string, MigratedFile>; failed: string[] }> {
  const done = new Map<string, MigratedFile>(), failed: string[] = [];
  for (const e of embeddedAttachments(setup)) {
    if (done.has(e.key)) continue;
    const bytes = pdfBytes(setup.files[e.key]);
    if (!bytes) { failed.push(e.name); continue; }
    try {
      const r = await storePdf(ownerDir(e.owner.kind, e.owner.id), e.name, bytes);
      done.set(e.key, { file: r.file, sha256: r.sha256 });
    } catch { failed.push(e.name); }
  }
  return { done, failed };
}

export const dirFor = (t: AttachTarget) => ownerDir(t.kind, t.id);
