import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commentMessage, commentOn, commentPlace, DiffComment, DiffRow, isShown, joinDraft, LINE_CHANGED, parseDiff } from '../data/diffComments';

// Each row as [kind, side, old, new], the parts a line's number rests on.
const shape = (rows: DiffRow[]) => rows.map((r) => [r.kind, r.side ?? '', r.old ?? 0, r.new ?? 0]);

const DIFF = `--- a/src/login.ts
+++ b/src/login.ts
@@ -40,4 +40,5 @@ function login() {
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 return a;
 // end
`;

function comment(path: string, diff: string, text: string, note: string): DiffComment {
  const rows = parseDiff(diff);
  const c = commentOn(path, rows, rows.findIndex((r) => r.text === text));
  if (!c) throw new Error(`no line to comment on: ${text}`);
  return { ...c, note };
}
const files = (m: Record<string, string>) => (path: string) => parseDiff(m[path]);

describe('parseDiff', () => {
  it('numbers each side: added by the new file, removed by the old, context by both', () => {
    expect(shape(parseDiff(DIFF))).toEqual([
      ['meta', '', 0, 0],
      ['meta', '', 0, 0],
      ['hunk', '', 0, 0],
      ['ctx', 'ctx', 40, 40],
      ['del', 'old', 41, 0],
      ['add', 'new', 0, 41],
      ['add', 'new', 0, 42],
      ['ctx', 'ctx', 42, 43],
      ['ctx', 'ctx', 43, 44],
    ]);
  });

  it('starts again at each hunk', () => {
    expect(shape(parseDiff('@@ -1 +1 @@\n-a\n+b\n@@ -90,2 +90,2 @@\n x\n-y\n+z\n')).slice(3)).toEqual([
      ['hunk', '', 0, 0],
      ['ctx', 'ctx', 90, 90],
      ['del', 'old', 91, 0],
      ['add', 'new', 0, 91],
    ]);
  });

  it('a line in a hunk that starts --- or +++ is a removed or added line', () => {
    expect(shape(parseDiff('--- a/q.sql\n+++ b/q.sql\n@@ -1 +1 @@\n--- old note\n+++ new note\n'))).toEqual([
      ['meta', '', 0, 0],
      ['meta', '', 0, 0],
      ['hunk', '', 0, 0],
      ['del', 'old', 1, 0],
      ['add', 'new', 0, 1],
    ]);
  });

  it('"\\ No newline at end of file" takes no number, also between the two sides', () => {
    expect(shape(parseDiff('@@ -7 +7 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n'))).toEqual([
      ['hunk', '', 0, 0],
      ['del', 'old', 7, 0],
      ['meta', '', 0, 0],
      ['add', 'new', 0, 7],
      ['meta', '', 0, 0],
    ]);
  });

  it('reads zero counts: a new file, a deleted file, an insertion after an earlier hunk', () => {
    expect(shape(parseDiff('@@ -0,0 +1,2 @@\n+a\n+b\n')).slice(1)).toEqual([['add', 'new', 0, 1], ['add', 'new', 0, 2]]);
    expect(shape(parseDiff('@@ -1,2 +0,0 @@\n-a\n-b\n')).slice(1)).toEqual([['del', 'old', 1, 0], ['del', 'old', 2, 0]]);
    expect(shape(parseDiff('@@ -5 +5 @@\n-a\n+b\n@@ -5,0 +6 @@\n+c\n')).at(-1)).toEqual(['add', 'new', 0, 6]);
  });

  it('under a header it cannot read, lines keep their colour and get no number', () => {
    for (const head of ['@@ garbage @@', '@@', '@@@ -1 -1 +1 @@@']) {
      expect(shape(parseDiff(`${head}\n-a\n+b\n c\n`))).toEqual([
        ['hunk', '', 0, 0],
        ['del', '', 0, 0],
        ['add', '', 0, 0],
        ['ctx', '', 0, 0],
      ]);
    }
  });

  it('lines the header does not count, and a hunk that goes back, get no number', () => {
    expect(shape(parseDiff('@@ -1 +1 @@\n-a\n+b\n+c\n d\n')).slice(3)).toEqual([['add', '', 0, 0], ['ctx', '', 0, 0]]);
    expect(shape(parseDiff('@@ -9 +9 @@\n-a\n+b\n@@ -2 +2 @@\n-c\n+d\n')).slice(4)).toEqual([['del', '', 0, 0], ['add', '', 0, 0]]);
  });

  it('a diff cut off in a hunk keeps the numbers it has; no diff or a binary one has no line', () => {
    expect(shape(parseDiff('@@ -1,50 +1,50 @@\n a\n+b'))).toEqual([['hunk', '', 0, 0], ['ctx', 'ctx', 1, 1], ['add', 'new', 0, 2]]);
    expect(parseDiff(undefined)).toEqual([]);
    expect(parseDiff('')).toEqual([]);
    expect(parseDiff('Binary files a/x.png and b/x.png differ\n').some((r) => r.side)).toBe(false);
  });

  it('an empty context line that lost its space still counts', () => {
    expect(shape(parseDiff('@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n')).slice(2)).toEqual([
      ['ctx', 'ctx', 2, 2],
      ['del', 'old', 3, 0],
      ['add', 'new', 0, 3],
    ]);
  });
});

