// @vitest-environment jsdom
// The conversation shows the session's queued turns from the record (the turn
// list, queued first), whoever asked for them, merged with the browser's own
// just-sent messages by turn id, with Edit and Cancel on each.
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ConvoColumn, Pending, QueuedRow, TOO_LATE } from '../components/ConvoColumn';
import { createEmptyUsage, neverStarted } from '../data/turns';
import { ApiTurn, QueueSource } from '../data/jobs';
import { queueView } from '../data/useJobs';
import { SavedAgent, SessionDetail } from '../types';
import { CockpitEvent } from '../types';
import { click, ev, flush, liveReplay, render, shownSession, untilAdvanced } from './helpers';

const SAVED: SavedAgent[] = [{ id: 'claude', name: 'Claude Code', harness: 'claude', access: 'subscription' }];
const session = { id: 'p', title: 'p', agent: 'claude', turns: 0, turnsList: [], usage: createEmptyUsage(), resumable: true } as unknown as SessionDetail;

const Column: React.FC<{ queued: { id: string; prompt?: string; ahead?: number; key?: string }[]; pending?: Pending[]; cancel?: (t: string) => Promise<'stopping' | 'not-running'> }> = ({ queued, pending = [], cancel }) => (
  <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={pending} onPending={() => {}} queuedTurns={queued} onCancelQueued={cancel} keyed />
);
const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.tb.pending.queued'));
const prompts = (c: HTMLElement) => rows(c).map((r) => r.querySelector('.bubble')!.textContent);

