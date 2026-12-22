import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The columns that fold, read from the stylesheet (jsdom lays nothing out).
// The browser check is by eye.
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('a folding column', () => {
  it.each([
    ['agents', '--col-side'],
    ['sessions', '--col-sess'],
  ])('%s: what is in it keeps the open width, so nothing wraps or slides as the column opens', (id, width) => {
    expect(css).toMatch(new RegExp(`#${id} \\{ width: var\\(${width}\\); \\}`));
    expect(css).toMatch(new RegExp(`#${id}:not\\(\\.folded\\) > \\* \\{ min-width: [^;]*var\\(${width}\\)`));
  });
});
