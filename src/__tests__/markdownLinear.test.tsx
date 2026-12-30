// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { headingOf, isDelimRow, Markdown, trimUrl } from '../components/Markdown';
import { render } from './helpers';

// The regular expressions these replaced, kept as the reference: the new code
// must read every line as they did.
const OLD_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const OLD_DELIM = /^ *\|? *:?-+:? *(\| *:?-+:? *)*\|? *$/;
const OLD_TAIL =
  /[.,;:!?'"*_~\u2026\u1361-\u1368\u060c\u061b\u061f\u06d4\u0964\u0965\u3001\u3002\uff01\uff0c\uff1a\uff1b\uff1f]+$/u;
function oldTrimUrl(u: string): string {
  const count = (s: string, c: string) => s.split(c).length - 1;
  let url = u;
  for (;;) {
    const before = url;
    url = url.replace(OLD_TAIL, '');
    if (url.endsWith(')') && count(url, '(') < count(url, ')')) url = url.slice(0, -1);
    if (url.endsWith('）') && count(url, '（') < count(url, '）')) url = url.slice(0, -1);
    if (url.endsWith(']') && count(url, '[') < count(url, ']')) url = url.slice(0, -1);
    if (url === before) return url;
  }
}

// Every string of up to `max` characters from `alphabet`.
function* every(alphabet: string[], max: number): Generator<string> {
  let level = [''];
  yield '';
  for (let n = 1; n <= max; n++) {
    const next: string[] = [];
    for (const s of level) for (const c of alphabet) next.push(s + c);
    yield* next;
    level = next;
  }
}

describe('Markdown reads each line once', () => {
  it('a heading is read as the regular expression read it', () => {
    for (const s of every([' ', '\t', '#', 'a', '\u2028'], 7)) {
      const m = s.match(OLD_HEADING);
      expect(headingOf(s), JSON.stringify(s)).toEqual(m ? { level: m[1].length, text: m[2] ?? '' } : null);
    }
  });

  it('a delimiter row is read as the regular expression read it', () => {
    for (const s of every([' ', '|', '-', ':', 'a'], 7)) {
      expect(isDelimRow(s), JSON.stringify(s)).toBe(OLD_DELIM.test(s));
    }
  });

  it('a bare url is trimmed as before', () => {
    for (const s of every(['a', '.', ')', '(', '）', ']', '[', '。'], 5)) {
      expect(trimUrl(`http://x${s}`), JSON.stringify(s)).toBe(oldTrimUrl(`http://x${s}`));
    }
  });

  // Each took time that grew with the square of the line: 0.3 s, 0.1 s, 0.2 s
  // and 1.7 s at 20,000 characters, so minutes at a million. Read once, a
  // million is a few milliseconds. No clock is read here (noWallClock.test.ts):
  // a scan that grew slow again would show as this test running out of time.
  it('reads a line of a million characters made to slow it', () => {
    const n = 1_000_000;
    expect(headingOf(`# a${' '.repeat(n)}x`)?.text).toHaveLength(n + 2);
    expect(isDelimRow(`-${' '.repeat(n)}x|-`)).toBe(false);
    expect(trimUrl(`http://a${'.'.repeat(n)}b`)).toHaveLength(n + 9);
    expect(trimUrl(`http://a${')'.repeat(n)}`)).toBe('http://a');
  });

  it('a reply made of such lines renders, and reads as before', async () => {
    const r = await render(<Markdown text={`# Title ##\n\na|b\n-|-\n1|2\n\nsee http://x.example/a_(b)).`} />);
    expect(r.container.querySelector('h1')!.textContent).toBe('Title');
    expect(r.container.querySelectorAll('table td')).toHaveLength(2);
    expect(r.container.querySelector('a')!.getAttribute('href')).toBe('http://x.example/a_(b)');
  });
});
