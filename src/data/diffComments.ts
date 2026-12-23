import { clip } from '../utils/format';

// Comments a person writes on the lines of a diff, and the message they make.
// Nothing here is stored by AgentBus: a comment is part of a message until the
// person sends it.

// Which file a line is in: the old one (a removed line), the new one (an added
// line), or both (ctx).
export type DiffSide = 'old' | 'new' | 'ctx';

export interface DiffRow {
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta';
  // The line as the diff has it, with its first +, - or space.
  text: string;
  // Set only when the line's number is known, which is what makes it a line
  // to comment on. A removed line has old, an added one new, a context line both.
  side?: DiffSide;
  old?: number;
  new?: number;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

// The rows of one file's diff. "---" and "+++" name the file only above its
// first hunk; in a hunk, a line that starts with them is a removed line that
// starts "--" or an added one that starts "++". Numbers come from the hunk's
// header: under one that cannot be read, or past the lines it counts, a line
// keeps its colour and has no number, never a guessed one.
export function parseDiff(diff: string | undefined): DiffRow[] {
  if (!diff) return [];
  let inHunk = false;
  // The next line's number on each side, and how many the hunk still holds.
  let old = 1;
  let now = 1;
  let oldLeft = 0;
  let newLeft = 0;
  return diff
    .replace(/\n$/, '')
    .split('\n')
    .map((text): DiffRow => {
      if (text.startsWith('@@')) {
        inHunk = true;
        oldLeft = newLeft = 0;
        const m = HUNK.exec(text);
        if (!m) return { kind: 'hunk', text };
        const [oldAt, newAt] = [Number(m[1]), Number(m[3])];
        const [oldCount, newCount] = [Number(m[2] ?? 1), Number(m[4] ?? 1)];
        // Past the safe integers, two lines could get the same number.
        if (![oldAt + oldCount, newAt + newCount].every(Number.isSafeInteger)) return { kind: 'hunk', text };
        // A hunk that goes back over lines already numbered is not readable
        // either. A side with no lines names the line before it, so it may.
        if ((oldCount > 0 && oldAt < old) || (newCount > 0 && newAt < now)) return { kind: 'hunk', text };
        if (oldCount > 0) old = oldAt;
        if (newCount > 0) now = newAt;
        oldLeft = oldCount;
        newLeft = newCount;
        return { kind: 'hunk', text };
      }
      if (!inHunk && (text.startsWith('+++') || text.startsWith('---'))) return { kind: 'meta', text };
      // A line the header did not count: the counts are wrong, so no line after
      // it in this hunk has a number either.
      const uncounted = (kind: DiffRow['kind']): DiffRow => {
        oldLeft = newLeft = 0;
        return { kind, text };
      };
      if (text.startsWith('+')) {
        if (newLeft === 0) return uncounted('add');
        newLeft--;
        return { kind: 'add', text, side: 'new', new: now++ };
      }
      if (text.startsWith('-')) {
        if (oldLeft === 0) return uncounted('del');
        oldLeft--;
        return { kind: 'del', text, side: 'old', old: old++ };
      }
      // "\ No newline at end of file" is about the line above, not a line.
      if (text.startsWith('\\')) return { kind: 'meta', text };
      // An empty context line may have lost its one space.
      const isContext = text.startsWith(' ') || text === '' || text === '\r';
      if (!isContext || oldLeft === 0 || newLeft === 0) return uncounted('ctx');
      oldLeft--;
      newLeft--;
      return { kind: 'ctx', text, side: 'ctx', old: old++, new: now++ };
    });
}

// The number a row shows: the new file's, or the old one's for a removed line.
export const rowNumber = (r: Pick<DiffRow, 'old' | 'new'>) => r.new ?? r.old;

export interface DiffComment {
  // Its line: path, side, numbers and text. The same line has one comment.
  id: string;
  path: string;
  side: DiffSide;
  old?: number;
  new?: number;
  text: string;
  // Up to CONTEXT lines above it in its hunk, quoted with it.
  before: string[];
  note: string;
}

const CONTEXT = 3;
const LINE_MAX = 200;

const lineId = (path: string, r: DiffRow) => [path, r.side, r.old, r.new, r.text].join('\n');

// An empty comment on row i, or null when that row is not a line to comment on.
export function commentOn(path: string, rows: DiffRow[], i: number): DiffComment | null {
  const r = rows[i];
  if (!r?.side) return null;
  const before: string[] = [];
  for (let k = i - 1; k >= 0 && rows[k].kind !== 'hunk' && before.length < CONTEXT; k--) {
    if (rows[k].side) before.unshift(rows[k].text);
  }
  return { id: lineId(path, r), path, side: r.side, old: r.old, new: r.new, text: r.text, before, note: '' };
}

// Where the comment's line is in its file's diff now; -1 when no line has its
// side, numbers and text any more. A context line has both its numbers to match.
export function rowOf(c: DiffComment, rows: DiffRow[]): number {
  return rows.findIndex((r) => r.side === c.side && r.old === c.old && r.new === c.new && r.text === c.text);
}

export const isShown = (c: DiffComment, rows: DiffRow[]) => rowOf(c, rows) >= 0;

// An open box with nothing in it is not a comment yet.
export const isFilled = (c: DiffComment) => c.note.trim() !== '';

export const countComments = (n: number) => `${n} ${n === 1 ? 'comment' : 'comments'}`;

// A path as one line of plain text. A file's name may hold a line break or
// backticks, which would start a block of their own in the message: such a
// path is quoted, with its control characters escaped.
function plainPath(path: string): string {
  if (!/[\p{Cc}\p{Zl}\p{Zp}`]/u.test(path)) return path;
  return JSON.stringify(path).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

// "src/a.ts:42 (new, added line)": the side is said, since a removed line's
// number is the old file's.
export function commentPlace(c: DiffComment): string {
  const side =
    c.side === 'new' ? 'new, added line' : c.side === 'old' ? 'old, removed line' : `context, old ${c.old} / new ${c.new}`;
  return `${plainPath(c.path)}:${rowNumber(c)} (${side})`;
}

export const LINE_CHANGED = 'This line changed since the comment was written. Trust the quote, not the line number.';

function quote(c: DiffComment): string {
  const lines = [...c.before, c.text].map((l) => clip(l.replace(/\r$/, ''), LINE_MAX));
  // The fence is longer than any run of backticks in the lines, so they never end it.
  const longest = Math.max(0, ...lines.flatMap((l) => (l.match(/`+/g) ?? []).map((run) => run.length)));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [`${fence}diff`, ...lines, fence].join('\n');
}

