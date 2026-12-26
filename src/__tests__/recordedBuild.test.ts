// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

// The product's own files, as text (tests left out).
const product = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../__tests__/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the recorded sessions are left out of a production build', () => {
  it('only data/recorded.ts names testdata, and only behind import.meta.env.DEV', () => {
    const naming = Object.keys(product).filter((f) => /testdata\//.test(product[f]));
    expect(naming).toEqual(['../data/recorded.ts']);
    const src = product['../data/recorded.ts'];
    // The one import of the file, and the test of the build that guards it.
    expect(src.match(/import\(/g)).toHaveLength(1);
    expect(src).toMatch(/import\.meta\.env\.DEV\s*\?\s*import\('\.\.\/\.\.\/testdata\/sessions-v0\.jsonl\?raw'\)/);
  });

  it('a production build ignores ?recorded and a kept replay, and has nothing to load', async () => {
    vi.stubEnv('DEV', false);
    const { wantsRecorded, loadSaved } = await import('../data/connection');
    const { HAS_RECORDED, loadRecorded } = await import('../data/recorded');
    expect(HAS_RECORDED).toBe(false);
    window.history.replaceState(null, '', '/?recorded');
    expect(wantsRecorded()).toBe(false);
    sessionStorage.setItem('agentbus.mode', 'replay');
    expect(loadSaved()).toBeNull();
    await expect(loadRecorded()).rejects.toThrow('This build has no recorded data.');
  });

  it('development has them: ?recorded asks for them, and they load', async () => {
    const { wantsRecorded } = await import('../data/connection');
    const { loadRecorded } = await import('../data/recorded');
    window.history.replaceState(null, '', '/?recorded');
    expect(wantsRecorded()).toBe(true);
    expect((await loadRecorded()).split('\n').length).toBeGreaterThan(10);
  });
});
