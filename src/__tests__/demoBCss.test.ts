// Demo B, item 5: the Sessions header is never cut to "Sess…"; item 1: an
// agent card's name is cut only when it does not fit. jsdom lays nothing
// out, so this reads the rules that make it so.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const last = (sel: string, prop: string) => {
  const out: string[] = [];
  for (const m of css.matchAll(/(^|\n)([^{}\n][^{}]*)\{([^}]*)\}/g)) {
    if (m[2].split(',').map((x) => x.trim()).includes(sel)) out.push(m[3]);
  }
  return [...out.join(';').matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, 'g'))].map((m) => m[1].trim()).at(-1);
};

describe('5. the Sessions header', () => {
  it('keeps the title whole: it never shrinks or cuts, and + New never shrinks', () => {
    expect(last('#sessions .colhead .colhead-title', 'flex')?.split(/\s+/)[1]).toBe('0');
    expect(last('#sessions .colhead .colhead-title', 'text-overflow')).toBe('clip');
    expect(last('#sessions .colhead .new-session', 'flex')).toBe('none');
  });
});

describe('the All agents row', () => {
  it('the select fills the row up to the map button, and can shrink; the map button stays fixed', () => {
    expect(last('#sessions .list-bar .list-agent', 'flex')).toBe('1');
    expect(last('#sessions .list-bar .list-agent', 'min-width')).toBe('0');
    expect(last('#sessions .list-bar .list-map', 'flex')).toBe('none');
  });
});

describe('1. an agent card’s name', () => {
  it('takes the row up to the icon, cut with an ellipsis, in the name’s own type; the icon never shrinks', () => {
    const name = '#agents .ag-t b > .ag-name';
    expect(last(name, 'min-width')).toBe('0');
    expect(last(name, 'white-space')).toBe('nowrap');
    expect(last(name, 'text-overflow')).toBe('ellipsis');
    expect(last(name, 'font-size')).toBe('inherit');
    expect(last('#agents .pick.on .ag-t b > .ag-name', 'color')).toBe('inherit');
    expect(last('#agents .ag-t b > .s-icons', 'flex')).toBe('none');
  });
});
