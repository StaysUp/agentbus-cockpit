import { describe, expect, it } from 'vitest';
import { formatCount, formatTokens } from '../utils/format';

describe('formatCount', () => {
  it('stays in thousands below a million, and never reads 1000.0k', () => {
    expect(formatCount(999)).toBe('999');
    expect(formatCount(200000)).toBe('200.0k');
    expect(formatCount(999949)).toBe('999.9k');
  });
  it('reads a million or more in M', () => {
    expect(formatCount(999950)).toBe('1.0M');
    expect(formatCount(1000000)).toBe('1.0M');
    expect(formatCount(2500000)).toBe('2.5M');
    expect(formatCount(999949999)).toBe('999.9M');
  });
  it('reads a billion or more in B, never 1000.0M', () => {
    expect(formatCount(999950000)).toBe('1.0B');
    expect(formatCount(1000000000)).toBe('1.0B');
    expect(formatCount(2500000000)).toBe('2.5B');
  });
  it('rounds an exact half up, as 1.15 does', () => {
    expect(formatCount(1150)).toBe('1.2k');
    expect(formatCount(1150000)).toBe('1.2M');
  });
  it('formatTokens uses the same words', () => {
    expect(formatTokens({ input_tokens: 2000000, output_tokens: 500000 } as never)).toBe('2.5M');
  });
});
