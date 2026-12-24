// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsColumn } from '../components/AgentsColumn';
import { SessionPanel } from '../components/SessionPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { clip, clipEnd } from '../utils/format';
import { click, ev, flush, jsonl, openSession, render, unmountAll } from './helpers';

// Emoji made of more than one character. A cut between their parts leaves a
// letter in a box for a flag, a plain yellow hand for a skin tone, or part of
// a family, even when no half character ("�") is left.
const FLAG = '🇦🇪'; // two regional indicators, 4 UTF-16 units
const TONE = '👍🏽'; // hand + skin-tone modifier, 4 units
const FAMILY = '👨‍👩‍👧'; // three people joined by zero-width joiners, 8 units
const KEYCAP = '1️⃣'; // digit + variation selector + keycap, 3 units
const JOINED = [FLAG, TONE, FAMILY, KEYCAP];

describe('a cut never splits a flag, a skin tone or a joined emoji', () => {
  it('clip drops the whole emoji when the cut lands inside it', () => {
    expect(clip(`ab${FLAG}cd`, 4)).toBe('ab');
    expect(clip(`ab${TONE}cd`, 4)).toBe('ab');
    expect(clip(`ab${FAMILY}cd`, 7)).toBe('ab');
    expect(clip(`ab${KEYCAP}cd`, 3)).toBe('ab');
    expect(clip(`ab${FLAG}cd`, 6)).toBe(`ab${FLAG}`);
  });

  it('clipEnd drops the whole emoji when the cut lands inside it', () => {
    expect(clipEnd(`ab${FLAG}cd`, 4)).toBe('cd');
    expect(clipEnd(`ab${TONE}cd`, 4)).toBe('cd');
    expect(clipEnd(`ab${FAMILY}cd`, 7)).toBe('cd');
    expect(clipEnd(`ab${KEYCAP}cd`, 3)).toBe('cd');
    expect(clipEnd(`ab${FLAG}cd`, 6)).toBe(`${FLAG}cd`);
  });

  it('at every offset, each emoji is kept whole or dropped, never cut', () => {
    for (const e of JOINED) {
      const s = `ab${e}cd`;
      for (let n = 0; n <= s.length; n++) {
        expect(['', 'a', 'ab', `ab${e}`, `ab${e}c`, s]).toContain(clip(s, n));
        expect(['', 'd', 'cd', `${e}cd`, `b${e}cd`, s]).toContain(clipEnd(s, n));
      }
    }
  });

  it('plain text is cut exactly as before', () => {
    expect(clip('abcdef', 3)).toBe('abc');
    expect(clipEnd('abcdef', 3)).toBe('def');
    expect(clip('abc', 10)).toBe('abc');
    expect(clipEnd('abc', 0)).toBe('');
  });

  it('a prompt cut inside a flag shows no half of it', async () => {
    const prompt = `${'a'.repeat(78)}${FLAG} ship it`;
    const events = [ev({ kind: 'turn.started', session: 'k1', exchange: 'x1', text: prompt })];
    const s = (await openSession(new ReplayDataSource(jsonl(events)), 'k1'))!;
    const r = await render(<SessionPanel session={s} agentName="claude" onSelectTurn={() => undefined} />);
    const cell = r.container.querySelectorAll('#d-body table.turns tr.ev td')[1];
    expect(cell.textContent).toBe(`${'a'.repeat(78)}…`);
    r.unmount();
  });
});

describe("the Feedback box's refusal", () => {
  afterEach(() => {
    unmountAll();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  // 198 + 4 units: a cut at 200 would keep the hand without its tone.
  // 199 + 2 units: a cut at 200 would keep half the rocket ("�").
  it('cut at 200 keeps an emoji whole or drops it', async () => {
    for (const [pad, e] of [[198, TONE], [199, '🚀']] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: `${'x'.repeat(pad)}${e} and more` }), { status: 400 })));
      await render(<AgentsColumn agents={[]} selectedAgentId={null} onSelectAgent={() => {}} version="0.5.4" />);
      await click([...document.querySelectorAll('.side-links .side-link')].find((x) => x.textContent === 'Feedback'));
      const box = document.querySelector('[role="dialog"][aria-label="Feedback"]') as HTMLElement;
      const text = box.querySelector('textarea[name="message"]') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'hello');
      text.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      await click(box.querySelector('button.fb-send'));
      await flush();
      const failed = box.querySelector('.fb-failed')!.textContent!;
      expect(failed).toContain(`It was not sent: ${'x'.repeat(pad)}`);
      expect(failed).not.toContain(`${'x'.repeat(pad)}\u{1F44D}`); // no hand without its tone
      expect(failed).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/); // no half character
      unmountAll();
      vi.unstubAllGlobals();
      document.body.innerHTML = '';
    }
  });
});
