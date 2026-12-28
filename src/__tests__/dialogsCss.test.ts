import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The two dialogs' shared styles, read from the stylesheet (jsdom lays
// nothing out and applies no cascade). The browser check is by eye.
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// Every rule whose selector list holds sel, joined in stylesheet order.
const rules = (sel: string) => {
  const out: string[] = [];
  for (const m of css.matchAll(/(^|\n)([^{}\n][^{}]*)\{([^}]*)\}/g)) {
    if (m[2].split(',').map((x) => x.trim()).includes(sel)) out.push(m[3]);
  }
  expect(out.length, sel).toBeGreaterThan(0);
  return out;
};

describe('both dialogs', () => {
  it('draw every placeholder one way: the sans one, muted', () => {
    const last = rules('.new-dialog input::placeholder').at(-1)!;
    expect(last).toMatch(/font-family:\s*var\(--sans\)/);
    expect(last).toMatch(/color:\s*var\(--ink3\)/);
    // No other placeholder rule anywhere in a dialog.
    const others = [...css.matchAll(/([^{}\n]*::placeholder[^{}]*)\{/g)].map((m) => m[1]).filter((s) => s.includes('new-dialog') || s.includes('nd-') || s.includes('ad-'));
    expect(others.length).toBe(1);
  });

  it('draw help under a field one way, muted, inside a label too', () => {
    // The label rule makes its spans large and dark; the help line's own rule
    // comes after it and wins.
    const label = css.lastIndexOf('.new-dialog label > span, .new-dialog .nd-field > span');
    const help = css.lastIndexOf('.new-dialog label > .nd-note');
    expect(help).toBeGreaterThan(label);
    const last = rules('.new-dialog label > .nd-note').at(-1)!;
    expect(last).toMatch(/font-size:\s*var\(--fs-xs\)/);
    expect(last).toMatch(/font-weight:\s*400/);
    expect(last).toMatch(/color:\s*var\(--ink3\)/);
  });

  it('hang New agent alone from the top of the page, so a taller form grows down', () => {
    const top = rules('.modal-back:has(> .agent-new)').at(-1)!;
    expect(top).toMatch(/align-items:\s*flex-start/);
    expect(top).toMatch(/padding-top:\s*max\(0\.75rem, 3vh\)/);
    expect(rules('.modal-back').some((r) => /align-items:\s*center/.test(r))).toBe(true);
    // It ends above the window's lower edge.
    expect(rules('.agent-new').at(-1)!).toContain('max-height: calc(100dvh - 0.75rem - max(0.75rem, 3vh))');
  });

  it('draw "(optional)" plain, not in the label’s bold', () => {
    expect(rules('.new-dialog .field-optional').at(-1)!).toMatch(/font-weight:\s*400/);
  });

  it('keep an arrow cursor on the agent summary line', () => {
    expect(rules('.nd-note.nd-agent-line').at(-1)!).toMatch(/cursor:\s*default/);
  });
});
