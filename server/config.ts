/**
 * Where the datasheets folder is. Order: env CRYOSCHEM_DATASHEETS, then `cryoschem.config.json` in the project
 * root ({"datasheetsFolder": "<path>"}; local, not committed), then `<project>/datasheets`. A relative path in
 * the config file is relative to the project root. The folder can be anywhere (a shared lab drive); attachments
 * in a setup keep paths relative to it, so a setup works with any location.
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { DATASHEETS_DIR } from '../src/model/datasheetPath.ts';

export const CONFIG_FILE = 'cryoschem.config.json';
export const ENV_VAR = 'CRYOSCHEM_DATASHEETS';

export interface FolderInfo {
  /** Absolute folder in use. */
  root: string;
  source: 'env' | 'config' | 'default';
  /** True when set by the environment variable: the app cannot change it. */
  locked: boolean;
  /** `<project>/datasheets`. */
  defaultRoot: string;
}

/** Strip whitespace and one pair of surrounding quotes (as pasted from Explorer's "Copy as path"). */
export function cleanPath(s: string): string {
  const t = s.trim();
  return t.length >= 2 && ((t[0] === '"' && t.at(-1) === '"') || (t[0] === "'" && t.at(-1) === "'")) ? t.slice(1, -1).trim() : t;
}

/** Pure: pick the folder from env, config value and default. A relative value is resolved against the project root. */
export function pickFolder(projectRoot: string, envValue: string | undefined, configValue: string | undefined): FolderInfo {
  const defaultRoot = resolve(projectRoot, DATASHEETS_DIR);
  const env = envValue ? cleanPath(envValue) : '';
  if (env) return { root: resolve(projectRoot, env), source: 'env', locked: true, defaultRoot };
  const cfg = typeof configValue === 'string' ? cleanPath(configValue) : '';
  if (cfg) return { root: resolve(projectRoot, cfg), source: 'config', locked: false, defaultRoot };
  return { root: defaultRoot, source: 'default', locked: false, defaultRoot };
}

/**
 * Check that a folder can be used: absolute, exists (or can be created) as a directory, and writable.
 * Returns an error message or undefined. Creates the folder if missing.
 */
export async function checkFolder(folder: string): Promise<string | undefined> {
  if (!folder) return 'Enter the absolute path of a folder.';
  if (folder.includes('\0')) return 'The path contains an invalid character.';
  if (!isAbsolute(folder)) return `"${folder}" is not an absolute path (e.g. D:\\lab\\datasheets or /data/datasheets).`;
  const st = await stat(folder).catch(() => undefined);
  if (st && !st.isDirectory()) return `"${folder}" is a file, not a folder.`;
  if (!st) {
    try { await mkdir(folder, { recursive: true }); }
    catch (e) { return `The folder does not exist and cannot be created: ${(e as Error).message}`; }
  }
  const probe = join(folder, `.cryoschem-write-test-${process.pid}`);
  try { await writeFile(probe, 'x'); await rm(probe, { force: true }); }
  catch (e) { return `The folder is not writable: ${(e as Error).message}`; }
  return undefined;
}

export interface DatasheetStore {
  /** Absolute folder in use now. */
  root(): string;
  info(): FolderInfo;
  /** Change the folder (null = back to the default) and save it in the config file. Returns an error message or undefined. */
  set(folder: string | null): Promise<string | undefined>;
}

/** Store bound to a project directory. `env` is injectable for tests. Reads the config file once, at creation. */
export async function createStore(projectRoot: string, env: Record<string, string | undefined> = process.env): Promise<DatasheetStore> {
  const file = join(projectRoot, CONFIG_FILE);
  let config: Record<string, unknown> = {};
  // A UTF-8 BOM (Notepad) is dropped before parsing.
  try { config = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) ?? {}; } catch { /* none or unreadable: defaults */ }
  let current = pickFolder(projectRoot, env[ENV_VAR], config.datasheetsFolder as string | undefined);
  return {
    root: () => current.root,
    info: () => current,
    async set(folder) {
      if (current.locked) return `The folder is set by the environment variable ${ENV_VAR}; unset it to change the folder here.`;
      const value = folder === null ? undefined : cleanPath(folder);
      if (value !== undefined) {
        const err = await checkFolder(value);
        if (err) return err;
      }
      const next = { ...config };
      if (value === undefined) delete next.datasheetsFolder; else next.datasheetsFolder = value;
      try { await writeFile(file, JSON.stringify(next, null, 2) + '\n'); }
      catch (e) { return `Could not save ${CONFIG_FILE}: ${(e as Error).message}`; }
      config = next;
      current = pickFolder(projectRoot, undefined, value);
      return undefined;
    },
  };
}
