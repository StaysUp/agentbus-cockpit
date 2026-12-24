import { describe, expect, it } from 'vitest';
import { plainSessionTitle } from '../data/plainTitle';

describe('plainSessionTitle', () => {
  it('strips bold and keeps the first line of a long prompt', () => {
    const raw =
      'Build landing L2 …: policy lines on keys decide. **Read first:** /Users/ivankrivonos/example/policy.md';
    expect(plainSessionTitle(raw)).toBe(
      'Build landing L2 …: policy lines on keys decide. Read first: /Users/ivankrivonos/example/policy.md',
    );
  });

  it('uses the first non-empty line and strips markdown headings', () => {
    expect(plainSessionTitle('# Title\nbody and more')).toBe('Title');
    expect(plainSessionTitle('## Heading ##')).toBe('Heading');
    expect(plainSessionTitle('Explain the operator #')).toBe('Explain the operator #');
  });

  it('strips list markers, task boxes, blockquotes, links, autolinks, and inline code', () => {
    expect(plainSessionTitle('- Do [the thing](https://x.test) with `code`')).toBe('Do the thing with code');
    expect(plainSessionTitle('1. First step')).toBe('First step');
    expect(plainSessionTitle('> - [x] ## **Quoted** task')).toBe('Quoted task');
    expect(plainSessionTitle('See ![diagram](img.png) and <https://x.test>')).toBe('See diagram and https://x.test');
    expect(plainSessionTitle('~~old~~ __new__')).toBe('old new');
  });

  it('skips code-fence and horizontal-rule lines to pick the first text line', () => {
    expect(plainSessionTitle('---\nReal title')).toBe('Real title');
    expect(plainSessionTitle('```ts\nconst x = 1;\n```')).toBe('const x = 1;');
    expect(plainSessionTitle('---\n* * *')).toBe('');
  });

  it('keeps code-span contents verbatim', () => {
    expect(plainSessionTitle('Fix `__init__` and `**kwargs`')).toBe('Fix __init__ and **kwargs');
    expect(plainSessionTitle('```code``` inline')).toBe('code inline');
  });

  it('keeps single * and _ and identifier underscores intact', () => {
    expect(plainSessionTitle('fix_user_auth')).toBe('fix_user_auth');
    expect(plainSessionTitle('use snake_case_names')).toBe('use snake_case_names');
    expect(plainSessionTitle('__init__.py cleanup')).toBe('__init__.py cleanup');
    expect(plainSessionTitle('foo__bar and foo.__init__')).toBe('foo__bar and foo.__init__');
    expect(plainSessionTitle('2 * 3 = 6 and 4 * 5 = 20')).toBe('2 * 3 = 6 and 4 * 5 = 20');
  });

  it('handles long unmatched brackets linearly', () => {
    const brackets = '['.repeat(32000);
    expect(plainSessionTitle(brackets)).toBe(brackets);
  });

  it('returns empty when there is no text', () => {
    expect(plainSessionTitle('')).toBe('');
    expect(plainSessionTitle('\n  \n')).toBe('');
  });
});
