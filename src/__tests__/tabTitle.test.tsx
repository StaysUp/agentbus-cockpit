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
    await vi.advanceTimersByTimeAsync(2100);
    expect(document.title).toBe('AgentBus');
    list = [ap('a1'), ap('a2')];
    await vi.advanceTimersByTimeAsync(2100);
    expect(document.title).toBe('(1) AgentBus');
    // The same one read again is not counted twice.
    await vi.advanceTimersByTimeAsync(4100);
    expect(document.title).toBe('(1) AgentBus');
  });

  it('counts nothing while the tab is visible', async () => {
    vi.useFakeTimers();
    let list: HeldApproval[] = [];
    const ds: Partial<DataSource> = { listApprovals: async () => list, decideApproval: async () => {} };
    await render(<ApprovalsPanel dataSource={ds as DataSource} />);
    await flush();
    list = [ap('a1')];
    await vi.advanceTimersByTimeAsync(2100);
    expect(document.title).toBe('AgentBus');
  });
});
