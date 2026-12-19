import { describe, expect, it } from 'vitest';
import { MAX_RECENT, withRecent, type RecentFile } from './recentFiles';

// Fake handles: the same file when the names match (real handles compare with isSameEntry).
const h = (name: string) => ({ name }) as unknown as FileSystemFileHandle;
const same = async (a: FileSystemFileHandle, b: FileSystemFileHandle) => a.name === b.name;
const entry = (name: string, at: number): RecentFile => ({ name, handle: h(name), at });

describe('recent files', () => {
  it('puts the file first and drops its older entry', async () => {
    const list = [entry('a.json', 3), entry('b.json', 2), entry('c.json', 1)];
    const next = await withRecent(list, h('b.json'), 10, same);
    expect(next.map((r) => r.name)).toEqual(['b.json', 'a.json', 'c.json']);
    expect(next[0].at).toBe(10);
  });

  it(`keeps at most ${MAX_RECENT}`, async () => {
    const list = Array.from({ length: MAX_RECENT }, (_, i) => entry(`f${i}.json`, i));
    const next = await withRecent(list, h('new.json'), 99, same);
    expect(next).toHaveLength(MAX_RECENT);
    expect(next[0].name).toBe('new.json');
    expect(next.some((r) => r.name === `f${MAX_RECENT - 1}.json`)).toBe(false);
  });
});