describe('commentOn and isShown', () => {
  it('there is no comment on a header or an unnumbered line', () => {
    const rows = parseDiff('@@ what @@\n+a\n');
    expect(commentOn('a', rows, 0)).toBeNull();
    expect(commentOn('a', rows, 1)).toBeNull();
    expect(commentOn('a', rows, 9)).toBeNull();
  });

  it('is shown while its side, number and text are in the diff', () => {
    const c = comment('a', DIFF, '+const c = 4;', 'x');
    expect(isShown(c, parseDiff(DIFF))).toBe(true);
    // Another text on its line, its text on another line, its text on the other side, no diff.
    expect(isShown(c, parseDiff(DIFF.replace('const c = 4', 'const c = 5')))).toBe(false);
    expect(isShown(c, parseDiff(DIFF.replace('+40,5', '+41,5')))).toBe(false);
    expect(isShown({ ...c, side: 'old', old: 42, new: undefined }, parseDiff(DIFF))).toBe(false);
    expect(isShown(c, [])).toBe(false);
  });
});

describe('commentMessage', () => {
  it('names the side of each line', () => {
    expect(commentPlace(comment('src/login.ts', DIFF, '+const c = 4;', ''))).toBe('src/login.ts:42 (new, added line)');
    expect(commentPlace(comment('src/login.ts', DIFF, '-const b = 2;', ''))).toBe('src/login.ts:41 (old, removed line)');
    expect(commentPlace(comment('src/login.ts', DIFF, ' return a;', ''))).toBe('src/login.ts:43 (context, old 42 / new 43)');
  });

  it('quotes the line under the three above it, then the note', () => {
    expect(commentMessage([comment('src/login.ts', DIFF, '+const c = 4;', '  Is c used?\n')], files({ 'src/login.ts': DIFF }))).toBe(
      [
        '1. src/login.ts:42 (new, added line)',
        '```diff',
        ' const a = 1;',
        '-const b = 2;',
        '+const b = 3;',
        '+const c = 4;',
        '```',
        'Is c used?',
      ].join('\n')
    );
  });

  it('the lines above stop at the hunk', () => {
    const d = '@@ -1 +1 @@\n-a\n+b\n@@ -9,2 +9,2 @@\n x\n-y\n+z\n';
    expect(comment('f', d, '-y', '').before).toEqual([' x']);
    expect(comment('f', d, ' x', '').before).toEqual([]);
  });

  it('goes by path, then line, whatever order they were written in, and leaves empty ones out', () => {
    const paths = { 'web/a.ts': DIFF, 'api/a.ts': DIFF };
    const out = commentMessage(
      [
        comment('web/a.ts', DIFF, ' const a = 1;', 'four'),
        comment('api/a.ts', DIFF, ' return a;', 'three'),
        comment('api/a.ts', DIFF, '+const b = 3;', 'two'),
        comment('api/a.ts', DIFF, '-const b = 2;', 'one'),
        comment('api/a.ts', DIFF, ' // end', '  \n '),
      ],
      files(paths)
    );
    expect(out.match(/^\d+\. .*$/gm)).toEqual([
      '1. api/a.ts:41 (old, removed line)',
      '2. api/a.ts:41 (new, added line)',
      '3. api/a.ts:43 (context, old 42 / new 43)',
      '4. web/a.ts:40 (context, old 40 / new 40)',
    ]);
    expect(['one', 'two', 'three', 'four'].map((n) => out.indexOf(n))).toEqual(
      ['one', 'two', 'three', 'four'].map((n) => out.indexOf(n)).sort((a, b) => a - b)
    );
  });

  it('the fence is longer than the backticks in the lines', () => {
    const d = '@@ -0,0 +1,2 @@\n+````md\n+x\n';
    const out = commentMessage([comment('r.md', d, '+x', 'n')], files({ 'r.md': d }));
    expect(out.split('\n').slice(1)).toEqual(['`````diff', '+````md', '+x', '`````', 'n']);
  });

  it('cuts a line at 200 characters, never through an emoji, and drops a CR', () => {
    const long = '+' + 'x'.repeat(300);
    const emoji = '+' + 'y'.repeat(198) + '😀tail';
    const d = `@@ -0,0 +1,3 @@\n+crlf\r\n${long}\n${emoji}\n`;
    const lines = commentMessage([comment('f', d, emoji, 'n')], files({ f: d })).split('\n');
    expect(lines.slice(2, 5)).toEqual(['+crlf', '+' + 'x'.repeat(199), '+' + 'y'.repeat(198)]);
  });

  it('a line that changed since keeps its own quote and says so', () => {
    const c = comment('src/login.ts', DIFF, '+const c = 4;', 'Is c used?');
    const now = DIFF.replace('const c = 4', 'const c = 5');
    for (const at of [files({ 'src/login.ts': now }), files({})]) {
      const out = commentMessage([c], at);
      expect(out.startsWith(`1. src/login.ts:42 (new, added line)\n${LINE_CHANGED}\n\`\`\`diff\n`)).toBe(true);
      expect(out).toContain('+const c = 4;');
      expect(out).not.toContain('const c = 5');
    }
  });

  it('a line still there is quoted from the diff as it is now', () => {
    const c = comment('src/login.ts', DIFF, '+const c = 4;', 'n');
    const out = commentMessage([c], files({ 'src/login.ts': DIFF.replace('const b = 3', 'const b = 9') }));
    expect(out).toContain('+const b = 9;');
    expect(out).not.toContain(LINE_CHANGED);
  });
});

