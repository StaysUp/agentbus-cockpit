import { clip } from '../utils/format';

export interface DiffRow {
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta';
  text: string;
  old?: number;
  new?: number;
}

// A removed line belongs to the old file. Context consumes a line on both
// sides. Keep the colour but omit the button if a hunk has no reliable number.
export function parseDiff(diff?: string): DiffRow[] {
  if (!diff) return [];
  let inHunk = false;
  let old = 1, next = 1, oldLeft = 0, newLeft = 0;
  return diff.replace(/\n$/, '').split('\n').map((text): DiffRow => {
    if (text.startsWith('@@')) {
      inHunk = true;
      oldLeft = newLeft = 0;
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
      if (m) {
        const a = Number(m[1]), b = Number(m[3]);
        const oldCount = Number(m[2] ?? 1), newCount = Number(m[4] ?? 1);
        const forward = (!oldCount || a >= old) && (!newCount || b >= next);
        if (forward && Number.isSafeInteger(a + oldCount) && Number.isSafeInteger(b + newCount)) {
          if (oldCount) old = a;
          if (newCount) next = b;
          oldLeft = oldCount;
          newLeft = newCount;
        }
      }
      return { kind: 'hunk', text };
    }
    // Within a hunk, "---" and "+++" can be actual code.
    if (text.startsWith('\\') || (!inHunk && /^(---|\+\+\+)/.test(text))) return { kind: 'meta', text };
    const kind = text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : 'ctx';
    if ((kind !== 'add' && !oldLeft) || (kind !== 'del' && !newLeft) || (kind === 'ctx' && !/^( |\r?$)/.test(text))) {
      oldLeft = newLeft = 0;
      return { kind, text };
    }
    const row: DiffRow = { kind, text };
    if (kind !== 'add') {
      row.old = old++;
      oldLeft--;
    }
    if (kind !== 'del') {
      row.new = next++;
      newLeft--;
    }
    return row;
  });
}

export interface DiffComment {
  path: string;
  row: DiffRow;
  note: string;
}

export const sameLine = (a: DiffRow, b: DiffRow) => a.old === b.old && a.new === b.new && a.text === b.text;

export function commentPlace({ path, row }: DiffComment) {
  const name = /[\r\n`]/.test(path) ? JSON.stringify(path) : path;
  const side = row.kind === 'del' ? 'removed' : row.kind === 'add' ? 'added' : 'context';
  return `${name}:${row.new ?? row.old} (${side})`;
}

export function commentMessage(comments: DiffComment[], moved: DiffComment[]) {
  return comments.filter((c) => c.note.trim()).map((c, i) =>
    `${i + 1}. ${commentPlace(c)}${moved.includes(c) ? ' · line changed' : ''}\n> ${clip(c.row.text.trimEnd(), 200)}\n${c.note.trim()}`
  ).join('\n\n');
}

// Keep comments out of a "!" command.
export function joinDraft(draft: string, text: string) {
  if (!draft.trim()) return text;
  return draft.trimStart().startsWith('!') ? `${text}\n\n${draft}` : `${draft.trimEnd()}\n\n${text}`;
}
