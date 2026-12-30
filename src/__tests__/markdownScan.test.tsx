// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../components/Markdown';

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);
const p = (inner: string) => `<p dir="auto">${inner}</p>`;
const file = (label: string, path: string) =>
  `<span class="md-file" title="${path}">${label} <code dir="ltr" class="md-file-path">${path}</code></span>`;

describe('Markdown: an opener that never closes is read past once', () => {
  // Each a mark that does not close, then one that does: the pass learns
  // where nothing closes, and must still find what does. Read before the
  // change, and the same since.
  it.each([
    ['*a *b* c', p('<em>a *b</em> c')],
    ['_a _b_ c_', p('<em>a _b</em> c_')],
    ['**a **b** c', p('<strong>a **b</strong> c')],
    ['~~a ~~b~~', p('<del>a ~~b</del>')],
    ['*a **b *c*', p('<em>a **b *c</em>')],
    ['*a `b *c` d*', p('<em>a <code dir="ltr">b *c</code> d</em>')],
    ['`a *b ``c* d`', p('<code dir="ltr">a *b ``c* d</code>')],
    ['[a [b](x) c', p(`[a ${file('b', 'x')} c`)],
    ['[[a](x)', p(`[${file('a', 'x')}`)],
    ['[a](<x [b](y)', p(`[a](&lt;x ${file('b', 'y')}`)],
    ['[a](x "t [b](y)', p(`[a](x &quot;t ${file('b', 'y')}`)],
  ])('%s', (text, want) => {
    expect(html(text)).toBe(want);
  });

  it('a destination nests parentheses 32 deep at most, as in the CommonMark reference parser', () => {
    const nest = (n: number) => `${'('.repeat(n)}x${')'.repeat(n)}`;
    expect(html(`[a](${nest(32)})`)).toBe(p(file('a', nest(32))));
    expect(html(`[a](${nest(33)})`)).toBe(p(`[a](${nest(33)})`));
  });

  // Each took seconds at 20,000 characters before (0.3 to 0.5 s at 20,000,
  // so minutes at 200,000), and a few milliseconds after. No clock is read
  // (noWallClock.test.ts): a pass that grew slow again would show as this
  // test running out of time.
  it.each([
    ['*a ', 3],
    ['_a ', 3],
    ['**a ', 4],
    ['~~a ', 4],
    ['[a](', 4],
    ['[', 1],
    ['[a](<', 5],
    ['[a](x "', 7],
    ['*a `b ', 6],
  ])('a reply of %j again and again, 200,000 characters, renders', (unit, size) => {
    const text = unit.repeat(200_000 / size);
    expect(html(text).length).toBeGreaterThan(text.length);
  });
});
