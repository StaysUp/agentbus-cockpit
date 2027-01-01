// @vitest-environment jsdom
// While the cockpit tab is hidden, a turn that ends adds
// to a count in the tab title, "(2) AgentBus". It clears when the
// tab is visible again, and nothing is counted while it is visible.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DataSource, SavedAgent } from '../types';
import { noteAttention, resetAttention } from '../utils/tabAttention';
import { STREAM_HIDDEN_MS } from '../data/useTabShown';
import { HIDDEN_POLL_MS } from '../data/useHiddenTurnWatch';
import { ev, liveReplay, render, shownSession, unmountAll, until } from './helpers';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  document.title = 'AgentBus';
  setVisibility('visible');
});

afterEach(() => {
  unmountAll();
  resetAttention();
  vi.useRealTimers();
  document.title = 'AgentBus';
});

describe('the tab title count', () => {
  it('counts only while the tab is hidden, and clears when it is visible again', () => {
    noteAttention();
    expect(document.title).toBe('AgentBus');
    setVisibility('hidden');
    noteAttention();
    noteAttention();
    expect(document.title).toBe('(2) AgentBus');
    setVisibility('visible');
    expect(document.title).toBe('AgentBus');
    // A new count starts from one.
    setVisibility('hidden');
    noteAttention();
    expect(document.title).toBe('(1) AgentBus');
  });

  const SAVED: SavedAgent[] = [{ id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' }];
  const base = [
    ev({ session: 'p', kind: 'run.started', hold: 'h1', agent: 'claude', agent_id: 'claude', folder: '/w' }),
    ev({ session: 'p', kind: 'turn.started', turn: 'T1', text: 'hello', agent: 'claude', agent_id: 'claude', folder: '/w' }),
  ];

  it('counts a turn that ends while the tab is hidden, not one that ends in view', async () => {
    const lr = liveReplay(base, { listAgents: async () => SAVED });
    const r = await render(<App dataSource={lr.source} />);
    await until(() => shownSession(r.container) === 'p', 'the session open');
    await act(async () => lr.push(ev({ session: 'p', kind: 'run.ended', hold: 'h1' })));
    expect(document.title).toBe('AgentBus');
    setVisibility('hidden');
    await act(async () => lr.push(ev({ session: 'p', kind: 'run.started', hold: 'h2', agent: 'claude', agent_id: 'claude', folder: '/w' })));
    await act(async () => lr.push(ev({ session: 'p', kind: 'run.ended', hold: 'h2' })));
    expect(document.title).toBe('(1) AgentBus');
    setVisibility('visible');
    expect(document.title).toBe('AgentBus');
    r.unmount();
  });
});

describe('a tab hidden long enough to give its stream back', () => {
  it('still counts a turn that ends, by reading the session list', async () => {
    vi.useFakeTimers();
    const SAVED: SavedAgent[] = [{ id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' }];
    const events = [
      ev({ session: 'p', kind: 'run.started', hold: 'h1', agent: 'claude', agent_id: 'claude', folder: '/w' }),
      ev({ session: 'p', kind: 'turn.started', turn: 'T1', text: 'hello', agent: 'claude', agent_id: 'claude', folder: '/w' }),
    ];
    const lr = liveReplay(events, { listAgents: async () => SAVED });
    let state: 'working' | 'completed' = 'working';
    const rows = async () => (await lr.source.getSessions()).map((r) => ({ ...r, state }));
    const source: DataSource = { ...lr.source, getSessions: rows };
    await render(<App dataSource={source} />);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    setVisibility('hidden');
    // Past STREAM_HIDDEN_MS the stream is given back, and the first read fills
    // the baseline while the turn is still working.
    await act(async () => vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS + 100));
    expect(lr.unsubscribed()).toBeGreaterThan(0);
    expect(document.title).toBe('AgentBus');
    state = 'completed';
    await act(async () => vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS + 100));
    expect(document.title).toBe('(1) AgentBus');
    // Read again, the same ended turn is not counted twice.
    await act(async () => vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS * 2));
    expect(document.title).toBe('(1) AgentBus');
  });
});

describe('the session-list watch', () => {
  const SAVED: SavedAgent[] = [{ id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' }];
  const events = [
    ev({ session: 'p', kind: 'run.started', hold: 'h1', agent: 'claude', agent_id: 'claude', folder: '/w' }),
    ev({ session: 'p', kind: 'turn.started', turn: 'T1', text: 'hello', agent: 'claude', agent_id: 'claude', folder: '/w' }),
  ];

  it('counts a turn that ends between the stream going off and the first read', async () => {
    vi.useFakeTimers();
    const lr = liveReplay(events, { listAgents: async () => SAVED });
    let state: 'working' | 'completed' = 'working';
    const withState = <T,>(list: T): T => (Array.isArray(list) ? (list.map((r) => ({ ...r, state })) as T) : list);
    const source: DataSource = {
      ...lr.source,
      getSessions: async () => withState(await lr.source.getSessions()),
      // The stream's snapshot is what the app holds (allSessions).
      subscribe: (cb, onSnapshot) => lr.source.subscribe!(cb, (list) => onSnapshot?.(withState(list))),
    };
    await render(<App dataSource={source} />);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    setVisibility('hidden');
    // The turn ends before the first read: the baseline is what the stream
    // last showed (working), so this end is counted.
    state = 'completed';
    await act(async () => vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS + 100));
    expect(lr.unsubscribed()).toBeGreaterThan(0);
    expect(document.title).toBe('(1) AgentBus');
  });

  it('counts a short turn that began and ended between two reads', async () => {
    vi.useFakeTimers();
    const lr = liveReplay(events, { listAgents: async () => SAVED });
    let more = 0;
    const source: DataSource = {
      ...lr.source,
      getSessions: async () => (await lr.source.getSessions()).map((r) => ({ ...r, state: 'completed' as const, turns: r.turns + more })),
    };
    await render(<App dataSource={source} />);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    setVisibility('hidden');
    await act(async () => vi.advanceTimersByTimeAsync(STREAM_HIDDEN_MS + 100));
    expect(document.title).toBe('AgentBus');
    more = 1;
    await act(async () => vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS + 100));
    expect(document.title).toBe('(1) AgentBus');
    await act(async () => vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS * 2));
    expect(document.title).toBe('(1) AgentBus');
  });
});
