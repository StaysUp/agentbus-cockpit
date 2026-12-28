// What a person reads before letting a command run must be what runs. A
// command line can hold characters a page does not show: controls (a
// carriage return that, in a terminal, writes over what came before), format
// characters (zero-width spaces and joiners, the bidi overrides and isolates
// that turn text around, invisible tags) and the Unicode line and paragraph
// separators. Each is shown as its code point instead. A tab and a line break
// are left: the views that show a line whole keep its lines.
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const SHOWN = new Set(['\n', '\t']);

export function codePoint(ch: string): string {
  return `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

// A piece of a line: text as it is, or one hidden character by its code point.
export type Piece = { text: string } | { hidden: string };

export function pieces(line: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of line.matchAll(HIDDEN)) {
    if (SHOWN.has(m[0])) continue;
    if (m.index > at) out.push({ text: line.slice(at, m.index) });
    out.push({ hidden: codePoint(m[0]) });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at) });
  return out;
}

// The code points of the hidden characters in a line, in order.
export function hiddenIn(line: string): string[] {
  return pieces(line).flatMap((p) => ('hidden' in p ? [p.hidden] : []));
}

// The line as plain text with each hidden character as [U+XXXX], for where
// no mark can be drawn: a hover title.
export function revealText(line: string): string {
  return pieces(line)
    .map((p) => ('hidden' in p ? `[${p.hidden}]` : p.text))
    .join('');
}
