import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMessage, type ChannelLike, HEARTBEAT_MS, otherTabsNotice, PEER_TTL_MS, parseTabMessage, prune, watchOtherTabs } from './otherTabs';

const msg = (type: 'hello' | 'here' | 'ping' | 'bye', id: string) => ({ app: 'cryoschem' as const, type, id });

/** In-memory stand-in for BroadcastChannel: a message reaches every other channel on the bus, asynchronously like the real one. */
function bus() {
  const all = new Set<FakeChannel>();
  class FakeChannel implements ChannelLike {
    onmessage: ChannelLike['onmessage'] = null;
    closed = false;
    constructor() { all.add(this); }
    postMessage(m: unknown) {
      if (this.closed) throw new Error('closed');
      for (const c of all) if (c !== this && !c.closed) queueMicrotask(() => c.onmessage?.({ data: m }));
    }
    close() { this.closed = true; all.delete(this); }
  }
  return () => new FakeChannel();
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('pure parts', () => {
  it('parseTabMessage accepts only our messages', () => {
    expect(parseTabMessage(msg('hello', 'a'))).toEqual(msg('hello', 'a'));
    expect(parseTabMessage({ type: 'hello', id: 'a' })).toBeUndefined();
    expect(parseTabMessage({ app: 'cryoschem', type: 'other', id: 'a' })).toBeUndefined();
    expect(parseTabMessage({ app: 'cryoschem', type: 'ping', id: '' })).toBeUndefined();
    expect(parseTabMessage(null)).toBeUndefined();
    expect(parseTabMessage('hello')).toBeUndefined();
  });

  it('applyMessage adds, refreshes and removes peers, and ignores this tab', () => {
    let p = applyMessage(new Map(), msg('hello', 'b'), 'a', 100);
    expect([...p]).toEqual([['b', 100]]);
    p = applyMessage(p, msg('ping', 'b'), 'a', 200);
    expect([...p]).toEqual([['b', 200]]);
    expect(applyMessage(p, msg('ping', 'a'), 'a', 300)).toBe(p);
    p = applyMessage(p, msg('bye', 'b'), 'a', 400);
    expect(p.size).toBe(0);
  });

  it('prune drops peers not heard from within the TTL and keeps the map when nothing expires', () => {
    const p = new Map([['b', 0], ['c', 1000]]);
    expect(prune(p, 1000)).toBe(p);
    expect([...prune(p, PEER_TTL_MS + 500)].map(([id]) => id)).toEqual(['c']);
    expect(prune(p, PEER_TTL_MS + 2000).size).toBe(0);
  });

  it('notice text is short and says what to do', () => {
    expect(otherTabsNotice(1)).toBe('CryoSchem is also open in another tab. Autosave keeps the last edit from either tab: save to a file to keep both.');
    expect(otherTabsNotice(3)).toContain('3 other tabs');
  });
});

describe('watchOtherTabs', () => {
  const stops: (() => void)[] = [];
  afterEach(() => { while (stops.length) stops.pop()!(); vi.useRealTimers(); });

  it('does nothing without BroadcastChannel', () => {
    const original = globalThis.BroadcastChannel;
    // @ts-expect-error simulate an old browser
    delete globalThis.BroadcastChannel;
    try {
      const calls: number[] = [];
      const stop = watchOtherTabs((n) => calls.push(n));
      stop();
      expect(calls).toEqual([]);
    } finally { globalThis.BroadcastChannel = original; }
  });

  it('a single tab never reports anything', async () => {
    const mk = bus();
    const calls: number[] = [];
    stops.push(watchOtherTabs((n) => calls.push(n), { channel: mk(), id: 'a' }));
    await settle();
    expect(calls).toEqual([]);
  });

  it('two tabs see each other, whichever opened first, and the notice goes away when one closes', async () => {
    const mk = bus();
    const a: number[] = [], b: number[] = [];
    const stopA = watchOtherTabs((n) => a.push(n), { channel: mk(), id: 'a' });
    await settle();
    const stopB = watchOtherTabs((n) => b.push(n), { channel: mk(), id: 'b' });
    stops.push(stopA, stopB);
    await settle();
    expect(a).toEqual([1]);
    expect(b).toEqual([1]);
    stopB();
    await settle();
    expect(a).toEqual([1, 0]);
  });

  it('three tabs count two others; a tab that stops answering expires', async () => {
    vi.useFakeTimers();
    let t = 0;
    const mk = bus();
    const a: number[] = [];
    stops.push(watchOtherTabs((n) => a.push(n), { channel: mk(), id: 'a', now: () => t }));
    const b = watchOtherTabs(() => {}, { channel: mk(), id: 'b', now: () => t });
    stops.push(b, watchOtherTabs(() => {}, { channel: mk(), id: 'c', now: () => t }));
    await vi.advanceTimersByTimeAsync(1);
    expect(a.at(-1)).toBe(2);
    // A crashed tab: it just stops (no "bye", no pings). Fake it by never advancing its clock: here, close its channel silently.
    const mk2 = bus();
    const x: number[] = [];
    const ch = mk2();
    stops.push(watchOtherTabs((n) => x.push(n), { channel: ch, id: 'x', now: () => t }));
    ch.onmessage?.({ data: msg('hello', 'ghost') });
    expect(x).toEqual([1]);
    t = PEER_TTL_MS + HEARTBEAT_MS + 1;
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    expect(x.at(-1)).toBe(0);
  });
});
