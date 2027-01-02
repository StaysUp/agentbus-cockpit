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

  it('keeps code-span contents verbatim, including inside emphasis and links', () => {
    expect(plainSessionTitle('Fix `__init__` and `**kwargs`')).toBe('Fix __init__ and **kwargs');
    expect(plainSessionTitle('```code``` inline')).toBe('code inline');
    expect(plainSessionTitle('**Run `cmd` now**')).toBe('Run cmd now');
    expect(plainSessionTitle('[`app.js`](https://x.test)')).toBe('app.js');
    expect(plainSessionTitle('**Keep `$& $$ $1` intact**')).toBe('Keep $& $$ $1 intact');
  });

  it('closes a code span only at a backtick run of equal length', () => {
    expect(plainSessionTitle('`a`` b`')).toBe('a`` b');
    expect(plainSessionTitle('``a``` b``')).toBe('a``` b');
    expect(plainSessionTitle('``a` b``')).toBe('a` b');
  });

  it('survives a line that holds the whole private-use range', () => {
    let range = '';
    for (let cp = 0xe000; cp <= 0xf8ff; cp++) range += String.fromCharCode(cp);
    expect(plainSessionTitle(`\uF900 \`x\` ${range}`)).toBe(`\uF900 x ${range}`);
    expect(plainSessionTitle(`**\uF900 \`x\`** ${range}`)).toBe(`\uF900 x ${range}`);
  });

  it('ignores escaped parentheses, <...> destinations and quoted titles in links', () => {
    expect(plainSessionTitle('(Read [doc](url\\() then run tests)')).toBe('(Read doc then run tests)');
    expect(plainSessionTitle('[doc](<https://x.test/a(b>)')).toBe('doc');
    expect(plainSessionTitle('[doc](url "title (text")')).toBe('doc');
    expect(plainSessionTitle("[doc](url 'a) b')")).toBe('doc');
    expect(plainSessionTitle('[doc](url (a b))')).toBe('doc');
    expect(plainSessionTitle('[doc](url "unclosed)')).toBe('[doc](url "unclosed)');
  });

  it('handles balanced brackets in link labels and parentheses in destinations', () => {
    expect(plainSessionTitle('[doc](https://x.test/a_(b))')).toBe('doc');
    expect(plainSessionTitle('(see [doc](https://x.test/a_(b)))')).toBe('(see doc)');
    expect(plainSessionTitle('[doc](https://x.test/a_(b)')).toBe('[doc](https://x.test/a_(b)');
    expect(plainSessionTitle('[[a]](b)')).toBe('[a]');
    expect(plainSessionTitle('[a [b] c](https://x.test)')).toBe('a [b] c');
    expect(plainSessionTitle('[![alt](img.png)](https://x.test)')).toBe('alt');
  });

  it('keeps single * and _ and identifier underscores intact', () => {
    expect(plainSessionTitle('fix_user_auth')).toBe('fix_user_auth');
    expect(plainSessionTitle('use snake_case_names')).toBe('use snake_case_names');
    expect(plainSessionTitle('__init__.py cleanup')).toBe('__init__.py cleanup');
    expect(plainSessionTitle('foo__bar and foo.__init__')).toBe('foo__bar and foo.__init__');
    expect(plainSessionTitle('2 * 3 = 6 and 4 * 5 = 20')).toBe('2 * 3 = 6 and 4 * 5 = 20');
    expect(plainSessionTitle('src/**/*.ts and test/**/*.ts')).toBe('src/**/*.ts and test/**/*.ts');
    expect(plainSessionTitle('**bold**: path')).toBe('bold: path');
  });

  it('handles long unmatched brackets and parens linearly', () => {
    const brackets = '['.repeat(32000);
    expect(plainSessionTitle(brackets)).toBe(brackets);
    expect(plainSessionTitle(`${brackets}a](x)`)).toBe(`${'['.repeat(31999)}a`);
    const unclosed = '[a](b '.repeat(5000).trim();
    expect(plainSessionTitle(unclosed)).toBe(unclosed);
    const nestedOpen = '[a]('.repeat(20) + ')';
    expect(plainSessionTitle(nestedOpen)).toBe(
      '[a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a]([a](a',
    );
    const nestedBare = '[a](b'.repeat(20) + ')';
    expect(plainSessionTitle(nestedBare)).toBe(
      '[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](b[a](ba',
    );
    expect(plainSessionTitle(`[x](${'<'.repeat(8000)}`)).toBe('[x](' + '<'.repeat(8000));
    expect(plainSessionTitle('[doc](url "'.repeat(500) + 'tail')).toBe('[doc](url "'.repeat(500) + 'tail');
  });

  it('finishes pathological link markup without hanging', () => {
    expect(plainSessionTitle('[a]('.repeat(16_000) + ')')).toContain('(a');
    expect(plainSessionTitle('[a](b'.repeat(16_000) + ')')).toContain('(ba');
  });

  it('strips a link whose destination is longer than the old scan cap', () => {
    expect(plainSessionTitle(`[doc](https://x.test/${'a'.repeat(2033)})`)).toBe('doc');
  });

  it('masks a later code span after an unmatched backtick run', () => {
    expect(plainSessionTitle('a ` b ``__init__``')).toBe('a ` b __init__');
  });

  it('returns empty when there is no text', () => {
    expect(plainSessionTitle('')).toBe('');
    expect(plainSessionTitle('\n  \n')).toBe('');
  });
});
