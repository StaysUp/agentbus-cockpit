import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The conversation header and the turn panel's title fit their columns, the
// panel open or not. jsdom lays nothing out, so this reads the rules that
// make it so; the widths themselves are the browser check's.
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// The declarations that end up on sel: every rule naming it, in order.
const on = (sel: string) => {
  const out: string[] = [];
  for (const m of css.matchAll(/(^|\n)([^{}\n][^{}]*)\{([^}]*)\}/g)) {
    if (m[2].split(',').map((x) => x.trim()).includes(sel)) out.push(m[3]);
  }
  return out.join(';');
};
// The last value a property takes on sel.
const last = (sel: string, prop: string) =>
  [...on(sel).matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, 'g'))].map((m) => m[1].trim()).at(-1);
const shrink = (flex: string | undefined) => Number((flex ?? '0 1 auto').split(/\s+/)[1] ?? 1);

describe('the conversation header', () => {
  it('keeps Export and Archive whole: they and their row never shrink', () => {
    expect(last('#c-head .c-acts', 'flex')).toBe('none');
    for (const b of ['.c-export', '.c-archive', '.c-export-cancel']) {
      expect(last(`#c-head .c-acts > ${b}`, 'flex')).toBe('none');
      expect(last(`#c-head .c-acts > ${b}`, 'white-space')).toBe('nowrap');
    }
  });

  it('lets the title give way first, then the agent, and where it runs last', () => {
    // The title only takes the room the others leave, up to its own width.
    expect(last('#c-head .colhead-title', 'flex')).toMatch(/^1 \d+ 8rem$/);
    expect(last('#c-head .colhead-title', 'max-width')).toBe('max-content');
    const agent = shrink(last('#c-head .c-agent', 'flex'));
    for (const sel of ['#c-head .colhead-title', '#c-head .c-crumb', '#c-head > .origin-link']) {
      // So far above that the agent's name loses no part of a pixel meanwhile.
      expect(shrink(last(sel, 'flex')) / agent, sel).toBeGreaterThanOrEqual(1e5);
    }
    expect(agent / Number(last('#c-head .c-where', 'flex-shrink'))).toBeGreaterThanOrEqual(1000);
    expect(last('#c-head .c-agent', 'min-width')).toBe('0');
    expect(last('#c-head .c-agent', 'overflow')).toBe('hidden');
    expect(last('#c-head .c-agent > .c-agent-name', 'text-overflow')).toBe('ellipsis');
    expect(last('#c-head .c-agent > .c-agent-name', 'cursor')).toBe('default');
    expect(last('#c-head .c-where', 'text-overflow')).toBe('ellipsis');
  });

  it('lets the title, the askers and an error shrink too, so nothing is pushed past the column', () => {
    expect(last('#c-head .colhead-title', 'min-width')).toMatch(/rem$/);
    expect(last('#c-head .c-crumb', 'min-width')).toMatch(/rem$/);
    expect(last('#c-head .c-act-error', 'min-width')).toBe('0');
    expect(last('#c-head .c-act-error', 'max-width')).toMatch(/rem$/);
  });
});

describe('the turn panel title', () => {
  it('keeps "Turn N of M" whole; the crumb and the prompt are what is cut', () => {
    expect(last('#p-head .colhead-title > .ph-n', 'flex')).toBe('none');
    expect(last('#p-head .colhead-title > .crumb', 'min-width')).toBe('0');
    expect(last('#p-head .colhead-title > .crumb', 'text-overflow')).toBe('ellipsis');
    expect(last('#p-head .colhead-title > .ph-t', 'min-width')).toBe('0');
  });
});
