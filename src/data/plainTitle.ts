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

  const sep = freeSeparator(line);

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
    const close = findClosingRun(line, tick + ticks, ticks);
    if (close < 0) {
      masked += line.slice(i, tick + ticks);
      i = tick + ticks;
      continue;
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
    const end = stripped.indexOf(sep, start + sep.length);
    if (end < 0) {
      out += stripped.slice(pos);
      break;
    }
    out += stripped.slice(pos, start);
    const idx = Number(stripped.slice(start + sep.length, end));
    out += spans[idx] ?? '';
    pos = end + sep.length;
  }
  return out;
}

// A code point that is not in `line` and is not whitespace, so a placeholder
// built from it cannot collide with the input. A line of n characters holds at
// most n distinct ones, so the search ends within n + 1 candidates.
function freeSeparator(line: string): string {
  const used = new Set<string>(line);
  for (let cp = 0xe000; cp <= 0x10ffff; cp++) {
    const ch = String.fromCodePoint(cp);
    if (!used.has(ch) && !/\s/.test(ch)) return ch;
  }
  // Unreachable: the input would need every code point above U+E000.
  return '\u0000';
}

// Index of the first backtick run of exactly `ticks` characters at or after
// `from`, or -1. A longer or shorter run is part of the span's text and is
// skipped whole, so the scan stays linear.
function findClosingRun(line: string, from: number, ticks: number): number {
  let pos = from;
  while (pos < line.length) {
    const next = line.indexOf('`', pos);
    if (next < 0) return -1;
    let run = 1;
    while (next + run < line.length && line[next + run] === '`') run++;
    if (run === ticks) return next;
    pos = next + run;
  }
  return -1;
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

const isSpace = (c: string) => c === ' ' || c === '\t';

// Precomputed: ')' count and next whitespace/tab from each index to end of line.
function linkEndSuffixTables(text: string): { rparen: Int32Array; nextSpace: Int32Array } {
  const n = text.length;
  const rparen = new Int32Array(n + 1);
  const nextSpace = new Int32Array(n + 1);
  nextSpace[n] = -1;
  rparen[n] = 0;
  for (let j = n - 1; j >= 0; j--) {
    rparen[j] = rparen[j + 1] + (text[j] === ')' ? 1 : 0);
    nextSpace[j] = isSpace(text[j]) ? j : nextSpace[j + 1];
  }
  return { rparen, nextSpace };
}

// Index of the ')' that closes the link whose '(' is at `open`, or -1, and the
// index after the last character examined (see linkEndReadTo).
function linkEndReadTo(
  text: string,
  open: number,
  suffix?: { rparen: Int32Array; nextSpace: Int32Array },
): { close: number; readTo: number } {
  const limit = text.length;
  let i = open + 1;
  while (i < limit && isSpace(text[i])) i++;

  if (i < limit && text[i] === '<') {
    i++;
    for (;;) {
      if (i >= limit || text[i] === '<') return { close: -1, readTo: i };
      if (text[i] === '\\') i += 2;
      else if (text[i] === '>') break;
      else i++;
    }
    i++;
  } else {
    let depth = 0;
    while (i < limit) {
      const c = text[i];
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (isSpace(c)) break;
      if (
        suffix &&
        depth > suffix.rparen[i] &&
        suffix.nextSpace[i] < 0
      ) {
        return { close: -1, readTo: i };
      }
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) break;
        depth--;
      }
      i++;
    }
  }

  const gapStart = i;
  while (i < limit && isSpace(text[i])) i++;
  const opener = i < limit ? text[i] : '';
  if (i > gapStart && (opener === '"' || opener === "'" || opener === '(')) {
    const closer = opener === '(' ? ')' : opener;
    i++;
    for (;;) {
      if (i >= limit) return { close: -1, readTo: i };
      if (text[i] === '\\') i += 2;
      else if (text[i] === closer) break;
      else i++;
    }
    i++;
    while (i < limit && isSpace(text[i])) i++;
  }
  const close = i < limit && text[i] === ')' ? i : -1;
  return { close, readTo: i };
}

// Linear-time [label](url) and ![alt](src) replacement without backtracking.
// Handles balanced brackets in labels (including [![alt](img)](url)) and
// destinations with parentheses, escapes, <...> and titles (see linkEndReadTo).
function stripLinks(text: string): string {
  if (!text.includes('](')) return text;

  const linkClose = new Int32Array(text.length).fill(-2);
  const suffix = linkEndSuffixTables(text);
  const nextClose: number[] = new Array(text.length + 1);
  nextClose[text.length] = -1;
  for (let j = text.length - 1; j >= 0; j--) {
    nextClose[j] = text[j] === ')' ? j : nextClose[j + 1];
  }

  const linkCloseAt = (open: number): number => {
    let cached = linkClose[open];
    if (cached !== -2) return cached;
    if (nextClose[open + 1] < 0) {
      linkClose[open] = -1;
      return -1;
    }
    cached = linkEndReadTo(text, open, suffix).close;
    linkClose[open] = cached;
    return cached;
  };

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
      const parenOpen = i + 1;
      const parenClose =
        parenOpen < text.length && text[parenOpen] === '(' ? linkCloseAt(parenOpen) : -2;
      if (parenClose >= 0) {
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
      (wordBoundary && !isBoundaryBefore(text, open)) ||
      (delim === '**' && text[contentStart] === '/')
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
        (!wordBoundary || isBoundaryAfter(text, candidate + len)) &&
        !(delim === '**' && text[candidate - 1] === '/')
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
