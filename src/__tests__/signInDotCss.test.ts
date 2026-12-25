import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The sign-in dot on a narrow screen, read from the stylesheet (jsdom lays
// nothing out and applies no cascade). The browser check is by eye.
const css = readFileSync(new URL('../styles/narrow.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// The body of the "max-width: 900px" block, where the phone rules live.
const under900 = (() => {
  const at = css.indexOf('@media (max-width: 900px)');
  let i = css.indexOf('{', at) + 1;
  const from = i;
  for (let depth = 1; depth > 0; i++) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0;
  return css.slice(from, i - 1);
})();
// Each rule in the block whose selector list holds sel: where it starts, and its declarations.
const rules = (sel: string) =>
  [...under900.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1].split(',').map((x) => x.trim()).includes(sel))
    .map((m) => ({ at: m.index!, body: m[2] }));

describe('the sign-in dot on a narrow screen', () => {
  it('stays a dot: the 40px tap height for buttons does not stretch it into a bar', () => {
    // It has role="button" when it opens Machines or Secrets, so the tap rule
    // names it. Its own rule has the same weight, so it must come after.
    const tap = rules('#app [role="button"]');
    expect(tap.at(-1)!.body).toMatch(/min-height:\s*40px/);
    const dot = rules('#app .signin-dot');
    expect(dot.length).toBeGreaterThan(0);
    expect(dot.at(-1)!.body).toMatch(/min-height:\s*0(;|\s|$)/);
    expect(dot.at(-1)!.at).toBeGreaterThan(tap.at(-1)!.at);
  });
});
