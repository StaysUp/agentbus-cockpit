import { describe, expect, it } from 'vitest';
import { plainSessionTitle } from '../data/plainTitle';
import { plainSessionTitleRef } from './plainTitleRef';

const LINK_CHARS = 'a()[]<>\\"\' _:b/.*';

function randomLinkLine(len: number, seed: number): string {
  let s = '';
  for (let i = 0; i < len; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    s += LINK_CHARS[seed % LINK_CHARS.length]!;
  }
  return s;
}

describe('plainSessionTitle vs d25e472 reference', () => {
  it('matches reference on regression cases', () => {
    const cases = [
      '[a](http://example.com/[b])',
      '[a](<foo\\>bar>)',
      '[a]('.repeat(20) + ')',
      '[a](b'.repeat(20) + ')',
      '[a](('.repeat(20) + ')',
      '[a]((()[b](http://x.test)',
      'src/**/*.ts',
    ];
    for (const c of cases) {
      expect(plainSessionTitle(c)).toBe(plainSessionTitleRef(c));
    }
  });

  it('matches reference on random link-heavy lines', () => {
    for (let seed = 1; seed < 40; seed++) {
      const line = randomLinkLine(8 + (seed % 40), seed);
      expect(plainSessionTitle(line)).toBe(plainSessionTitleRef(line));
    }
  });
});