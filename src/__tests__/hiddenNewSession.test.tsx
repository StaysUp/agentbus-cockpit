// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { HIDDEN_POLL_MS, useHiddenTurnWatch } from '../data/useHiddenTurnWatch';
import { DataSource, SessionSummary } from '../types';
import { resetAttention } from '../utils/tabAttention';
import { render, unmountAll } from './helpers';

type Row = Pick<SessionSummary, 'id' | 'state' | 'turns'>;
const existing: Row = { id: 'existing', state: 'completed', turns: 1 };
const completed: Row = { id: 'new', state: 'completed', turns: 1 };

const Watch = ({ source, known }: { source: DataSource; known: SessionSummary[] }) => {
  useHiddenTurnWatch(source, true, known);
  return null;
};

afterEach(() => {
  unmountAll();
  resetAttention();
  vi.useRealTimers();
  document.title = 'AgentBus';
});

async function watch(known: Row[], initial: Row[] = known) {
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.title = 'AgentBus';
  let rows = initial;
  const source = { getSessions: async () => rows as SessionSummary[] } as DataSource;
  await render(<Watch source={source} known={known as SessionSummary[]} />);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  return async (next = rows) => {
    rows = next;
    await act(async () => vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS));
  };
}

for (const known of [[existing], []]) {
  it('counts a session created and completed between polls once, after a baseline of ' + known.length + ' sessions', async () => {
    const poll = await watch(known);
    expect(document.title).toBe('AgentBus');
    await poll([...known, completed]);
    expect(document.title).toBe('(1) AgentBus');
    await poll();
    expect(document.title).toBe('(1) AgentBus');
  });
}

it('does not count an unseen historical session in the first poll', async () => {
  const poll = await watch([existing], [existing, completed]);
  expect(document.title).toBe('AgentBus');
  await poll();
  expect(document.title).toBe('AgentBus');
});

it('does not count a previously seen turn just because its state becomes available', async () => {
  const poll = await watch([{ id: completed.id, turns: completed.turns }]);
  await poll([completed]);
  expect(document.title).toBe('AgentBus');
});

it('retains the last running state across a poll with no state', async () => {
  const unknown: Row = { id: completed.id, turns: completed.turns };
  const poll = await watch([{ ...unknown, state: 'working' }]);
  await poll([unknown]);
  expect(document.title).toBe('AgentBus');
  await poll([completed]);
  expect(document.title).toBe('(1) AgentBus');
  await poll();
  expect(document.title).toBe('(1) AgentBus');
});

it('counts a new completed turn for a previously stateless session', async () => {
  const poll = await watch([{ id: completed.id, turns: 0 }]);
  await poll([completed]);
  expect(document.title).toBe('(1) AgentBus');
});

afterEach(() => vi.restoreAllMocks());
