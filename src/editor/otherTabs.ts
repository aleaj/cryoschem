/**
 * Detects other tabs of the app in the same browser (BroadcastChannel). The autosave is one IndexedDB entry shared by
 * all tabs (editor/autosave.ts): whichever tab writes last wins, so two tabs editing silently overwrite each other.
 *
 * Protocol: a tab announces itself ("hello"); every tab that hears it answers ("here") and then pings now and then,
 * so a tab that was open first and one that opened later see each other. Closing a tab says "bye". A tab that
 * vanishes without saying so (crash) is dropped after PEER_TTL_MS. Nothing is shown with a single tab, and nothing
 * happens (no notice, no error) where BroadcastChannel is unavailable.
 *
 * `applyMessage` / `prune` are pure (tested); `watchOtherTabs` is the thin wiring around them.
 */
export const TABS_CHANNEL = 'cryoschem:tabs';
/** How often an open tab pings. Hidden tabs may run timers only about once a minute, hence the long TTL. */
export const HEARTBEAT_MS = 20_000;
/** A tab not heard from for this long counts as closed (it normally says "bye"; this covers crashes). */
export const PEER_TTL_MS = 150_000;

export type TabMessageType = 'hello' | 'here' | 'ping' | 'bye';
export interface TabMessage { app: 'cryoschem'; type: TabMessageType; id: string }

/** The other tabs known so far: tab id → time (ms) of the last message from it. */
export type Peers = ReadonlyMap<string, number>;

/** A message from another tab, or undefined for anything else on the channel. */
export function parseTabMessage(data: unknown): TabMessage | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const m = data as Record<string, unknown>;
  if (m.app !== 'cryoschem' || typeof m.id !== 'string' || !m.id) return undefined;
  if (m.type !== 'hello' && m.type !== 'here' && m.type !== 'ping' && m.type !== 'bye') return undefined;
  return { app: 'cryoschem', type: m.type, id: m.id };
}

/** The peers after a message at time `now`. Messages from this tab itself are ignored; "bye" removes the sender. */
export function applyMessage(peers: Peers, msg: TabMessage, self: string, now: number): Peers {
  if (msg.id === self) return peers;
  const next = new Map(peers);
  if (msg.type === 'bye') next.delete(msg.id);
  else next.set(msg.id, now);
  return next;
}

/** The peers that were heard from within the last `ttl` ms. */
export function prune(peers: Peers, now: number, ttl = PEER_TTL_MS): Peers {
  const next = new Map([...peers].filter(([, seen]) => now - seen <= ttl));
  return next.size === peers.size ? peers : next;
}

/** The notice text for `n` other tabs (n ≥ 1). */
export function otherTabsNotice(n: number): string {
  return `CryoSchem is also open in ${n === 1 ? 'another tab' : `${n} other tabs`}. Autosave keeps the last edit from either tab: save to a file to keep both.`;
}

/** The part of BroadcastChannel used here (a fake in tests). */
export interface ChannelLike {
  postMessage(message: unknown): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  close(): void;
}

export interface WatchOptions {
  /** Channel to use instead of a real BroadcastChannel (tests). */
  channel?: ChannelLike;
  /** This tab's id (default: random). */
  id?: string;
  now?: () => number;
}

/**
 * Starts watching. `onCount` is called with the number of other live tabs whenever it changes (not for the initial 0).
 * Returns a function that says "bye" and stops. Without BroadcastChannel it does nothing and never calls `onCount`.
 */
export function watchOtherTabs(onCount: (others: number) => void, opts: WatchOptions = {}): () => void {
  let ch: ChannelLike | undefined = opts.channel;
  if (!ch) {
    try { ch = typeof BroadcastChannel === 'undefined' ? undefined : (new BroadcastChannel(TABS_CHANNEL) as unknown as ChannelLike); }
    catch { ch = undefined; }
  }
  if (!ch) return () => {};
  const channel = ch;
  const id = opts.id ?? (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
  const now = opts.now ?? Date.now;
  let peers: Peers = new Map();
  let shown = 0;
  const send = (type: TabMessageType) => { try { channel.postMessage({ app: 'cryoschem', type, id } satisfies TabMessage); } catch { /* channel closed */ } };
  const publish = () => { if (peers.size !== shown) { shown = peers.size; onCount(shown); } };

  channel.onmessage = (ev) => {
    const msg = parseTabMessage(ev.data);
    if (!msg || msg.id === id) return;
    peers = applyMessage(peers, msg, id, now());
    if (msg.type === 'hello') send('here');
    publish();
  };
  const timer = setInterval(() => { send('ping'); peers = prune(peers, now()); publish(); }, HEARTBEAT_MS);
  // A page restored from the back/forward cache has missed everything: announce again.
  const onShow = (e: Event) => { if ((e as PageTransitionEvent).persisted) send('hello'); };
  const onHide = () => send('bye');
  if (typeof window !== 'undefined') { window.addEventListener('pageshow', onShow); window.addEventListener('pagehide', onHide); }
  send('hello');

  return () => {
    clearInterval(timer);
    if (typeof window !== 'undefined') { window.removeEventListener('pageshow', onShow); window.removeEventListener('pagehide', onHide); }
    send('bye');
    channel.onmessage = null;
    try { channel.close(); } catch { /* ignore */ }
  };
}
