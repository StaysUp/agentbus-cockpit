// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { shortTitle } from '../components/ConvoColumn';
import { SessionPanel } from '../components/SessionPanel';
import { shortLine } from '../data/commands';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { cutShort } from '../data/tree';
import { clip } from '../utils/format';
import { ev, jsonl, openSession, render } from './helpers';

// A cut that lands inside an emoji (two UTF-16 code units) leaves half of it,
// which the browser shows as "�" before the ellipsis.
const HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('a shortened text never ends in half an emoji', () => {
  it('clip keeps whole characters', () => {
    expect(clip('ab🚀cd', 3)).toBe('ab');
    expect(clip('ab🚀cd', 4)).toBe('ab🚀');
    expect(clip('abc', 10)).toBe('abc');
  });

  it('titles, lines and prompts cut at an emoji keep it whole or drop it', async () => {
    const at = (n: number) => 'x'.repeat(n) + '🚀'.repeat(40);
    for (let n = 0; n < 4; n++) {
      expect(shortTitle(at(46 + n))).not.toMatch(HALF);
      expect(cutShort(at(30 + n), 32)).not.toMatch(HALF);
      expect(shortLine(at(70 + n))).not.toMatch(HALF);
    }
    const prompt = `${'a'.repeat(79)}🚀 ship it`;
    const events = [ev({ kind: 'turn.started', session: 'k1', exchange: 'x1', text: prompt })];
    const s = (await openSession(new ReplayDataSource(jsonl(events)), 'k1'))!;
    const r = await render(<SessionPanel session={s} agentName="claude" onSelectTurn={() => undefined} />);
    const cell = r.container.querySelectorAll('#d-body table.turns tr.ev td')[1];
    expect(cell.textContent).toBe(`${'a'.repeat(79)}…`);
    r.unmount();
  });
});
