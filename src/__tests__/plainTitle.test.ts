import { describe, expect, it } from 'vitest';
import { plainSessionTitle } from '../data/plainTitle';

describe('plainSessionTitle', () => {
  it('strips bold and keeps the first line of a long prompt', () => {
    const raw =
      'Build landing L2 …: policy lines on keys decide. **Read first:** /Users/ivankrivonos/example/policy.md';
    expect(plainSessionTitle(raw)).toBe('Build landing L2 …: policy lines on keys decide. Read first: /Users/ivankrivonos/example/policy.md');
  });

  it('uses the first non-empty line and strips a markdown heading', () => {
    expect(plainSessionTitle('# Title\nbody and more')).toBe('Title');
  });

  it('leaves a short plain rename unchanged', () => {
    expect(plainSessionTitle('Fix login')).toBe('Fix login');
  });

  it('strips list markers, links, and inline code on the first line', () => {
    expect(plainSessionTitle('- Do [the thing](https://x.test) with `code`')).toBe('Do the thing with code');
    expect(plainSessionTitle('1. First step')).toBe('First step');
  });

  it('returns empty when there is no text', () => {
    expect(plainSessionTitle('')).toBe('');
    expect(plainSessionTitle('\n  \n')).toBe('');
  });
});