import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// jsdom lays nothing out: these are the rules that keep it all on the screen.
describe('where a turn runs, on a narrow screen', () => {
  const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('the details line wraps, the lists stack under their headings, and the map’s machine goes under its line', () => {
    expect(css).toMatch(/\.strip:has\(\.mach\) \{ flex-wrap: wrap;/);
    const from = css.indexOf('.rows.cols.many { display: flex; }');
    const narrow = css.slice(css.lastIndexOf('@media', from), css.indexOf('\n}', from));
    expect(narrow).toContain('@media (max-width: 900px)');
    expect(narrow).toMatch(/\.rn-queue :is\(tbody, tr, td\) \{ display: block; \}/);
    expect(narrow).toMatch(/\.rn-queue td\[data-col\]::before \{ content: attr\(data-col\)/);
    expect(narrow).toMatch(/\.map-line:has\(\.map-machine\) \{ flex-wrap: wrap; row-gap: 0; \}/);
    // The map fills the screen and no more: only a page's own columns take their content's width.
    expect(css).toMatch(/\.page > :is\(\.pg-list, \.pg-main, \.pg-side\) \{ width: auto; flex: none;/);
    expect(css).not.toMatch(/^\s*\.pg-list, \.pg-main, \.pg-side \{ width: auto/m);
    expect(narrow).toMatch(/\.map-machine \{ order: 1; flex: 0 0 100%;/);
  });
});
