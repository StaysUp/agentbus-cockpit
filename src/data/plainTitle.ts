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
function stripInline(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const tick = line.indexOf('`', i);
    if (tick < 0) {
      out += stripInlineMarks(line.slice(i));
      break;
    }
    let ticks = 1;
    while (tick + ticks < line.length && line[tick + ticks] === '`') ticks++;
    const delim = '`'.repeat(ticks);
    const close = line.indexOf(delim, tick + ticks);
    if (close < 0) {
      out += stripInlineMarks(line.slice(i));
      break;
    }
    out += stripInlineMarks(line.slice(i, tick));
    out += line.slice(tick + ticks, close);
    i = close + ticks;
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

// Linear-time [label](url) and ![alt](src) replacement without backtracking.
function stripLinks(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('[', i);
    if (open < 0) {
      out += text.slice(i);
      break;
    }
    const close = text.indexOf(']', open + 1);
    if (close < 0) {
      out += text.slice(i);
      break;
    }
    // Use the innermost '[' before ']' so unmatched leading '[' stay O(n).
    const start = text.lastIndexOf('[', close - 1);
    const isImage = start > i && text[start - 1] === '!';
    const prefixEnd = isImage ? start - 1 : start;

    if (close + 1 < text.length && text[close + 1] === '(') {
      const parenClose = text.indexOf(')', close + 2);
      if (parenClose < 0) {
        out += text.slice(i);
        break;
      }
      out += text.slice(i, prefixEnd);
      out += text.slice(start + 1, close);
      i = parenClose + 1;
    } else {
      out += text.slice(i, close + 1);
      i = close + 1;
    }
  }
  return out;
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