// The message the comments make, by path and line: each one's place, its line
// quoted with the lines above it, then the note. rowsOf gives a file's diff as
// it is now: a line still in it is quoted from there, and one that is not
// keeps the quote it was written on and says so.
export function commentMessage(comments: DiffComment[], rowsOf: (path: string) => DiffRow[]): string {
  return comments
    .filter(isFilled)
    .sort((a, b) => (a.path === b.path ? rowNumber(a)! - rowNumber(b)! || (a.new ?? 0) - (b.new ?? 0) : a.path < b.path ? -1 : 1))
    .map((c, i) => {
      const rows = rowsOf(c.path);
      const now = commentOn(c.path, rows, rowOf(c, rows));
      const at = now ?? c;
      return [`${i + 1}. ${commentPlace(at)}`, ...(now ? [] : [LINE_CHANGED]), quote(at), c.note.trim()].join('\n');
    })
    .join('\n\n');
}

// The message box's draft with text added after a blank line. A draft that
// starts with "!" runs as a command, and added lines would become part of it,
// so there the text goes first.
export function joinDraft(draft: string, text: string): string {
  if (draft.trim() === '') return text;
  return draft.trimStart().startsWith('!') ? `${text}\n\n${draft}` : `${draft.trimEnd()}\n\n${text}`;
}