describe('queued turns from the record', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a queued turn this browser did not send shows up, with its place in line', async () => {
    const r = await render(<Column queued={[{ id: 't_other', prompt: 'review this from my phone', ahead: 1 }]} />);
    expect(prompts(r.container)).toEqual(['review this from my phone']);
    expect(rows(r.container)[0].querySelector('.tb-state')!.textContent).toBe('submitted · runs after the working turn');
    r.unmount();
  });

  it('a message the list showed starting keeps saying so when the list drops it, until the session lists its turn', async () => {
    // The caller keeps the messages, as the app does, so what the column stores
    // outlives a render.
    const mine: Pending = { key: 'k1', prompt: 'make it blue', turnsAtSend: 0, state: 'submitted', turn: 't_mine', ahead: 1 };
    const Kept: React.FC<{ queued: QueuedRow[] }> = ({ queued }) => {
      const [pending, setPending] = useState<Pending[]>([mine]);
      return (
        <ConvoColumn session={session} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={pending} onPending={(u) => setPending(u)} queuedTurns={queued} keyed />
      );
    };
    const state = (c: HTMLElement) => rows(c)[0]?.querySelector('.tb-state')?.textContent;
    const r = await render(<Kept queued={[{ id: 't_mine', ahead: 1 }]} />);
    expect(state(r.container)).toBe('submitted · runs after the working turn');
    // A runner took it: the list reads it working, with no start yet.
    await act(async () => {
      r.root.render(<Kept queued={[{ id: 't_mine', starting: true }]} />);
    });
    expect(state(r.container)).toMatch(/^starting/);
    // Its start is recorded, so the list no longer shows it among the turns that
    // have not started; the session's turns have not been read again yet.
    await act(async () => {
      r.root.render(<Kept queued={[]} />);
    });
    expect(state(r.container)).toMatch(/^starting/);
    r.unmount();
  });

  it('starting takes precedence over waitWhy and notBefore once a runner has the turn', async () => {
    const mine: Pending = { key: 'k1', prompt: 'run now', turnsAtSend: 0, state: 'submitted', turn: 't_mine' };
    const future = new Date(Date.now() + 60_000).toISOString();
    const r = await render(
      <ConvoColumn
        session={session}
        selectedTurn={null}
        onSelectTurn={() => {}}
        agents={SAVED}
        onSend={async () => undefined}
        pending={[mine]}
        onPending={() => {}}
        queuedTurns={[{ id: 't_mine', waitWhy: 'Waiting for the machine to finish its turns.', notBefore: future, starting: true }]}
        keyed
      />
    );
    const state = rows(r.container)[0].querySelector('.tb-state')!;
    expect(state.textContent).toBe('starting');
    expect(state.classList.contains('whole')).toBe(false);
    r.unmount();
  });

  it('a just-sent message is shown once: it is the record’s turn once the list has it', async () => {
    const mine: Pending = { key: 'k1', prompt: 'make it blue', turnsAtSend: 0, state: 'submitted', turn: 't_mine', ahead: 1 };
    // Before the list has it: the browser's own row only.
    const r = await render(<Column queued={[]} pending={[mine]} />);
    expect(prompts(r.container)).toEqual(['make it blue']);
    // The list now has it (by turn id, then also by key), and another turn too.
    await act(async () => {
      r.root.render(<Column queued={[{ id: 't_mine', ahead: 2 }, { id: 't_other', prompt: 'other', ahead: 3 }]} pending={[mine]} />);
    });
    expect(prompts(r.container)).toEqual(['make it blue', 'other']);
    // Matched by its key alone, when the answer to the send has not come back.
    const sending: Pending = { key: 'k2', prompt: 'by key', turnsAtSend: 0, state: 'sending' };
    await act(async () => {
      r.root.render(<Column queued={[{ id: 't_k2', key: 'k2', prompt: 'by key' }]} pending={[sending]} />);
    });
    expect(Array.from(r.container.querySelectorAll('.tb.pending .bubble')).map((b) => b.textContent)).toEqual(['by key']);
    r.unmount();
  });

  it('Cancel works on a queued turn from elsewhere; Edit puts its text in the box', async () => {
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Column queued={[{ id: 't_other', prompt: 'from the phone' }]} cancel={cancel} />);
    await click(rows(r.container)[0].querySelector('.pend-edit'));
    await flush();
    expect(cancel).toHaveBeenCalledWith('t_other');
    expect(rows(r.container)).toEqual([]);
    expect((r.container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('from the phone');
    r.unmount();
    // Cancel, with the turn already started: it stays, and says so.
    const late = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'not-running');
    const r2 = await render(<Column queued={[{ id: 't_x', prompt: 'too late' }]} cancel={late} />);
    await click(rows(r2.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(rows(r2.container).length).toBe(1);
    expect(rows(r2.container)[0].textContent).toContain(TOO_LATE);
    r2.unmount();
  });

  it('through the app: a queued turn of the shown session in the turn list shows with its text, and Cancel stops it', async () => {
    vi.useFakeTimers();
    const lr = liveReplay(
      [
        ev({ session: 'p', kind: 'session.registered', agent: 'claude', folder: '/w' }),
        ev({ session: 'p', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'first', agent: 'claude', agent_id: 'claude', folder: '/w' }),
        ev({ session: 'p', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
        ev({ session: 'p', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'done' }),
        ev({ session: 'p', kind: 'run.ended', turn: 'T1' }),
      ],
      { listAgents: async () => SAVED, getTurnText: async () => ({ prompt: 'queued by another agent' }), stopTurn: vi.fn(async () => 'stopping' as const) }
    );
    let list: ApiTurn[] = [{ id: 'Tq', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z' }];
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list, stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    await untilAdvanced(
      () => shownSession(r.container) === 'p' && r.container.querySelector('.tb.pending.queued .bubble')?.textContent === 'queued by another agent',
      'the queued turn with its text',
      queue.pollMs!
    );
    expect(prompts(r.container)).toEqual(['queued by another agent']);
    await click(rows(r.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(lr.source.stopTurn).toHaveBeenCalledWith('Tq');
    r.unmount();
  });

  it('through the app: a turn of the shown session that a runner has taken but not started stays in the queue, starting', async () => {
    vi.useFakeTimers();
    const lr = liveReplay(
      [
        ev({ session: 'p', kind: 'session.registered', agent: 'claude', folder: '/w' }),
        ev({ session: 'p', kind: 'turn.started', turn: 'T1', exchange: 'x1', text: 'first', agent: 'claude', agent_id: 'claude', folder: '/w' }),
        ev({ session: 'p', kind: 'model.requested', turn: 'T1', exchange: 'x1' }),
        ev({ session: 'p', kind: 'model.responded', turn: 'T1', exchange: 'x1', status: 200, text: 'done' }),
        ev({ session: 'p', kind: 'run.ended', turn: 'T1' }),
      ],
      { listAgents: async () => SAVED, getTurnText: async () => ({ prompt: 'asked by another agent' }) }
    );
    // The list shows a turn that has not started: queued, then taken by a
    // runner that gets it ready (working, no start recorded).
    const asked: ApiTurn = { id: 'Tq', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z', origin: { kind: 'asked', session: 'o', turn: 'To' } };
    let list: ApiTurn[] = [asked];
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list, stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    await untilAdvanced(() => shownSession(r.container) === 'p' && rows(r.container).length === 1, 'the queued turn', queue.pollMs!);
    list = [{ ...asked, state: 'working', ahead: undefined, started_seq: 0 }];
    await untilAdvanced(() => rows(r.container)[0]?.querySelector('.tb-state')?.textContent?.startsWith('starting') === true, 'the turn starting', queue.pollMs!);
    expect(prompts(r.container)).toEqual(['asked by another agent']);
    r.unmount();
  });

  // Two sessions, p shown, q with a queued turn of its own.
  const twoSessions = (extra: Record<string, unknown> = {}) => {
    const one = (s: string): CockpitEvent[] => [
      ev({ session: s, kind: 'session.registered', agent: 'claude', folder: '/w' }),
      ev({ session: s, kind: 'turn.started', turn: `T${s}`, exchange: `x${s}`, text: `first of ${s}`, agent: 'claude', agent_id: 'claude', folder: '/w' }),
      ev({ session: s, kind: 'model.requested', turn: `T${s}`, exchange: `x${s}` }),
      ev({ session: s, kind: 'model.responded', turn: `T${s}`, exchange: `x${s}`, status: 200, text: 'done' }),
      ev({ session: s, kind: 'run.ended', turn: `T${s}` }),
    ];
    return liveReplay([...one('p'), ...one('q')], { listAgents: async () => SAVED, ...extra });
  };
  // The queue is read every pollMs (10) of the test's clock.
  const wait = (ok: () => boolean, what: string) => untilAdvanced(ok, what, 10);

  // A turn the list showed starting, asked from elsewhere, once the list reads
  // it otherwise. The session's turns are read again only on its events, so the
  // app decides from the list: started, the row stays until the session lists
  // the turn; ended before it started, the row goes.
  describe('through the app: a turn the list showed starting, after the list moves on', () => {
    beforeEach(() => vi.useFakeTimers());
    const asked: ApiTurn = { id: 'Tz', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'working', started_seq: 0, asked: '2026-12-01T10:00:00Z', origin: { kind: 'asked', session: 'o', turn: 'To' } };
    const startingIn = async (also: ApiTurn[] = []) => {
      const lr = twoSessions({ getTurnText: async (_s: string, id: string) => ({ prompt: id === 'Tz' ? 'asked by another agent' : `text of ${id}` }) });
      const box = { list: [asked, ...also] as ApiTurn[] };
      const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => box.list, stop: async () => {} };
      const r = await render(<App dataSource={lr.source} queue={queue} />);
      await wait(() => !!r.container.querySelector('#sessions [data-session="p"]'), 'the session row');
      await click(r.container.querySelector('#sessions [data-session="p"]'));
      const state = () => rows(r.container)[0]?.querySelector('.tb-state')?.textContent ?? '';
      await wait(() => shownSession(r.container) === 'p' && state().startsWith('starting'), 'the turn starting');
      return { r, box, state, lr };
    };

    it('started, with a turn asked after it still queued: it stays first', async () => {
      const later: ApiTurn = { id: 'Ty', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:01:00Z' };
      const { r, box } = await startingIn([later]);
      await wait(() => prompts(r.container).length === 2, 'both rows');
      box.list = [later, { ...asked, started_seq: 7 }];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(prompts(r.container)).toEqual(['asked by another agent', 'text of Ty']);
      r.unmount();
    });

    it('stopped before it started: the row goes, and the session’s turns are read again for its record', async () => {
      const { r, box, lr } = await startingIn();
      const reads = vi.spyOn(lr.source, 'getTurns');
      box.list = [{ ...asked, state: 'canceled', started_seq: 0 }];
      await wait(() => rows(r.container).length === 0, 'the row gone');
      await wait(() => reads.mock.calls.some(([id]) => id === 'p'), 'the session read again');
      r.unmount();
    });

    it('failed before it started: the row goes, and the session’s turns are read again for its record', async () => {
      const { r, box, lr } = await startingIn();
      const reads = vi.spyOn(lr.source, 'getTurns');
      box.list = [{ ...asked, state: 'failed', started_seq: 0, error: 'copy failed' }];
      await wait(() => rows(r.container).length === 0, 'the row gone');
      await wait(() => reads.mock.calls.some(([id]) => id === 'p'), 'the session read again');
      r.unmount();
    });

    it('dropped from the turn list: no row is left stuck', async () => {
      const { r, box } = await startingIn();
      box.list = [];
      await wait(() => rows(r.container).length === 0, 'the row gone');
      r.unmount();
    });

    it('started and ended before the session lists it: no row is left', async () => {
      const { r, box } = await startingIn();
      box.list = [{ ...asked, started_seq: 7 }];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30);
      });
      expect(rows(r.container).length).toBe(1);
      box.list = [{ ...asked, state: 'completed', started_seq: 7 }];
      await wait(() => rows(r.container).length === 0, 'the row gone');
      r.unmount();
    });

    it('started, before the session lists it: the row stays, starting', async () => {
      const { r, box, state } = await startingIn();
      box.list = [{ ...asked, started_seq: 7 }];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(prompts(r.container)).toEqual(['asked by another agent']);
      expect(state()).toMatch(/^starting/);
      r.unmount();
    });

    it('started, and the person looks at another session and back: the row is still there', async () => {
      const { r, box, state } = await startingIn();
      box.list = [{ ...asked, started_seq: 7 }];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30);
      });
      await click(r.container.querySelector('#sessions [data-session="q"]'));
      await wait(() => shownSession(r.container) === 'q', 'q shown');
      await click(r.container.querySelector('#sessions [data-session="p"]'));
      await wait(() => shownSession(r.container) === 'p' && rows(r.container).length > 0, 'p with the row');
      expect(state()).toMatch(/^starting/);
      r.unmount();
    });
  });

  it('while another session loads, the conversation on screen shows only its own queued turns, and Cancel and the prompt read stay with it', async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    const getTurnText = vi.fn(async (_s: string, id: string) => ({ prompt: `text of ${id}` }));
    const stopTurn = vi.fn(async () => 'stopping' as const);
    const lr = twoSessions({
      getTurnText,
      stopTurn,
      getTurns: async (id: string) => {
        if (id === 'q') await gate;
        return lr.replay().getTurns(id);
      },
    });
    const list: ApiTurn[] = [
      { id: 'Qp', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z' },
      { id: 'Qq', session: 'q', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:01Z' },
    ];
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list, stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    await wait(() => !!r.container.querySelector('#sessions [data-session="p"]'), 'the session row');
    await click(r.container.querySelector('#sessions [data-session="p"]'));
    await wait(() => shownSession(r.container) === 'p' && prompts(r.container).length === 1, 'p with its queued turn');
    expect(prompts(r.container)).toEqual(['text of Qp']);
    // Pick q: its turns are still loading, so p stays on screen.
    await click(r.container.querySelector('#sessions [data-session="q"]'));
    // Twenty refreshes of the queue while q loads.
    for (let i = 0; i < 20; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      await flush();
    }
    expect(shownSession(r.container)).toBe('p');
    // p's column shows p's queued turn only. q's is read for q, with the click.
    expect(prompts(r.container)).toEqual(['text of Qp']);
    expect(getTurnText.mock.calls.every(([s, id]) => (s === 'q') === (id === 'Qq'))).toBe(true);
    await click(rows(r.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(stopTurn).toHaveBeenCalledWith('Qp');
    expect(stopTurn).not.toHaveBeenCalledWith('Qq');
    release();
    await wait(() => shownSession(r.container) === 'q', 'q shown');
    expect(shownSession(r.container)).toBe('q');
    r.unmount();
  });

  it('two sessions with the same queued turn id read and show their own prompt text', async () => {
    vi.useFakeTimers();
    let r: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const getTurnText = vi.fn(async (s: string, id: string) => ({
        prompt: s === 'p' ? `prompt of ${id} in p` : `prompt of ${id} in q`,
      }));
      const lr = twoSessions({ getTurnText });
      const list: ApiTurn[] = [
        { id: 'Qshared', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z' },
        { id: 'Qshared', session: 'q', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:01Z' },
      ];
      const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list, stop: async () => {} };
      r = await render(<App dataSource={lr.source} queue={queue} />);
      await wait(() => !!r!.container.querySelector('#sessions [data-session="p"]'), 'the session row');
      await click(r.container.querySelector('#sessions [data-session="p"]'));
      await wait(() => shownSession(r!.container) === 'p' && prompts(r!.container)[0] === 'prompt of Qshared in p', 'p queued prompt');
      expect(prompts(r.container)).toEqual(['prompt of Qshared in p']);

      await click(r.container.querySelector('#sessions [data-session="q"]'));
      await wait(() => shownSession(r!.container) === 'q' && prompts(r!.container)[0] === 'prompt of Qshared in q', 'q queued prompt');
      expect(prompts(r.container)).toEqual(['prompt of Qshared in q']);
      expect(getTurnText).toHaveBeenCalledWith('p', 'Qshared');
      expect(getTurnText).toHaveBeenCalledWith('q', 'Qshared');

      // Switching back keeps each session's own cached text without refetching.
      const callsAfterBoth = getTurnText.mock.calls.filter(([, id]) => id === 'Qshared').length;
      await click(r.container.querySelector('#sessions [data-session="p"]'));
      await wait(() => shownSession(r!.container) === 'p' && prompts(r!.container)[0] === 'prompt of Qshared in p', 'p queued prompt again');
      expect(getTurnText.mock.calls.filter(([, id]) => id === 'Qshared').length).toBe(callsAfterBoth);
    } finally {
      try {
        r?.unmount();
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it('a message the browser marked failed, which the record lists as queued by its key, is that queued turn: Cancel stops it', async () => {
    const failed: Pending = { key: 'k9', prompt: 'my words', turnsAtSend: 0, state: 'failed', error: 'the answer did not come back' };
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Column queued={[{ id: 't_k9', key: 'k9', ahead: 2 }]} pending={[failed]} cancel={cancel} />);
    // One row, queued, with its own prompt and the record's place in line; no failure, no Retry.
    expect(prompts(r.container)).toEqual(['my words']);
    expect(rows(r.container)[0].querySelector('.tb-state')!.textContent).toBe('submitted · runs after 2 turns');
    expect(r.container.querySelectorAll('.tb.pending').length).toBe(1);
    expect(rows(r.container)[0].textContent).not.toContain('did not come back');
    await click(rows(r.container)[0].querySelector('.pend-cancel'));
    await flush();
    expect(cancel).toHaveBeenCalledWith('t_k9');
    // Not listed as queued: it stays failed, as before.
    const r2 = await render(<Column queued={[]} pending={[failed]} cancel={cancel} />);
    expect(rows(r2.container)).toEqual([]);
    expect(r2.container.querySelectorAll('.tb.pending.failed, .tb.pending').length).toBe(1);
    r.unmount();
    r2.unmount();
  });

  it('Edit waits for the queued prompt to be read; Cancel works meanwhile', async () => {
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Column queued={[{ id: 't_slow' }]} cancel={cancel} />);
    const edit = rows(r.container)[0].querySelector('.pend-edit') as HTMLButtonElement;
    const stop = rows(r.container)[0].querySelector('.pend-cancel') as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(stop.disabled).toBe(false);
    await click(edit);
    await flush();
    expect(cancel).not.toHaveBeenCalled();
    // The text arrives: Edit works, and puts the real prompt back.
    await act(async () => {
      r.root.render(<Column queued={[{ id: 't_slow', prompt: 'the real words' }]} cancel={cancel} />);
    });
    const edit2 = rows(r.container)[0].querySelector('.pend-edit') as HTMLButtonElement;
    expect(edit2.disabled).toBe(false);
    await click(edit2);
    await flush();
    expect(cancel).toHaveBeenCalledWith('t_slow');
    expect((r.container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('the real words');
    r.unmount();
  });

  it('a prompt read that failed is tried again on the next refresh of the queue, and a read that worked is not asked for twice', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const getTurnText = vi.fn(async (_s: string, id: string) => {
      if (id === 'Qp' && ++calls === 1) throw new Error('network');
      return { prompt: `text of ${id}` };
    });
    const lr = twoSessions({ getTurnText });
    const list: ApiTurn[] = [
      { id: 'Qp', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 1, asked: '2026-12-01T10:00:00Z' },
      { id: 'Qp2', session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead: 2, asked: '2026-12-01T10:00:01Z' },
    ];
    // The same two queued turns on every refresh: nothing else changes.
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list.map((t) => ({ ...t })), stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    await wait(() => !!r.container.querySelector('#sessions [data-session="p"]'), 'the session row');
    await click(r.container.querySelector('#sessions [data-session="p"]'));
    await wait(() => shownSession(r.container) === 'p' && prompts(r.container).includes('text of Qp'), 'the text read again');
    expect(prompts(r.container)).toEqual(['text of Qp', 'text of Qp2']);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(getTurnText.mock.calls.filter(([, id]) => id === 'Qp2').length).toBe(1);
    r.unmount();
  });

  it('queued turns show in the order they were asked, to the nanosecond, whichever order the list sends them in', async () => {
    vi.useFakeTimers();
    const lr = twoSessions({ getTurnText: async (_s: string, id: string) => ({ prompt: `text of ${id}` }) });
    // AgentBus drops trailing zeros: .1Z, .12Z, .1200001Z is oldest to newest. The ids sort the other way.
    const q = (id: string, asked: string, ahead: number): ApiTurn => ({ id, session: 'p', agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ahead, asked });
    // The list sends queued turns newest first.
    let list = [q('Qa', '2026-12-21T12:00:00.1200001Z', 3), q('Qb', '2026-12-21T12:00:00.12Z', 2), q('Qc', '2026-12-21T12:00:00.1Z', 1)];
    const queue: QueueSource = { address: 'http://cockpit.test', pollMs: 10, listTurns: async () => list.map((t) => ({ ...t })), stop: async () => {} };
    const r = await render(<App dataSource={lr.source} queue={queue} />);
    const oldestFirst = ['text of Qc', 'text of Qb', 'text of Qa'];
    await wait(() => !!r.container.querySelector('#sessions [data-session="p"]'), 'the session row');
    await click(r.container.querySelector('#sessions [data-session="p"]'));
    await wait(() => shownSession(r.container) === 'p' && oldestFirst.every((t) => prompts(r.container).includes(t)), 'the three queued prompts');
    expect(prompts(r.container)).toEqual(oldestFirst);
    // A later read sends them oldest first, and Qa's place in line has moved.
    list = [q('Qc', '2026-12-21T12:00:00.1Z', 1), q('Qb', '2026-12-21T12:00:00.12Z', 2), q('Qa', '2026-12-21T12:00:00.1200001Z', 4)];
    await wait(() => rows(r.container).some((row) => row.querySelector('.tb-state')?.textContent === 'submitted · runs after 4 turns'), 'the second read on screen');
    expect(prompts(r.container)).toEqual(oldestFirst);
    r.unmount();
  });

  // A turn the record lists as stopped, as the session's turn list carries it.
  const turnRow = (id: string, n: number, extra: Record<string, unknown> = {}) =>
    ({ id, turnNumber: n, sessionId: 'p', startedAt: '', prompt: 'same words', state: 'canceled', stopped: true, modelCalls: 0, agent: 'claude', usage: null, costUsd: null, costComplete: true, ...extra });
  const withTurns = (list: unknown[]) => ({ ...session, turnsList: list, turns: list.length }) as unknown as SessionDetail;
  const Col2: React.FC<{ s: SessionDetail; cancel?: (t: string) => Promise<'stopping' | 'not-running'>; queued?: { id: string; prompt?: string }[] }> = ({ s, cancel, queued = [] }) => (
    <ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={[]} onPending={() => {}} queuedTurns={queued} onCancelQueued={cancel} keyed />
  );

  it('a turn stopped before it started is read from the record: no start time, or no model call and no tool event', () => {
    expect(neverStarted(turnRow('a', 1) as never)).toBe(true);
    expect(neverStarted(turnRow('b', 1, { startedAt: '2026-12-01T07:10:41Z', startedSeq: 9, modelCalls: 0 }) as never)).toBe(true);
    // It ran: a model call, or a tool event, or it was not stopped.
    expect(neverStarted(turnRow('c', 1, { startedAt: '2026-12-01T07:10:41Z', startedSeq: 9, modelCalls: 2 }) as never)).toBe(false);
    expect(neverStarted(turnRow('d', 1, { startedAt: '2026-12-01T07:10:41Z', startedSeq: 9, modelCalls: 0, detail: { modelCalls: [], toolCalls: [{}] } }) as never)).toBe(false);
    expect(neverStarted(turnRow('e', 1, { state: 'completed', stopped: undefined }) as never)).toBe(false);
  });

  it('a stopped-before-it-started turn shows nothing, no card and no line; a stopped turn that ran is still a card', async () => {
    const s = withTurns([turnRow('t_old', 618), turnRow('t_ran', 619, { startedAt: '2026-12-01T07:00:00Z', startedSeq: 3, modelCalls: 2 })]);
    const r = await render(<Col2 s={s} />);
    expect(r.container.querySelector('[data-turn="t_old"]')).toBeNull();
    expect(r.container.textContent).not.toContain('cancelled before it started');
    // Only the turn that ran is a card; the cancelled one's text is not shown.
    expect(Array.from(r.container.querySelectorAll('.tb-h b')).map((b) => b.textContent)).toEqual(['Turn 619']);
    expect(r.container.textContent).not.toContain('Turn 618');
    r.unmount();
  });

  it('Edit of a queued message hides the stopped original: once the list shows it stopped, only the new queued copy shows', async () => {
    const cancel = vi.fn(async (): Promise<'stopping' | 'not-running'> => 'stopping');
    const r = await render(<Col2 s={withTurns([])} cancel={cancel} queued={[{ id: 't_old', prompt: 'same words' }]} />);
    await click(rows(r.container)[0].querySelector('.pend-edit'));
    await flush();
    // The record now lists the original as stopped, and the new copy as queued.
    await act(async () => {
      r.root.render(<Col2 s={withTurns([turnRow('t_old', 618)])} cancel={cancel} queued={[{ id: 't_new', prompt: 'same words' }]} />);
    });
    expect(r.container.textContent).not.toContain('cancelled before it started');
    expect(r.container.querySelectorAll('.tb-h').length).toBe(0);
    expect(prompts(r.container)).toEqual(['same words']);
    r.unmount();
    // A Cancel shows nothing either.
    const r2 = await render(<Col2 s={withTurns([])} cancel={cancel} queued={[{ id: 't_c', prompt: 'drop me' }]} />);
    await click(rows(r2.container)[0].querySelector('.pend-cancel'));
    await flush();
    await act(async () => {
      r2.root.render(<Col2 s={withTurns([turnRow('t_c', 5)])} cancel={cancel} />);
    });
    expect(r2.container.textContent).not.toContain('cancelled before it started');
    expect(r2.container.querySelectorAll('.tb-h').length).toBe(0);
    expect(prompts(r2.container)).toEqual([]);
    r2.unmount();
  });

  it('Edit and Cancel on a queued message are the small foot buttons, not browser-sized links', async () => {
    const r = await render(<Col2 s={withTurns([])} cancel={async () => 'stopping'} queued={[{ id: 't_x', prompt: 'hi' }]} />);
    const foot = rows(r.container)[0].querySelector('.tb-foot')!;
    for (const c of ['pend-edit', 'pend-cancel']) expect(foot.querySelector(`.${c}`)!.className).toContain('link-btn');
    r.unmount();
  });

  it('a failed message sent after a stopped, never-started turn stays visible with Edit and Dismiss when a later turn appears', async () => {
    // B failed after stopped turn A (turnsAtSend 1); then turn C arrives.
    const b: Pending = { key: 'kB', prompt: 'my lost words', turnsAtSend: 1, state: 'failed', error: 'refused' };
    const Col3: React.FC<{ s: SessionDetail }> = ({ s }) => (
      <ConvoColumn session={s} selectedTurn={null} onSelectTurn={() => {}} agents={SAVED} onSend={async () => undefined} pending={[b]} onPending={() => {}} queuedTurns={[]} keyed />
    );
    const a = turnRow('t_a', 1);
    const c = turnRow('t_c', 2, { startedAt: '2026-12-01T07:00:00Z', startedSeq: 3, modelCalls: 1, state: 'completed', stopped: undefined });
    const r = await render(<Col3 s={withTurns([a, c])} />);
    expect(r.container.querySelector('.tb.pending.failed .bubble')?.textContent).toBe('my lost words');
    expect(r.container.querySelector('.pend-back')).not.toBeNull();
    expect(r.container.querySelector('.pend-dismiss')).not.toBeNull();
    // The same with the quiet line hidden (the person's own Edit): still there.
    r.unmount();
  });

  it('queued turns render in the record’s queue order, one list: a delivery queued before the person’s message comes first, both with the queued line, and only the person’s has Edit and Cancel', async () => {
    const mine: Pending = { key: 'kM', prompt: 'my later words', turnsAtSend: 0, state: 'submitted', turn: 't_mine', ahead: 1 };
    const r = await render(
      <Column
        pending={[mine]}
        cancel={async () => 'stopping'}
        queued={[
          { id: 't_result', prompt: '[AgentBus] command result', ahead: 1, byOthers: true } as never,
          { id: 't_mine', ahead: 2 },
        ]}
      />
    );
    expect(prompts(r.container)).toEqual(['[AgentBus] command result', 'my later words']);
    const [first, second] = rows(r.container);
    expect(first.querySelector('.tb-state')!.textContent).toBe('submitted · runs after the working turn');
    expect(second.querySelector('.tb-state')!.textContent).toBe('submitted · runs after 2 turns');
    expect(first.querySelector('.pend-edit')).toBeNull();
    expect(first.querySelector('.pend-cancel')).toBeNull();
    expect(second.querySelector('.pend-edit')).not.toBeNull();
    expect(second.querySelector('.pend-cancel')).not.toBeNull();
    r.unmount();
  });

  it('a message just sent that the record does not list yet goes last', async () => {
    const sending: Pending = { key: 'kS', prompt: 'just sent', turnsAtSend: 0, state: 'sending' };
    const r = await render(
      <Column pending={[sending]} queued={[{ id: 't_a', prompt: 'first in queue', ahead: 1 }, { id: 't_b', prompt: 'second', ahead: 2, byOthers: true } as never]} />
    );
    expect(Array.from(r.container.querySelectorAll('.tb.pending .bubble')).map((b) => b.textContent)).toEqual(['first in queue', 'second', 'just sent']);
    r.unmount();
  });

  it('queueView puts each session oldest first to the nanosecond, ties by id, and leaves its input alone', () => {
    const t = (session: string, id: string, times: { asked?: string; started?: string } = {}): ApiTurn => ({ id, session, agent: 'claude', agent_id: 'claude', folder: '/w', state: 'submitted', ...times });
    const at = (s: string) => `2026-12-21T12:00:${s}`;
    // Sessions interleaved, each one's later turn first. In micro and ninth the later turn's id sorts first.
    const input = [
      t('whole', 'w_b', { asked: at('00.5Z') }),
      t('tenths', 'd_b', { asked: at('00.12Z') }),
      t('micro', 'm_a', { asked: at('00.1234567Z') }),
      t('ninth', 'n_a', { asked: at('00.123456789Z') }),
      t('tie', 'e_b', { asked: at('00.1Z') }),
      t('both', 'b_a', { asked: at('00.2Z'), started: at('00.05Z') }),
      t('none', 'u_t', { asked: at('00Z') }),
      t('whole', 'w_a', { asked: at('00Z') }),
      t('tenths', 'd_a', { asked: at('00.1Z') }),
      t('micro', 'm_z', { asked: at('00.123456Z') }),
      t('ninth', 'n_z', { started: at('00.123456788Z') }),
      t('none', 'u_b'),
      t('tie', 'e_a', { asked: at('00.100Z') }),
      t('both', 'b_z', { asked: at('00.1Z') }),
      t('none', 'u_a', { asked: '' }),
    ];
    const before = [...input];
    const view = queueView(input, null, () => {});
    const ids = (s: string) => view.ofSession(s).map((x) => x.id);
    expect(Object.fromEntries(['whole', 'tenths', 'micro', 'ninth', 'tie', 'both', 'none', 'nobody'].map((s) => [s, ids(s)]))).toEqual({
      whole: ['w_a', 'w_b'],
      tenths: ['d_a', 'd_b'],
      micro: ['m_z', 'm_a'],
      // No asked: placed by started.
      ninth: ['n_z', 'n_a'],
      // The same instant: by id.
      tie: ['e_a', 'e_b'],
      // Asked, not started, places a turn that has both.
      both: ['b_z', 'b_a'],
      // No time first, then by id.
      none: ['u_a', 'u_b', 'u_t'],
      nobody: [],
    });
    expect(view.turns).toBe(input);
    expect(input.length).toBe(before.length);
    expect(input.every((x, i) => x === before[i])).toBe(true);
  });
});
