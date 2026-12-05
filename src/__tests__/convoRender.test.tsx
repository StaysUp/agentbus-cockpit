// @vitest-environment jsdom
// Unchanged finished turns are not re-rendered while a later turn streams or
// the session list refreshes; a turn that changes (or crosses midnight) still
// updates.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConvoColumn } from '../components/ConvoColumn';
import { createEmptyUsage } from '../data/turns';
import { CockpitEvent, SessionDetail, Turn } from '../types';
import * as format from '../utils/format';
import { render, unmountAll } from './helpers';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  unmountAll();
});

function makeTurn(n: number, overrides: Partial<Turn> = {}): Turn {
  return {
    id: `T${n}`,
    turnNumber: n,
    sessionId: 's1',
    startedAt: `2026-11-09T01:${String(n).padStart(2, '0')}:00Z`,
    endedAt: `2026-11-09T01:${String(n).padStart(2, '0')}:30Z`,
    durationMs: 30_000,
    prompt: `message ${n}`,
    reply: `reply ${n}`,
    agent: 'claude',
    agentId: 'claude',
    state: 'finished',
    usage: { input_tokens: 100, output_tokens: 50, cache_read_tokens: 0, cache_write_tokens: 0 },
    costUsd: 0.01,
    costComplete: true,
    ...overrides,
  };
}

function makeSession(turns: Turn[]): SessionDetail {
  return {
    id: 's1',
    title: 'long session',
    agent: 'claude',
    turns: turns.length,
    turnsList: turns,
    usage: createEmptyUsage(),
  } as unknown as SessionDetail;
}

describe('ConvoColumn turn memoization', () => {
  it('skips unchanged finished turns when a running turn streams or the list refreshes, and updates turns that change', async () => {
    const finished = Array.from({ length: 20 }, (_, i) => makeTurn(i + 1));
    const running = makeTurn(21, { state: 'running', endedAt: undefined, durationMs: undefined, reply: undefined });
    const liveEvent = (id: string, kind: CockpitEvent['kind'], text?: string): CockpitEvent =>
      ({ id, time: '2026-11-09T01:21:05Z', session: 's1', turn: 'T21', kind, text }) as CockpitEvent;

    const spy = vi.spyOn(format, 'formatWhen');
    const formattedTimes = () => new Set(spy.mock.calls.map(([iso]) => iso).filter((iso): iso is string => iso !== undefined));

    const r = await render(
      <ConvoColumn
        session={makeSession([...finished, running])}
        selectedTurn={null}
        onSelectTurn={() => {}}
        live={{ turn: 'T21', events: [liveEvent('e1', 'turn.started')] }}
      />
    );
    expect(r.container.querySelectorAll('#convo .tb').length).toBe(21);
    // Initial mount formats every finished turn's timestamp (so a later 0 cannot pass vacuously).
    expect(formattedTimes().size).toBe(20);

    // Re-render with freshly cloned Turn objects (as GET /api/v0/turns produces)
    // and a new live event on the running turn. Unchanged finished turns must not
    // re-render and re-format their timestamps.
    spy.mockClear();
    const clonedFinished = finished.map((t) => ({ ...t, usage: t.usage ? { ...t.usage } : null }));
    await act(async () => {
      r.root.render(
        <ConvoColumn
          session={makeSession([...clonedFinished, { ...running }])}
          selectedTurn={null}
          onSelectTurn={() => {}}
          live={{ turn: 'T21', events: [liveEvent('e1', 'turn.started'), liveEvent('e2', 'model.requested')] }}
        />
      );
    });
    expect(formattedTimes().size).toBe(0);

    // Turns that change (reply loaded, selected, discarded) update without re-rendering the rest.
    spy.mockClear();
    const updatedT1 = { ...clonedFinished[0], reply: 'loaded full reply 1' };
    await act(async () => {
      r.root.render(
        <ConvoColumn
          session={makeSession([updatedT1, ...clonedFinished.slice(1), { ...running }])}
          selectedTurn={clonedFinished[1]}
          onSelectTurn={() => {}}
          discardedTurns={new Set(['T3'])}
          live={{ turn: 'T21', events: [liveEvent('e1', 'turn.started'), liveEvent('e2', 'model.requested')] }}
        />
      );
    });
    const blocks = [...r.container.querySelectorAll('#convo .tb')];
    expect(blocks[0].textContent).toContain('loaded full reply 1');
    expect(blocks[1].classList.contains('sel')).toBe(true);
    expect(blocks[2].textContent).toContain('Discarded');
    expect(formattedTimes()).toEqual(new Set([clonedFinished[0].endedAt, clonedFinished[1].endedAt, clonedFinished[2].endedAt]));

    // When the running turn finishes, its reply and end time appear.
    const doneT21 = { ...running, state: 'finished' as const, endedAt: '2026-11-09T01:21:45Z', durationMs: 45_000, reply: 'all done' };
    await act(async () => {
      r.root.render(
        <ConvoColumn
          session={makeSession([updatedT1, ...clonedFinished.slice(1), doneT21])}
          selectedTurn={clonedFinished[1]}
          onSelectTurn={() => {}}
          discardedTurns={new Set(['T3'])}
          live={{ turn: 'T21', events: [liveEvent('e1', 'turn.started')] }}
        />
      );
    });
    const last = r.container.querySelectorAll('#convo .tb')[20];
    expect(last.textContent).toContain('all done');
    expect(last.querySelector('time')?.getAttribute('datetime')).toBe('2026-11-09T01:21:45Z');
  });

  it('re-formats finished turn dates after local midnight even when the turn object is unchanged', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const beforeMidnight = new Date(2026, 10, 9, 23, 55);
    const ended = new Date(2026, 10, 9, 23, 40);
    vi.setSystemTime(beforeMidnight);

    const t1 = makeTurn(1, { endedAt: ended.toISOString() });
    const r = await render(<ConvoColumn session={makeSession([t1])} selectedTurn={null} onSelectTurn={() => {}} />);
    const timeText = () => r.container.querySelector('#convo .tb time')?.textContent ?? '';
    expect(timeText()).toBe(format.formatWhen(ended.toISOString(), beforeMidnight.getTime()));

    const afterMidnight = new Date(2026, 10, 10, 0, 5);
    vi.setSystemTime(afterMidnight);
    await act(async () => {
      r.root.render(<ConvoColumn session={makeSession([{ ...t1 }])} selectedTurn={null} onSelectTurn={() => {}} />);
    });
    expect(timeText()).toBe(format.formatWhen(ended.toISOString(), afterMidnight.getTime()));
  });
});
