import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataRootFor } from './standalone';

describe('dataRootFor (standalone app data folder)', () => {
  const exe = join('/apps', 'cryoschem-linux-x64');
  const home = join('/home', 'u');
  it('is portable when a datasheets folder or config file sits next to the executable', () => {
    expect(dataRootFor(exe, (p) => p === join('/apps', 'datasheets'), home)).toEqual({ root: join('/apps'), portable: true });
    expect(dataRootFor(exe, (p) => p === join('/apps', 'cryoschem.config.json'), home).portable).toBe(true);
  });
  it('defaults to Documents/CryoSchem, or ~/CryoSchem without a Documents folder', () => {
    expect(dataRootFor(exe, (p) => p === join(home, 'Documents'), home)).toEqual({ root: join(home, 'Documents', 'CryoSchem'), portable: false });
    expect(dataRootFor(exe, () => false, home)).toEqual({ root: join(home, 'CryoSchem'), portable: false });
  });
});
