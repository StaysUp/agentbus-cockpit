import { expect, it } from 'vitest';
import { joinDraft, parseDiff } from '../data/diffComments';

it('numbers old and new sides across hunks, skipping file headers and newline markers', () => {
  const diff = '--- a/file\n+++ b/file\n@@ -3,2 +4,3 @@\n a\n-b\n\\ No newline at end of file\n+c\n+d\n@@ -9,0 +11 @@\n+e\n';
  expect(parseDiff(diff).map((r) => [r.kind, r.old ?? 0, r.new ?? 0])).toEqual([
    ['meta', 0, 0], ['meta', 0, 0], ['hunk', 0, 0],
    ['ctx', 3, 4], ['del', 4, 0], ['meta', 0, 0], ['add', 0, 5], ['add', 0, 6],
    ['hunk', 0, 0], ['add', 0, 11],
  ]);
});

it('does not guess numbers after malformed or exhausted hunks', () => {
  const rows = parseDiff('@@ bad @@\n-x\n@@ -1 +1 @@\n-y\n+z\n+extra\n@@ -1 +2 @@\n-y');
  expect(rows.filter((r) => r.old || r.new).map((r) => r.text)).toEqual(['-y', '+z']);
});

it('preserves a draft without appending comments to a shell command', () => {
  expect(joinDraft(' ', 'note')).toBe('note');
  expect(joinDraft('draft', 'note')).toBe('draft\n\nnote');
  expect(joinDraft('!npm test', 'note')).toBe('note\n\n!npm test');
});
