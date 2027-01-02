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
    // New session's Folder field is no label, and its line reads the same.
    expect(rules('.nd-folders > .nd-note').at(-1)!).toBe(last);
  });

  it('hang New agent alone from the top of the page, so a taller form grows down', () => {
    const top = rules('.modal-back:has(> .agent-new)').at(-1)!;
    expect(top).toMatch(/align-items:\s*flex-start/);
    expect(top).toMatch(/padding-top:\s*max\(0\.75rem, 3vh\)/);
    expect(rules('.modal-back').some((r) => /align-items:\s*center/.test(r))).toBe(true);
    // It ends above the window's lower edge.
    expect(rules('.agent-new').at(-1)!).toContain('max-height: calc(100dvh - 0.75rem - max(0.75rem, 3vh))');
  });

  it('show what a step will ask on as many lines as it takes, before it is added', () => {
    const line = rules('.auto-steps .row-line').join(';');
    expect(line).toMatch(/white-space:\s*normal/);
    expect(line).toMatch(/overflow-wrap:\s*anywhere/);
  });

  it('fit the window by the one rule of every dialog, with the buttons in view', () => {
    const all = rules('.new-dialog').join(';');
    expect(all).toContain('max-height: calc(100dvh - 1.5rem)');
    expect(all).toMatch(/overflow-y:\s*auto/);
    expect(rules('.new-dialog > .nd-foot').join(';')).toMatch(/position:\s*sticky/);
    expect(rules('.new-dialog > .nd-actions').join(';')).toMatch(/position:\s*sticky/);
    // Its row holds the box's own space below, so it stays put as the box scrolls
    // whether or not a browser counts the box's padding.
    expect(rules('.new-dialog > .nd-foot').join(';')).toMatch(/bottom:\s*0;.*padding:\s*0\.5rem 1\.5rem 1\.5rem/);
    expect(css).toMatch(/\.new-dialog:has\(> \.nd-foot, > \.nd-actions\) \{ padding-bottom: 0; \}/);
    // A field that takes the focus stops above it, and its own buttons scroll nothing.
    expect(all).toContain('scroll-padding-bottom: 5rem');
    expect(rules('.new-dialog > .nd-actions *').join(';')).toContain('scroll-margin-bottom: -5rem');
    // No dialog says its own, but New agent, which hangs lower.
    const own = [...css.matchAll(/([^{}\n]*)\{([^}]*max-height:[^}]*100dvh[^}]*)\}/g)].map((m) => m[1].trim());
    expect(own).toEqual(['.new-dialog', '.agent-new']);
  });

  it('draw "(optional)" plain, not in the label’s bold', () => {
    expect(rules('.new-dialog .field-optional').at(-1)!).toMatch(/font-weight:\s*400/);
  });
});
