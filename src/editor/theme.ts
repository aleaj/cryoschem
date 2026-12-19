/**
 * Colour theme of the editor: light, dark, or follow the system setting. The choice is stored per browser
 * (localStorage); the resolved theme is set as `data-theme` on <html>, where the CSS variables in styles.css switch.
 * index.html applies the stored choice before the first paint (no flash of the wrong theme); keep it in step.
 * Exports (SVG, PDF, Copy image, copied plots) are always light, whatever the theme.
 */
import { useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

export const THEME_KEY = 'cryoschem:theme';
const ORDER: ThemePref[] = ['light', 'dark', 'system'];

export const isThemePref = (v: unknown): v is ThemePref => v === 'system' || v === 'light' || v === 'dark';
/** Next setting for the toolbar button: light → dark → system → light. */
export const nextThemePref = (p: ThemePref): ThemePref => ORDER[(ORDER.indexOf(p) + 1) % ORDER.length];
export const resolveTheme = (pref: ThemePref, systemDark: boolean): Theme => (pref === 'system' ? (systemDark ? 'dark' : 'light') : pref);

const media = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : undefined);

function loadPref(): ThemePref {
  try { const v = localStorage.getItem(THEME_KEY); return isThemePref(v) ? v : 'system'; } catch { return 'system'; }
}

let pref: ThemePref = typeof window === 'undefined' ? 'system' : loadPref();
let snapshot = { pref, theme: resolveTheme(pref, !!media()?.matches) };
const listeners = new Set<() => void>();

function apply() {
  snapshot = { pref, theme: resolveTheme(pref, !!media()?.matches) };
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = snapshot.theme;
    document.documentElement.style.colorScheme = snapshot.theme;
  }
  listeners.forEach((l) => l());
}

export function setThemePref(p: ThemePref) {
  pref = p;
  try { if (p === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, p); } catch { /* storage unavailable: session only */ }
  apply();
}

function subscribe(l: () => void) {
  listeners.add(l);
  const m = media();
  const onSystem = () => { if (pref === 'system') apply(); };
  m?.addEventListener?.('change', onSystem);
  // Another tab changed the setting.
  const onStorage = (e: StorageEvent) => { if (e.key === THEME_KEY) { pref = isThemePref(e.newValue) ? e.newValue : 'system'; apply(); } };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(l); m?.removeEventListener?.('change', onSystem); window.removeEventListener('storage', onStorage); };
}

/** Current setting and resolved theme; re-renders when either changes (toolbar button, system setting, other tab). */
export function useTheme(): { pref: ThemePref; theme: Theme } {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

/** Make sure <html data-theme> matches the stored choice (index.html does this early; this covers other entry points). */
export function initTheme() { apply(); }
