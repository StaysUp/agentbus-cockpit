// First line of a session's default title with text, with common markdown marks
// dropped so replay fallback titles match AgentBus's plain-title rule.
// A single * or _ stays (globs, multiplication, snake_case), as does __ inside
// a word or dotted identifier (foo__bar, __init__.py). Code spans keep their
// inner text verbatim without backticks.

const LINE_BREAK = /\r\n|\r|\n|\u2028|\u2029|\u0085/;
const QUOTE_LEAD = /^(?:>\s*)+/;
const HEADING_LEAD = /^#{1,6}(?:\s+|$)/;
const LIST_LEAD = /^(?:[-*+]\s+|\d{1,9}[.)]\s+)/;
const TASK_LEAD = /^\[[ xX]\]\s+/;
const CODE_FENCE = /^(?:`{3,}[^`]*|~{3,}.*)$/;
const CLOSING_HASHES = /\s+#+$/;
const MARKS_ONLY = /^[-*_=#>\s]+$/;
const AUTOLINK = /<((?:https?|mailto):[^>\s]*)>/g;
const WORD_CHAR = /[\p{L}\p{N}_]/u;

export function plainSessionTitle(text: string): string {
  if (!text) return '';
  for (const raw of text.split(LINE_BREAK)) {
    let line = raw.trim();
    if (!line) continue;

    let wasHeading = false;
    for (;;) {
      const before = line;
      line = line.replace(QUOTE_LEAD, '');
      if (HEADING_LEAD.test(line)) {
        wasHeading = true;
        line = line.replace(HEADING_LEAD, '');
      }
      line = line.replace(LIST_LEAD, '');
      line = line.replace(TASK_LEAD, '');
      if (line === before) break;
    }

    if (CODE_FENCE.test(line)) continue;
    if (wasHeading) {
      line = line.replace(CLOSING_HASHES, '');
    }

    line = stripInline(line).replace(/\s+/g, ' ').trim();
    if (line && !MARKS_ONLY.test(line)) {
      return line;
    }
  }
  return '';
}

// Strip inline markdown outside code spans while keeping code-span text verbatim.
// Code spans are masked with placeholders first so emphasis and link pairs
// wrapping a code span (e.g. **Run `cmd` now** or [`app.js`](url)) still match.
function stripInline(line: string): string {
  if (!line.includes('`')) {
    return stripInlineMarks(line);
  }

  let sentinelCode = 0xe000;
  while (sentinelCode <= 0xf8ff && line.includes(String.fromCharCode(sentinelCode))) {
    sentinelCode++;
  }
  const sep = String.fromCharCode(sentinelCode);

  const spans: string[] = [];
  let masked = '';
  let i = 0;
  while (i < line.length) {
    const tick = line.indexOf('`', i);
    if (tick < 0) {
      masked += line.slice(i);
      break;
    }
    let ticks = 1;
    while (tick + ticks < line.length && line[tick + ticks] === '`') ticks++;
    const delim = '`'.repeat(ticks);
    const close = line.indexOf(delim, tick + ticks);
    if (close < 0) {
      masked += line.slice(i);
      break;
    }
    masked += line.slice(i, tick);
    masked += `${sep}${spans.length}${sep}`;
    spans.push(line.slice(tick + ticks, close));
    i = close + ticks;
  }

  if (spans.length === 0) {
    return stripInlineMarks(line);
  }

  const stripped = stripInlineMarks(masked);
  let out = '';
  let pos = 0;
  while (pos < stripped.length) {
    const start = stripped.indexOf(sep, pos);
    if (start < 0) {
      out += stripped.slice(pos);
      break;
    }
    const end = stripped.indexOf(sep, start + 1);
    if (end < 0) {
      out += stripped.slice(pos);
      break;
    }
    out += stripped.slice(pos, start);
    const idx = Number(stripped.slice(start + 1, end));
    out += spans[idx] ?? '';
    pos = end + 1;
  }
  return out;
}

function stripInlineMarks(text: string): string {
  let out = stripLinks(text);
  out = out.replace(AUTOLINK, '$1');
  out = stripPaired(out, '**', false);
  out = stripPaired(out, '__', true);
  out = stripPaired(out, '~~', false);
  return out;
}

type Chunk = string | Chunk[];

// Linear-time [label](url) and ![alt](src) replacement without backtracking.
// Handles balanced brackets in labels (including [![alt](img)](url)) and
// balanced parentheses in destinations (e.g. [doc](https://x.test/a_(b))).
function stripLinks(text: string): string {
  if (!text.includes('](')) return text;

  // Precompute matching ')' for every '(' in O(n) so unmatched '(' never rescans.
  const parenMatch = new Map<number, number>();
  const parenStack: number[] = [];
  for (let idx = 0; idx < text.length; idx++) {
    const ch = text[idx];
    if (ch === '(') {
      parenStack.push(idx);
    } else if (ch === ')' && parenStack.length > 0) {
      parenMatch.set(parenStack.pop()!, idx);
    }
  }

  const frames: { isImage: boolean; parts: Chunk[] }[] = [{ isImage: false, parts: [] }];
  let runStart = 0;
  const flushRun = (end: number) => {
    if (end > runStart) {
      frames[frames.length - 1].parts.push(text.slice(runStart, end));
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '!' && i + 1 < text.length && text[i + 1] === '[') {
      flushRun(i);
      frames.push({ isImage: true, parts: [] });
      i += 2;
      runStart = i;
    } else if (ch === '[') {
      flushRun(i);
      frames.push({ isImage: false, parts: [] });
      i += 1;
      runStart = i;
    } else if (ch === ']' && frames.length > 1) {
      flushRun(i);
      const frame = frames.pop()!;
      const parent = frames[frames.length - 1].parts;
      const parenClose = i + 1 < text.length && text[i + 1] === '(' ? parenMatch.get(i + 1) : undefined;
      if (parenClose !== undefined) {
        parent.push(frame.parts);
        i = parenClose + 1;
      } else {
        parent.push(frame.isImage ? '![' : '[', frame.parts, ']');
        i += 1;
      }
      runStart = i;
    } else {
      i += 1;
    }
  }
  flushRun(text.length);

  // Unwind any unclosed '[' frames verbatim.
  for (let k = 1; k < frames.length; k++) {
    frames[0].parts.push(frames[k].isImage ? '![' : '[', frames[k].parts);
  }

  // Flatten iteratively to stay strictly O(n) with no call-stack growth.
  const out: string[] = [];
  const walk: Chunk[] = [frames[0].parts];
  while (walk.length > 0) {
    const cur = walk.pop()!;
    if (typeof cur === 'string') {
      out.push(cur);
    } else {
      for (let k = cur.length - 1; k >= 0; k--) {
        walk.push(cur[k]);
      }
    }
  }
  return out.join('');
}

function isBoundaryBefore(text: string, idx: number): boolean {
  if (idx === 0) return true;
  const prev = text[idx - 1];
  if (WORD_CHAR.test(prev)) return false;
  if (prev === '.' && idx >= 2 && WORD_CHAR.test(text[idx - 2])) return false;
  return true;
}

function isBoundaryAfter(text: string, idx: number): boolean {
  if (idx >= text.length) return true;
  const next = text[idx];
  if (WORD_CHAR.test(next)) return false;
  if (next === '.' && idx + 1 < text.length && WORD_CHAR.test(text[idx + 1])) return false;
  return true;
}

// Linear-time paired delimiter stripper (**bold**, ~~strike~~, __bold__).
function stripPaired(text: string, delim: string, wordBoundary: boolean): string {
  const len = delim.length;
  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf(delim, i);
    if (open < 0) {
      out += text.slice(i);
      break;
    }
    const contentStart = open + len;
    if (
      contentStart >= text.length ||
      /\s/.test(text[contentStart]) ||
      (wordBoundary && !isBoundaryBefore(text, open))
    ) {
      out += text.slice(i, contentStart);
      i = contentStart;
      continue;
    }
    let search = contentStart;
    let close = -1;
    while (search < text.length) {
      const candidate = text.indexOf(delim, search);
      if (candidate < 0) break;
      if (
        candidate > contentStart &&
        !/\s/.test(text[candidate - 1]) &&
        (!wordBoundary || isBoundaryAfter(text, candidate + len))
      ) {
        close = candidate;
        break;
      }
      search = candidate + len;
    }
    if (close < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, open);
    out += text.slice(contentStart, close);
    i = close + len;
  }
  return out;
}
