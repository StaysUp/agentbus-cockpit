import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The columns that fold, read from the stylesheet (jsdom lays nothing out).
// The browser check is by eye.
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// The rules for the widths where columns fold, and every rule but those.
const WIDE = '@media (min-width: 1201px)';
const split = () => {
  const at = css.indexOf(WIDE);
  expect(at).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return { wide: css.slice(at, i), rest: css.slice(0, at) + css.slice(i + 1) };
  }
  throw new Error(`${WIDE} is not closed`);
};

describe('a folding column', () => {
  it.each([
    ['agents', '--col-side'],
    ['sessions', '--col-sess'],
  ])('%s: what is in it keeps the open width, so nothing wraps or slides as the column opens', (id, width) => {
    expect(css).toMatch(new RegExp(`#${id} \\{ width: var\\(${width}\\); \\}`));
    expect(split().wide).toMatch(new RegExp(`#${id}:not\\(\\.folded\\) > \\* \\{ min-width: [^;]*var\\(${width}\\)`));
  });

  it('only above 1200px, where columns fold: a phone with large text cuts nothing off', () => {
    const { wide, rest } = split();
    expect(rest).toMatch(/@media \(max-width: 1200px\) \{ \.col-fold \{ display: none; \} \}/);
    expect(wide).toMatch(/#sessions \{ overflow-x: hidden; \}/);
    expect(rest).not.toMatch(/#sessions \{ overflow-x: hidden; \}/);
    expect(rest).not.toMatch(/:not\(\.folded\) > \*/);
  });
});
