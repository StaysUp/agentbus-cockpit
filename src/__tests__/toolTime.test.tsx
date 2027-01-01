// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RightPanel } from '../components/RightPanel';
import { ReplayDataSource } from '../data/ReplayDataSource';
import { click, ev, jsonl, openSession, render } from './helpers';

const at = (ms: number) => new Date(Date.UTC(2026, 10, 5, 9, 0, 0, ms)).toISOString();

// The Tools tab of a turn made of these tool events, as the cards and the group line read.
async function toolsTab(tools: { id: string; exchange: string; requested: number; completed: number }[]) {
  const src = new ReplayDataSource(
    jsonl([
      ev({ kind: 'turn.started', session: 's1', exchange: 'x0', text: 'run it', time: at(0) }),
      ...tools.flatMap((t) => [
        ev({ kind: 'tool.requested', session: 's1', exchange: t.exchange, tool_id: t.id, tool_name: 'Bash', tool_input: { command: `echo ${t.id}` }, time: at(t.requested) }),
        ev({ kind: 'tool.completed', session: 's1', exchange: t.exchange, tool_id: t.id, tool_name: 'Bash', tool_output: 'ok', time: at(t.completed) }),
      ]),
    ])
  );
  const turn = (await openSession(src, 's1'))!.turnsList[0];
  const r = await render(<RightPanel turn={turn} totalTurns={1} />);
  await click(Array.from(r.container.querySelectorAll('#d-tabs .tab')).find((t) => t.textContent === 'Tools'));
  const cards = Array.from(r.container.querySelectorAll('#d-body .tcard .d')).map((d) => d.textContent);
  const group = r.container.querySelector('#d-body .tgroup-t')?.textContent;
  r.unmount();
  return { cards, group };
}

describe("a finished tool's time", () => {
  it('reads in milliseconds under a second, not "0s"', async () => {
    const { cards } = await toolsTab([{ id: 'a', exchange: 'x1', requested: 1000, completed: 1548 }]);
    expect(cards).toEqual(['ok · 548ms']);
  });

  it('is never negative when its result is stamped before its request', async () => {
    const lone = await toolsTab([{ id: 'a', exchange: 'x1', requested: 2000, completed: 1500 }]);
    expect(lone.cards).toEqual(['ok · 0ms']);
    const grouped = await toolsTab([
      { id: 'a', exchange: 'x1', requested: 2000, completed: 1500 },
      { id: 'b', exchange: 'x1', requested: 2000, completed: 1600 },
    ]);
    expect(grouped.group).toBe('2 tools from one reply · 0ms');
  });
});
