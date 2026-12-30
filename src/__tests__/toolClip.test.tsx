// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RightPanel } from '../components/RightPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { clipEnd, toolInputSummary } from '../utils/format';
import { click, ev, jsonl, openSession, render, useSelection } from './helpers';

// Half of an emoji (two UTF-16 code units) on its own, which the browser shows as "�".
const HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('a tool line never starts or ends in half an emoji', () => {
  it('clipEnd keeps whole characters', () => {
    expect(clipEnd('ab🚀cd', 3)).toBe('cd');
    expect(clipEnd('ab🚀cd', 4)).toBe('🚀cd');
    expect(clipEnd('abc', 10)).toBe('abc');
    expect(clipEnd('abc', 0)).toBe('');
  });

  it('a command cut at an emoji keeps it whole or drops it', () => {
    for (let n = 0; n < 4; n++) {
      const cmd = `${'x'.repeat(76 + n)}🚀🚀🚀 done`;
      const s = toolInputSummary({ command: cmd }, 80);
      expect(s).not.toMatch(HALF);
      expect(s.length).toBeLessThanOrEqual(80);
      expect(s.endsWith('…')).toBe(true);
      expect(cmd.startsWith(s.slice(0, -1))).toBe(true);
    }
  });

  it('a long path whose cut lands in an emoji keeps its file name and no half character', () => {
    for (let n = 0; n < 4; n++) {
      const name = `${'y'.repeat(70 + n)}🚀.md`;
      const s = toolInputSummary({ file_path: `/repo/${'🚀'.repeat(20)}${name}` }, 80);
      expect(s).not.toMatch(HALF);
      expect(s.length).toBeLessThanOrEqual(80);
      expect(s.endsWith('🚀.md ')).toBe(true);
    }
  });

  it("the Events list shows a tool's output cut whole", async () => {
    const output = `${'z'.repeat(78)}🚀 ok`;
    const src = new ReplayDataSource(
      jsonl([
        ev({ kind: 'turn.started', session: 's1', exchange: 'x1', text: 'run it' }),
        ev({ kind: 'tool.requested', session: 's1', exchange: 'x1', tool_id: 't1', tool_name: 'Bash', tool_input: { command: `echo ${'z'.repeat(73)}🚀 ok` } }),
        ev({ kind: 'tool.completed', session: 's1', exchange: 'x1', tool_id: 't1', tool_name: 'Bash', tool_output: output }),
      ])
    );
    const turn = (await openSession(src, 's1'))!.turnsList[0];
    const Harness = () => {
      const [sel, setSel] = useSelection(null);
      return <RightPanel turn={turn} totalTurns={1} selection={sel} onSelectEvent={setSel} />;
    };
    const r = await render(<Harness />);
    await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((b) => b.textContent!.startsWith('Events')));
    const cells = Array.from(r.container.querySelectorAll('#d-body td.sm')).map((td) => td.textContent!);
    const requested = cells.find((t) => t.startsWith('Bash'))!;
    const completed = cells.find((t) => t.includes(' · z'))!;
    expect(requested).not.toMatch(HALF);
    expect(completed).not.toMatch(HALF);
    expect(completed.endsWith(`${'z'.repeat(78)}…`)).toBe(true);
    r.unmount();
  });
});