describe('joinDraft', () => {
  it('is the text alone in an empty box, and goes after a draft and a blank line', () => {
    expect(joinDraft('', 'T')).toBe('T');
    expect(joinDraft(' \n', 'T')).toBe('T');
    expect(joinDraft('Fix these:\n', 'T')).toBe('Fix these:\n\nT');
  });

  it('goes above a "!" draft, so it never becomes part of a command', () => {
    expect(joinDraft('!ls -la', 'T')).toBe('T\n\n!ls -la');
    expect(joinDraft('  !ls', 'T')).toBe('T\n\n  !ls');
    // Nothing to run yet, but text after it would be.
    expect(joinDraft('!', 'T')).toBe('T\n\n!');
  });
});

describe('The stylesheet', () => {
  const css = (f: string) => readFileSync(new URL(`../styles/${f}`, import.meta.url), 'utf8');
  it('draws the number from data-n, keeps the box in view, and keeps the lines\' height on a phone', () => {
    expect(css('app.css')).toMatch(/\.dl-n::before \{ content: attr\(data-n\); \}/);
    expect(css('app.css')).toMatch(/\.ch-diff\.numbered \{ container-type: inline-size; \}/);
    expect(css('app.css')).toMatch(/\.ch-diff \.ch-note \{ position: sticky; left: 0;[^}]*width: 100cqw/);
    expect(css('narrow.css')).toMatch(/#app \.ch-diff \.dl-n \{ min-height: 0; \}/);
  });
});
