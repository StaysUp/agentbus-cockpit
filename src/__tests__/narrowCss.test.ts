import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The cockpit's layout at each width, read from the stylesheet (jsdom
// applies no media queries): each width has its rule. The column switching
// itself is in narrow.test.tsx.
describe('narrow.css', () => {
  const css = readFileSync(new URL('../styles/narrow.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const block = (head: string) => {
    const at = css.indexOf(head);
    expect(at).toBeGreaterThanOrEqual(0);
    let depth = 0;
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) return css.slice(at, i);
    }
    return '';
  };

  it('900-1200px: the open panel is an overlay from the right, over a full-width conversation', () => {
    const mid = block('@media (min-width: 901px) and (max-width: 1200px)');
    expect(mid).toMatch(/#app\.panel #right\s*\{[^}]*position:\s*absolute[^}]*right:\s*0/);
    expect(mid).toMatch(/#app\.panel #convo\s*\{[^}]*flex:\s*1/);
  });

  it('under 900px: one column per data-column, Agents hidden until its menu opens', () => {
    const narrow = block('@media (max-width: 900px)');
    for (const [col, sel] of [['sessions', '> #sessions'], ['convo', '> #convo'], ['turn', '#right']]) {
      expect(narrow).toContain(`#app[data-column="${col}"] ${sel}`);
    }
    expect(narrow).toMatch(/#app > #agents\s*\{\s*display:\s*none/);
    expect(narrow).toMatch(/#app\.agents-open > #agents\s*\{[^}]*display:\s*flex/);
    expect(narrow).toMatch(/min-height:\s*40px/);
  });

  it('a phone: the name that renames is a 40px target, and the hidden icon in the header takes no room', () => {
    const narrow = block('@media (max-width: 900px)');
    expect(narrow).toMatch(/button\.s-tt-edit\s*\{\s*position:\s*relative;[^}]*min-width:\s*40px;[^}]*min-height:\s*40px/);
    expect(narrow).not.toMatch(/\.s-tt-edit[^{}]*\{[^}]*min-height:\s*1\.25rem/);
    // The margin takes back the header's gap.
    expect(narrow).toMatch(/#c-head, #p-head\s*\{[^}]*gap:\s*0\.5rem/);
    expect(narrow).toMatch(/\.c-rename:not\(:focus-visible\)\s*\{\s*width:\s*0;\s*margin-left:\s*-0\.5rem/);
    expect(narrow).not.toMatch(/\.c-rename\s*\{[^}]*min-width/);
    // A copy button in a sentence keeps the line's height, and is a whole tap target.
    expect(narrow).toMatch(/#app \.said > \.copy\s*\{[^}]*min-height:\s*1\.25rem/);
    expect(narrow).toMatch(/#app \.said > \.copy::before\s*\{[^}]*inset:\s*-0\.625rem/);
    expect(narrow).toMatch(/\.c-crumb ~ \.colhead-title\s*\{\s*min-width:\s*2rem/);
  });

  it('no rule above 1200px', () => {
    expect(css).not.toMatch(/min-width:\s*(1[2-9]\d\d|[2-9]\d\d\d)px/);
  });

  it('session titles truncate to one line with an ellipsis and stay within their row', () => {
    const appCss = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(appCss).toMatch(/\.row\s*\{[^}]*min-width:\s*0/);
    expect(appCss).toMatch(/\.row-name\s*\{[^}]*min-width:\s*0[^}]*white-space:\s*nowrap[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis/);
  });
});

describe('app.css', () => {
  it("a row's Edit and Remove take a place of their own on a touch screen, off its status", () => {
    const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
    const touch = css.slice(css.indexOf('@media (hover: none), (max-width: 900px)')).split('\n}')[0];
    expect(touch).toMatch(/#agents \.row-acts \{ position: static;/);
  });

  it('under 900px: a standalone page keeps its height inside the viewport and scrolls vertically', () => {
    // base.css holds html and body at overflow: hidden so the cockpit never scrolls as a document.
    // A standalone .page therefore has to be its own scroll container when its columns stack.
    const baseCss = readFileSync(new URL('../styles/base.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(baseCss).toMatch(/html,\s*body\s*\{[^}]*overflow:\s*hidden/);

    const appCss = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const at = appCss.indexOf('.page { flex-direction: column;');
    expect(at).toBeGreaterThanOrEqual(0);
    const mediaStart = appCss.lastIndexOf('@media', at);
    const mediaEnd = appCss.indexOf('\n}', at);
    const narrowPage = appCss.slice(mediaStart, mediaEnd);
    expect(narrowPage).toMatch(/@media\s*\(max-width:\s*900px\)/);

    const pageRule = /\.page\s*\{([^}]*)\}/.exec(narrowPage)?.[1] ?? '';
    expect(pageRule).toMatch(/flex-direction:\s*column/);
    expect(pageRule).toMatch(/(?:^|;)\s*height:\s*100d?vh\b/);
    expect(pageRule).not.toMatch(/(?:^|;)\s*height:\s*auto\b/);
    expect(pageRule).not.toMatch(/min-height:\s*100d?vh\b/);
    expect(pageRule).toMatch(/(?:^|;)\s*overflow(?:-y)?:\s*auto\b/);
    expect(pageRule).not.toMatch(/(?:^|;)\s*overflow(?:-y)?:\s*visible\b/);
    expect(narrowPage).toMatch(/\.page \.colbody\s*\{\s*overflow:\s*visible;/);
  });
});
