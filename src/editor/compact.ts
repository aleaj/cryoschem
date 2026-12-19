/**
 * Compact layout for phones and small touch screens: no palette (adding parts relies on drag and drop, which touch
 * browsers don't offer), the inspector as a bottom sheet when something is tapped. Details (labels, serials, notes,
 * parameters, cables) stay editable; the layout and wiring don't (no moving, wiring, deleting, pasting, stage, flip,
 * rotation or scale: Inspector `layoutLocked`).
 * A narrow desktop window keeps the full editor unless it is very narrow.
 */
import { useSyncExternalStore } from 'react';

export const COMPACT_QUERY = '(pointer: coarse) and (max-width: 1100px), (max-width: 560px)';

const mq = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(COMPACT_QUERY) : undefined);

function subscribe(l: () => void) {
  const m = mq();
  m?.addEventListener?.('change', l);
  return () => m?.removeEventListener?.('change', l);
}

/** True when the compact layout applies; follows window resizes and rotation. */
export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, () => !!mq()?.matches, () => false);
}
