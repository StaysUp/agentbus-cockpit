// @vitest-environment jsdom
// While the cockpit tab is hidden, a turn that ends and a command that starts
// waiting add to a count in the tab title, "(2) AgentBus". It clears when the
// tab is visible again, and nothing is counted while it is visible.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApprovalsPanel } from '../components/ApprovalsPanel';
import { DataSource, HeldApproval, SavedAgent } from '../types';
import { noteAttention, resetAttention } from '../utils/tabAttention';
import { STREAM_HIDDEN_MS } from '../data/useTabShown';
import { HIDDEN_POLL_MS } from '../data/useHiddenTurnWatch';
import { ev, flush, liveReplay, render, shownSession, unmountAll, until } from './helpers';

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

describe('the approvals panel and the tab title', () => {
  const ap = (id: string): HeldApproval => ({
    id,
    session: 's1',
    turn: 't_1',
    agent: 'claude',
    commands: ['git push'],
    rule: 'git push',
    requested: '2026-11-16T00:00:00Z',
  });

  it('counts a command that starts waiting while hidden, once, and not the ones already waiting', async () => {
    vi.useFakeTimers();
    let list = [ap('a1')];
    const ds: Partial<DataSource> = { listApprovals: async () => list, decideApproval: async () => {} };
    await render(<ApprovalsPanel dataSource={ds as DataSource} />);
    await flush();
    setVisibility('hidden');
    // The first read only fills the list of those already waiting.
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(document.title).toBe('AgentBus');
    list = [ap('a1'), ap('a2')];
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(document.title).toBe('(1) AgentBus');
    // The same one read again is not counted twice.
    await act(async () => vi.advanceTimersByTimeAsync(4100));
    expect(document.title).toBe('(1) AgentBus');
  });

  it('counts nothing while the tab is visible', async () => {
    vi.useFakeTimers();
    let list: HeldApproval[] = [];
    const ds: Partial<DataSource> = { listApprovals: async () => list, decideApproval: async () => {} };
    await render(<ApprovalsPanel dataSource={ds as DataSource} />);
    await flush();
    list = [ap('a1')];
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(document.title).toBe('AgentBus');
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

describe('slow approval reads', () => {
  it('one read at a time: polls do not pile up behind a slow read, and its answer is used and counted once', async () => {
    vi.useFakeTimers();
    const a: HeldApproval = { id: 'a', session: 's1', turn: 't_1', agent: 'claude', commands: ['git push'], rule: 'git push', requested: '2026-11-16T00:00:00Z' };
    const slow: Array<(list: HeldApproval[]) => void> = [];
    let calls = 0;
    const ds: Partial<DataSource> = {
      decideApproval: async () => {},
      listApprovals: () => {
        calls++;
        if (calls === 1) return Promise.resolve([]); // the baseline
        return new Promise<HeldApproval[]>((res) => slow.push(res));
      },
    };
    const { container } = await render(<ApprovalsPanel dataSource={ds as DataSource} />);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    setVisibility('hidden');
    // Several polls come due while the second read is still out: none starts.
    await act(async () => vi.advanceTimersByTimeAsync(7000));
    expect(calls).toBe(2);
    await act(async () => slow[0]([a]));
    expect(container.textContent).toContain('git push');
    expect(document.title).toBe('(1) AgentBus');
    // The next poll reads again; the same command is not counted twice.
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    await act(async () => slow[1]([a]));
    expect(document.title).toBe('(1) AgentBus');
  });
});

describe('review follow-ups: answers, unmount, new source, handoff gap, short turns', () => {
  const ap = (id: string): HeldApproval => ({
    id,
    session: 's1',
    turn: 't_1',
    agent: 'claude',
    commands: ['git push'],
    rule: 'git push',
    requested: '2026-11-16T00:00:00Z',
  });
  const click = async (container: HTMLElement, label: string) => {
    const b = Array.from(container.querySelectorAll('button')).find((x) => x.textContent === label);
    expect(b).toBeTruthy();
    await act(async () => b!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  };

  it('an answer given while a poll is in flight still reads again, so the card leaves at once', async () => {
    vi.useFakeTimers();
    const pending: Array<(l: HeldApproval[]) => void> = [];
    let calls = 0;
    const ds: Partial<DataSource> = {
      decideApproval: async () => {},
      listApprovals: () => {
        calls++;
        if (calls === 1) return Promise.resolve([ap('a1')]);
        return new Promise<HeldApproval[]>((res) => pending.push(res));
      },
    };
    const { container } = await render(<ApprovalsPanel dataSource={ds as DataSource} />);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(container.textContent).toContain('git push');
    // A poll is now out. The person answers while it is.
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(calls).toBe(2);
    await click(container, 'Allow once');
    // The old poll comes back with the card still in it; one more read follows.
    await act(async () => pending[0]([ap('a1')]));
    expect(calls).toBe(3);
    await act(async () => pending[1]([]));
    expect(container.textContent).not.toContain('git push');
  });

  it('a read that comes back after the panel is gone is not shown or counted', async () => {
    vi.useFakeTimers();
    const pending: Array<(l: HeldApproval[]) => void> = [];
    let calls = 0;
    const ds: Partial<DataSource> = {
      decideApproval: async () => {},
      listApprovals: () => {
        calls++;
        if (calls === 1) return Promise.resolve([]);
        return new Promise<HeldApproval[]>((res) => pending.push(res));
      },
    };
    const r = await render(<ApprovalsPanel dataSource={ds as DataSource} />);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    setVisibility('hidden');
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(pending.length).toBe(1);
    r.unmount();
    await act(async () => pending[0]([ap('late')]));
    expect(document.title).toBe('AgentBus');
  });

  it('an answer that lands after the panel is gone starts no read', async () => {
    vi.useFakeTimers();
    let calls = 0;
    let decide: () => void = () => {};
    const ds: Partial<DataSource> = {
      decideApproval: () => new Promise<void>((res) => (decide = res)),
      listApprovals: async () => {
        calls++;
        return [ap('a1')];
      },
    };
    const r = await render(<ApprovalsPanel dataSource={ds as DataSource} />);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await click(r.container, 'Allow once');
    const before = calls;
    r.unmount();
    await act(async () => decide());
    expect(calls).toBe(before);
  });

  it('a new source starts a new baseline: what it already has waiting is not counted', async () => {
    vi.useFakeTimers();
    const a: Partial<DataSource> = { decideApproval: async () => {}, listApprovals: async () => [ap('a1')] };
    const b: Partial<DataSource> = { decideApproval: async () => {}, listApprovals: async () => [ap('b1'), ap('b2')] };
    const r = await render(<ApprovalsPanel dataSource={a as DataSource} />);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    setVisibility('hidden');
    await act(async () => r.root.render(<ApprovalsPanel dataSource={b as DataSource} />));
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(document.title).toBe('AgentBus');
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
});
